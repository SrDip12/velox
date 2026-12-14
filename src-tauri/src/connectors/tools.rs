//! The hub's tools view and playground (lane Q, round 5): `tools/list` with every page and a
//! short in-memory cache, and `tools/call` results turned into `ConnectorToolCallResult`.
//! Pure functions: the commands layer does the I/O.

use crate::connectors::runtime::truncate_chars;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// `text` and `raw` are each cut to about this size.
pub const RESULT_LIMIT_BYTES: usize = 200 * 1024;
/// Safety stop for servers that keep returning a cursor.
pub const MAX_TOOL_PAGES: usize = 20;
const TOOLS_CACHE_TTL: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorTool {
    pub name: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub input_schema: Option<Value>,
    pub annotations: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorToolsResult {
    pub tools: Vec<ConnectorTool>,
    pub fetched_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorToolCallResult {
    pub is_error: bool,
    pub text: String,
    pub raw: Value,
    pub duration_ms: u64,
    pub truncated: bool,
}

/// The JSON-RPC error message of a response, if it is one.
pub fn rpc_error(response: &Value) -> Option<String> {
    let err = response.get("error")?;
    Some(
        err.get("message")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| err.to_string()),
    )
}

pub fn tools_list_request(id: u64, cursor: Option<&str>) -> Value {
    let params = match cursor {
        Some(c) => json!({ "cursor": c }),
        None => json!({}),
    };
    json!({ "jsonrpc": "2.0", "id": id, "method": "tools/list", "params": params })
}

/// One `tools/list` page: its tools and the next cursor.
pub fn parse_tools_page(response: &Value) -> Result<(Vec<ConnectorTool>, Option<String>), String> {
    if let Some(msg) = rpc_error(response) {
        return Err(msg);
    }
    let result = response
        .get("result")
        .ok_or_else(|| "The connector sent an answer without a result".to_string())?;
    let tools = result
        .get("tools")
        .and_then(Value::as_array)
        .map(|tools| {
            tools
                .iter()
                .filter_map(|t| {
                    let name = t.get("name")?.as_str()?.to_string();
                    let annotations = t.get("annotations").filter(|a| a.is_object()).cloned();
                    let title = t
                        .get("title")
                        .and_then(Value::as_str)
                        .or_else(|| annotations.as_ref()?.get("title")?.as_str())
                        .map(str::to_string);
                    Some(ConnectorTool {
                        name,
                        title,
                        description: t.get("description").and_then(Value::as_str).map(str::to_string),
                        input_schema: t.get("inputSchema").cloned(),
                        annotations,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let next = result
        .get("nextCursor")
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty())
        .map(str::to_string);
    Ok((tools, next))
}

pub fn tools_call_request(id: u64, tool: &str, args: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": "tools/call",
        "params": { "name": tool, "arguments": args }
    })
}

/// Validates the playground's arguments: an object (or nothing).
pub fn normalize_args(args: Value) -> Result<Value, String> {
    match args {
        Value::Null => Ok(json!({})),
        Value::Object(_) => Ok(args),
        _ => Err("Tool arguments must be a JSON object".to_string()),
    }
}

/// The error text of a `tools/call` outcome (`None` = success), for the runtime counters.
pub fn call_error(response: &Value) -> Option<String> {
    if let Some(msg) = rpc_error(response) {
        return Some(msg);
    }
    let result = response.get("result")?;
    if result.get("isError").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let text = result
        .get("content")
        .and_then(Value::as_array)
        .and_then(|c| c.iter().find_map(|b| b.get("text").and_then(Value::as_str)))
        .unwrap_or("The tool reported an error");
    Some(truncate_chars(text, 300))
}

/// Formats a `tools/call` response for the playground.
pub fn format_call_result(response: &Value, duration_ms: u64) -> ConnectorToolCallResult {
    if let Some(msg) = rpc_error(response) {
        let (text, text_cut) = limit_text(&msg);
        let (raw, raw_cut) = limit_raw(response.get("error").cloned().unwrap_or(Value::Null));
        return ConnectorToolCallResult {
            is_error: true,
            text,
            raw,
            duration_ms,
            truncated: text_cut || raw_cut,
        };
    }
    let result = response.get("result").cloned().unwrap_or(Value::Null);
    let is_error = result.get("isError").and_then(Value::as_bool) == Some(true);
    let content: Vec<Value> = result
        .get("content")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let mut parts: Vec<String> = content.iter().map(describe_block).collect();
    if parts.is_empty() {
        if let Some(structured) = result.get("structuredContent") {
            parts.push(serde_json::to_string_pretty(structured).unwrap_or_default());
        }
    }
    let joined = parts.join("\n\n");
    let (text, text_cut) = limit_text(&joined);
    let raw_content = Value::Array(content.into_iter().map(summarize_binary).collect());
    let (raw, raw_cut) = limit_raw(raw_content);
    ConnectorToolCallResult {
        is_error,
        text,
        raw,
        duration_ms,
        truncated: text_cut || raw_cut,
    }
}

/// One content block as text: text as is (JSON pretty-printed), the rest in one line.
fn describe_block(block: &Value) -> String {
    let kind = block.get("type").and_then(Value::as_str).unwrap_or("");
    let str_of = |k: &str| block.get(k).and_then(Value::as_str);
    match kind {
        "text" => pretty_if_json(str_of("text").unwrap_or("")),
        "image" | "audio" => format!(
            "[{kind} {}, {}]",
            str_of("mimeType").unwrap_or("?"),
            human_size(base64_len(str_of("data").unwrap_or("")))
        ),
        "resource" => {
            let res = block.get("resource").cloned().unwrap_or(Value::Null);
            let uri = res.get("uri").and_then(Value::as_str).unwrap_or("?");
            match res.get("text").and_then(Value::as_str) {
                Some(text) => format!("[resource {uri}]\n{}", pretty_if_json(text)),
                None => {
                    let size = base64_len(res.get("blob").and_then(Value::as_str).unwrap_or(""));
                    format!("[resource {uri}, {}]", human_size(size))
                }
            }
        }
        "resource_link" => format!(
            "[link {}{}]",
            str_of("uri").unwrap_or("?"),
            str_of("name").map(|n| format!(" ({n})")).unwrap_or_default()
        ),
        _ => block.to_string(),
    }
}

fn pretty_if_json(text: &str) -> String {
    let trimmed = text.trim_start();
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        if let Ok(v) = serde_json::from_str::<Value>(text) {
            if let Ok(pretty) = serde_json::to_string_pretty(&v) {
                return pretty;
            }
        }
    }
    text.to_string()
}

/// Bytes encoded by a base64 string.
fn base64_len(data: &str) -> usize {
    let padding = data.bytes().rev().take_while(|b| *b == b'=').count();
    (data.len() / 4 * 3).saturating_sub(padding)
}

fn human_size(bytes: usize) -> String {
    if bytes >= 1024 * 1024 {
        format!("{:.1} MB", bytes as f64 / 1_048_576.0)
    } else if bytes >= 1024 {
        format!("{} KB", bytes / 1024)
    } else {
        format!("{bytes} B")
    }
}

/// Images, audio and blobs keep their metadata in `raw`, not their base64 data.
fn summarize_binary(mut block: Value) -> Value {
    let summarize = |obj: &mut serde_json::Map<String, Value>, key: &str| {
        if let Some(data) = obj.get(key).and_then(Value::as_str) {
            let size = human_size(base64_len(data));
            obj.insert(key.to_string(), Value::String(format!("<{size} of base64 omitted>")));
        }
    };
    if let Some(obj) = block.as_object_mut() {
        summarize(obj, "data");
        if let Some(res) = obj.get_mut("resource").and_then(Value::as_object_mut) {
            summarize(res, "blob");
        }
    }
    block
}

fn limit_text(text: &str) -> (String, bool) {
    if text.len() <= RESULT_LIMIT_BYTES {
        return (text.to_string(), false);
    }
    let mut cut = RESULT_LIMIT_BYTES;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    (format!("{}\n…", &text[..cut]), true)
}

/// A `raw` value too large to send becomes its JSON text, cut.
fn limit_raw(raw: Value) -> (Value, bool) {
    let serialized = raw.to_string();
    if serialized.len() <= RESULT_LIMIT_BYTES {
        return (raw, false);
    }
    let (text, _) = limit_text(&serialized);
    (Value::String(text), true)
}

/* ---- Short cache of tools lists -------------------------------------------------------- */

fn cache() -> &'static Mutex<HashMap<String, (Instant, ConnectorToolsResult)>> {
    static CACHE: std::sync::OnceLock<Mutex<HashMap<String, (Instant, ConnectorToolsResult)>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// A tools list fetched less than 30 s ago for this backend.
pub fn cached_tools(backend: &str) -> Option<ConnectorToolsResult> {
    let map = cache().lock().unwrap_or_else(|e| e.into_inner());
    map.get(backend)
        .filter(|(at, _)| at.elapsed() < TOOLS_CACHE_TTL)
        .map(|(_, r)| r.clone())
}

pub fn store_tools(backend: &str, result: &ConnectorToolsResult) {
    cache()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(backend.to_string(), (Instant::now(), result.clone()));
}

pub fn forget_tools(backend: &str) {
    cache().lock().unwrap_or_else(|e| e.into_inner()).remove(backend);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tools_page_keeps_schema_annotations_and_cursor() {
        let response = json!({"jsonrpc":"2.0","id":1,"result":{
            "tools":[
                {"name":"search","description":"Find","inputSchema":{"type":"object"},
                 "annotations":{"title":"Search it","readOnlyHint":true}},
                {"name":"plain","title":"Plain tool"},
                {"description":"no name, skipped"}
            ],
            "nextCursor":"p2"
        }});
        let (tools, next) = parse_tools_page(&response).unwrap();
        assert_eq!(next.as_deref(), Some("p2"));
        assert_eq!(tools.len(), 2);
        assert_eq!(tools[0].title.as_deref(), Some("Search it"));
        assert_eq!(tools[0].input_schema, Some(json!({"type":"object"})));
        assert_eq!(tools[0].annotations.as_ref().unwrap()["readOnlyHint"], true);
        assert_eq!(tools[1].title.as_deref(), Some("Plain tool"));
        let wire = serde_json::to_value(&tools[0]).unwrap();
        assert!(wire.get("inputSchema").is_some());

        let err = json!({"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"nope"}});
        assert_eq!(parse_tools_page(&err).unwrap_err(), "nope");
        assert_eq!(tools_list_request(3, Some("c"))["params"]["cursor"], "c");
    }

    #[test]
    fn call_result_joins_text_prettifies_json_and_summarizes_binaries() {
        let image = "A".repeat(4000);
        let response = json!({"result":{"content":[
            {"type":"text","text":"{\"a\":1}"},
            {"type":"text","text":"plain"},
            {"type":"image","mimeType":"image/png","data":image},
            {"type":"resource","resource":{"uri":"file:///x.txt","text":"hello"}},
            {"type":"resource_link","uri":"https://e.x/doc","name":"Doc"}
        ]}});
        let r = format_call_result(&response, 42);
        assert!(!r.is_error && !r.truncated);
        assert_eq!(r.duration_ms, 42);
        assert!(r.text.starts_with("{\n  \"a\": 1\n}\n\nplain\n\n[image image/png, 2 KB]"));
        assert!(r.text.contains("[resource file:///x.txt]\nhello"));
        assert!(r.text.ends_with("[link https://e.x/doc (Doc)]"));
        assert_eq!(r.raw[2]["data"], "<2 KB of base64 omitted>");
        assert_eq!(call_error(&response), None);
    }

    #[test]
    fn errors_from_the_tool_and_from_json_rpc() {
        let tool_err = json!({"result":{"isError":true,"content":[{"type":"text","text":"bad id"}]}});
        let r = format_call_result(&tool_err, 1);
        assert!(r.is_error);
        assert_eq!(r.text, "bad id");
        assert_eq!(call_error(&tool_err).as_deref(), Some("bad id"));

        let rpc = json!({"error":{"code":-32602,"message":"Unknown tool"}});
        let r = format_call_result(&rpc, 1);
        assert!(r.is_error);
        assert_eq!(r.text, "Unknown tool");
        assert_eq!(call_error(&rpc).as_deref(), Some("Unknown tool"));

        let structured = json!({"result":{"content":[],"structuredContent":{"n":2}}});
        assert_eq!(format_call_result(&structured, 1).text, "{\n  \"n\": 2\n}");
    }

    #[test]
    fn huge_results_are_cut_to_the_limit() {
        let big = "é".repeat(RESULT_LIMIT_BYTES);
        let response = json!({"result":{"content":[{"type":"text","text":big}]}});
        let r = format_call_result(&response, 1);
        assert!(r.truncated);
        assert!(r.text.len() <= RESULT_LIMIT_BYTES + 4);
        assert!(r.raw.is_string());
        assert!(r.raw.as_str().unwrap().len() <= RESULT_LIMIT_BYTES + 4);
    }

    #[test]
    fn args_must_be_an_object() {
        assert_eq!(normalize_args(Value::Null).unwrap(), json!({}));
        assert!(normalize_args(json!({"q":1})).is_ok());
        assert!(normalize_args(json!([1])).is_err());
        assert!(normalize_args(json!("x")).is_err());
    }

    #[test]
    fn tools_cache_expires_and_can_be_forgotten() {
        let name = format!("q-cache-{}", uuid::Uuid::new_v4());
        assert!(cached_tools(&name).is_none());
        let result = ConnectorToolsResult { tools: Vec::new(), fetched_at: "t".to_string() };
        store_tools(&name, &result);
        assert_eq!(cached_tools(&name), Some(result));
        forget_tools(&name);
        assert!(cached_tools(&name).is_none());
    }
}
