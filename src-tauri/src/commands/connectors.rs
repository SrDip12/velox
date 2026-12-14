//! IPC for connectors (lane K). Secret values arrive only in `enable_connector` /
//! `test_connector` arguments and are never sent back, logged or written to disk.

use crate::connectors::catalog::FieldValues;
use crate::connectors::manager::{
    self, ConnectorPaths, ConnectorRuntime, ConnectorsOverview, DisableOutcome, EnableOutcome,
};
use crate::connectors::registry::{self, RegistrySearchResult};
use crate::connectors::runtime::{self, ConnectorLogLine};
use crate::connectors::secrets::system_store;
use crate::connectors::tools::{self, ConnectorTool, ConnectorToolCallResult, ConnectorToolsResult};
use crate::domain::config::velox_config_dir;
use crate::domain::error::{VeloxError, VeloxResult};
use crate::domain::session::{McpGatewayMode, McpGatewaySnapshot};
use crate::mcp::backend::StdioMcpBackend;
use crate::AppState;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

fn connector_paths(state: &AppState) -> VeloxResult<ConnectorPaths> {
    let home = dirs::home_dir()
        .ok_or_else(|| VeloxError::Config("Home directory not found".to_string()))?;
    Ok(ConnectorPaths {
        home,
        backends_path: state.mcp.backends_path().to_path_buf(),
        registry_path: velox_config_dir().join("connectors.json"),
        gateway_port: state.mcp.port(),
    })
}

fn runtime_lookup(snapshot: &McpGatewaySnapshot) -> impl Fn(&str) -> Option<ConnectorRuntime> + '_ {
    move |backend: &str| {
        snapshot
            .backends
            .iter()
            .find(|b| b.name == backend)
            .map(|b| {
                let rt = ConnectorRuntime {
                    running: b.running,
                    memory_mb: b.memory_mb,
                    last_used_at: b.last_used_at.clone(),
                    ..Default::default()
                };
                // == Lane Q == counters and health.
                match runtime::existing_stats(backend) {
                    Some(stats) => rt.with_stats(&stats.snapshot()),
                    None => rt,
                }
            })
    }
}

async fn overview(state: &AppState) -> VeloxResult<ConnectorsOverview> {
    let paths = connector_paths(state)?;
    let snapshot = state.mcp.snapshot().await;
    tokio::task::spawn_blocking(move || {
        manager::list(&paths, system_store(), &runtime_lookup(&snapshot))
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

async fn require_embedded_gateway(state: &AppState) -> VeloxResult<()> {
    if state.mcp.mode().await != McpGatewayMode::Embedded {
        return Err(VeloxError::Mcp(
            "The Velox MCP gateway is not running in this window, so it cannot serve connectors"
                .to_string(),
        ));
    }
    Ok(())
}

/// Catalog + state of every connector, the agent configs found, and the gateway port.
#[tauri::command]
pub async fn list_connectors(
    app: AppHandle,
    state: State<'_, AppState>,
) -> VeloxResult<ConnectorsOverview> {
    ensure_runtime_emitter(&app); // == Lane Q ==
    overview(&state).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnableConnectorResult {
    pub outcome: EnableOutcome,
    pub overview: ConnectorsOverview,
}

/// Explicit user action: store secrets, add the backend, register it in `targets`.
#[tauri::command]
pub async fn enable_connector(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    fields: FieldValues,
    targets: Vec<String>,
) -> VeloxResult<EnableConnectorResult> {
    ensure_runtime_emitter(&app); // == Lane Q ==
    require_embedded_gateway(&state).await?;
    let paths = connector_paths(&state)?;
    let outcome = tokio::task::spawn_blocking(move || {
        manager::enable(&paths, system_store(), &id, &fields, &targets)
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))??;
    let snapshot = state.mcp.reload_backends().await?;
    tools::forget_tools(&outcome.backend); // == Lane Q ==
    let _ = app.emit("mcp-updated", snapshot);
    Ok(EnableConnectorResult {
        outcome,
        overview: overview(&state).await?,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisableConnectorResult {
    pub outcome: DisableOutcome,
    pub overview: ConnectorsOverview,
}

/// Explicit user action: undo everything `enable_connector` wrote.
#[tauri::command]
pub async fn disable_connector(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    remove_secrets: bool,
) -> VeloxResult<DisableConnectorResult> {
    let paths = connector_paths(&state)?;
    let prev_backend = enabled_backend(&state, &id).await.ok().flatten(); // == Lane Q ==
    let outcome = tokio::task::spawn_blocking(move || {
        manager::disable(&paths, system_store(), &id, remove_secrets)
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))??;
    if let Some(backend) = prev_backend {
        tools::forget_tools(&backend); // == Lane Q ==
    }
    let snapshot = state.mcp.reload_backends().await?;
    let _ = app.emit("mcp-updated", snapshot);
    Ok(DisableConnectorResult {
        outcome,
        overview: overview(&state).await?,
    })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorTestResult {
    pub tool_count: usize,
    pub tools: Vec<String>,
}

/// `tools/list` against the connector. With `fields` (the dialog, before connecting) it runs a
/// throwaway copy with those values held in memory only; without them it asks the gateway.
#[tauri::command]
pub async fn test_connector(
    state: State<'_, AppState>,
    id: String,
    fields: Option<FieldValues>,
) -> VeloxResult<ConnectorTestResult> {
    let paths = connector_paths(&state)?;
    let request = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {} });

    let lookup_paths = paths.clone();
    let lookup_id = id.clone();
    let (entry, enabled_backend) = tokio::task::spawn_blocking(move || -> VeloxResult<_> {
        let entry = manager::catalog_entry(&lookup_paths, &lookup_id)?;
        let registry = manager::load_registry(&lookup_paths.registry_path)?;
        Ok((entry, registry.connectors.get(&lookup_id).map(|r| r.backend.clone())))
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))??;

    let response = match (fields, enabled_backend) {
        (None, Some(backend)) => {
            require_embedded_gateway(&state).await?;
            with_timeout(Duration::from_secs(330), state.mcp.call_backend(&backend, request)).await?
        }
        (fields, _) => {
            let values = fields.unwrap_or_default();
            let cfg_entry = entry.clone();
            let config = tokio::task::spawn_blocking(move || {
                manager::reveal_for_test(&cfg_entry, &values, system_store())
            })
            .await
            .map_err(|e| VeloxError::Mcp(e.to_string()))??;
            let limit = Duration::from_millis(config.timeout_ms + 10_000);
            let backend = StdioMcpBackend::new_with_schema_cache(
                format!("{}-test", entry.id),
                config,
                &Default::default(),
                None,
            );
            let result = with_timeout(limit, backend.handle_jsonrpc(request)).await;
            backend.sleep().await;
            result?
        }
    };
    parse_tools(response)
}

/// Phase 2: adds a user-defined connector (disconnected). Returns its id.
#[tauri::command]
pub async fn add_custom_connector(
    state: State<'_, AppState>,
    def: crate::connectors::custom::CustomConnectorDef,
) -> VeloxResult<String> {
    let paths = connector_paths(&state)?;
    tokio::task::spawn_blocking(move || crate::connectors::custom::add_custom(&paths, &def))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Removes a custom connector that is not connected (and its saved secrets).
#[tauri::command]
pub async fn remove_custom_connector(
    state: State<'_, AppState>,
    id: String,
) -> VeloxResult<ConnectorsOverview> {
    let paths = connector_paths(&state)?;
    tokio::task::spawn_blocking(move || {
        crate::connectors::custom::remove_custom(&paths, system_store(), &id)
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))??;
    overview(&state).await
}

/// MCP servers already in the Claude Code configs (names and commands, never env values).
#[tauri::command]
pub async fn list_import_candidates(
    state: State<'_, AppState>,
) -> VeloxResult<Vec<crate::connectors::custom::ImportCandidate>> {
    let paths = connector_paths(&state)?;
    tokio::task::spawn_blocking(move || crate::connectors::custom::import_candidates(&paths))
        .await
        .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Explicit user action: turn a Claude Code MCP entry into a connector. Returns its id.
#[tauri::command]
pub async fn import_claude_mcp(
    state: State<'_, AppState>,
    config_path: String,
    name: String,
) -> VeloxResult<String> {
    let paths = connector_paths(&state)?;
    tokio::task::spawn_blocking(move || {
        crate::connectors::custom::import_from_claude(
            &paths,
            system_store(),
            std::path::Path::new(&config_path),
            &name,
        )
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Opens a connector's documentation (`link` = "docs") or a field's "where do I get it?" page
/// (`link` = field key) in the default browser. Only https URLs from the catalog are opened.
#[tauri::command]
pub async fn open_connector_link(
    state: State<'_, AppState>,
    id: String,
    link: String,
) -> VeloxResult<()> {
    let paths = connector_paths(&state)?;
    tokio::task::spawn_blocking(move || -> VeloxResult<()> {
        let entry = manager::catalog_entry(&paths, &id)?;
        let url = if link == "docs" {
            entry.docs_url.clone()
        } else {
            entry
                .fields
                .iter()
                .find(|f| f.key == link)
                .and_then(|f| f.help_url.clone())
        }
        .ok_or_else(|| VeloxError::InvalidInput(format!("No link '{link}' for {id}")))?;
        let safe = url.starts_with("https://")
            && !url.contains(|c: char| c.is_whitespace() || c == '"' || c == '^' || c == '&');
        if !safe {
            return Err(VeloxError::InvalidInput("Refusing to open a non-https link".to_string()));
        }
        // explorer.exe hands a URL to the default browser without going through a shell.
        std::process::Command::new("explorer.exe").arg(&url).spawn()?;
        Ok(())
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/* ==== Lane Q (round 5): tools, playground, logs, restart and live runtime ================= */

/// The playground never waits longer than this, even if the server hangs.
const TOOL_CALL_TIMEOUT: Duration = Duration::from_secs(60);
/// `tools/list` may start the server, and an OAuth server waits for the browser sign-in.
const TOOLS_LIST_TIMEOUT: Duration = Duration::from_secs(330);

/// The gateway backend of a connected connector.
async fn enabled_backend(state: &AppState, id: &str) -> VeloxResult<Option<String>> {
    let paths = connector_paths(state)?;
    let id = id.to_string();
    tokio::task::spawn_blocking(move || -> VeloxResult<Option<String>> {
        let registry = manager::load_registry(&paths.registry_path)?;
        Ok(registry.connectors.get(&id).map(|r| r.backend.clone()))
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

async fn require_backend(state: &AppState, id: &str) -> VeloxResult<String> {
    let backend = enabled_backend(state, id)
        .await?
        .ok_or_else(|| VeloxError::InvalidInput(format!("Connect '{id}' first")))?;
    require_embedded_gateway(state).await?;
    Ok(backend)
}

/// Errors can quote what the server printed: hide its secrets before they reach the UI.
fn redacted(backend: &str, err: VeloxError) -> VeloxError {
    match runtime::existing_stats(backend) {
        Some(stats) => VeloxError::Mcp(stats.redact(&err.to_string())),
        None => err,
    }
}

/// Every tool of a connected connector (all `tools/list` pages), cached for 30 s.
#[tauri::command]
pub async fn list_connector_tools(
    state: State<'_, AppState>,
    id: String,
) -> VeloxResult<ConnectorToolsResult> {
    let backend = require_backend(&state, &id).await?;
    if let Some(cached) = tools::cached_tools(&backend) {
        return Ok(cached);
    }
    let mut all: Vec<ConnectorTool> = Vec::new();
    let mut cursor: Option<String> = None;
    for page in 0..tools::MAX_TOOL_PAGES {
        let request = tools::tools_list_request(page as u64 + 1, cursor.as_deref());
        let response = with_timeout(TOOLS_LIST_TIMEOUT, state.mcp.call_backend(&backend, request))
            .await
            .map_err(|e| redacted(&backend, e))?
            .ok_or_else(|| VeloxError::Mcp("The connector sent no answer".to_string()))?;
        let (page_tools, next) = tools::parse_tools_page(&response)
            .map_err(|msg| redacted(&backend, VeloxError::Mcp(msg)))?;
        all.extend(page_tools);
        match next {
            Some(next) => cursor = Some(next),
            None => break,
        }
    }
    let result = ConnectorToolsResult {
        tools: all,
        fetched_at: chrono::Utc::now().to_rfc3339(),
    };
    tools::store_tools(&backend, &result);
    Ok(result)
}

/// Runs one tool from the hub's playground, through the gateway like an agent would. Always
/// returns within 60 s: a hung server yields an error result, not a hung command.
#[tauri::command]
pub async fn call_connector_tool(
    state: State<'_, AppState>,
    id: String,
    tool: String,
    args: Value,
) -> VeloxResult<ConnectorToolCallResult> {
    if tool.trim().is_empty() || tool.len() > 256 || tool.contains(['\r', '\n', '\0']) {
        return Err(VeloxError::InvalidInput("Invalid tool name".to_string()));
    }
    let args = tools::normalize_args(args).map_err(VeloxError::InvalidInput)?;
    let backend = require_backend(&state, &id).await?;
    Ok(run_tool_call(&state.mcp, &backend, &tool, args, TOOL_CALL_TIMEOUT).await)
}

/// One playground call with a hard deadline: past `limit` the request is dropped and an error
/// result comes back, however long the backend's own timeout is.
pub(crate) async fn run_tool_call(
    mcp: &crate::mcp::gateway::McpGatewayManager,
    backend: &str,
    tool: &str,
    args: Value,
    limit: Duration,
) -> ConnectorToolCallResult {
    let started = std::time::Instant::now();
    let request = tools::tools_call_request(1, tool, args);
    let outcome = tokio::time::timeout(limit, mcp.call_backend(backend, request)).await;
    let duration_ms = started.elapsed().as_millis() as u64;
    let stats = runtime::existing_stats(backend);
    let failure = |text: String| ConnectorToolCallResult {
        is_error: true,
        text,
        raw: Value::Null,
        duration_ms,
        truncated: false,
    };
    let mut result = match outcome {
        Err(_) => {
            let msg = format!("The tool did not answer within {} s", limit.as_secs());
            // The dropped request never reached the backend's own counter.
            if let Some(stats) = &stats {
                stats.record_call(duration_ms, Some(&msg));
            }
            failure(msg)
        }
        Ok(Err(err)) => failure(err.to_string()),
        Ok(Ok(None)) => failure("The connector sent no answer".to_string()),
        Ok(Ok(Some(response))) => tools::format_call_result(&response, duration_ms),
    };
    if let Some(stats) = &stats {
        result.text = stats.redact(&result.text);
        redact_json_value(&mut result.raw, stats);
    }
    result
}

/// Redacts secrets from every string inside a JSON value without breaking JSON structure or
/// missing JSON-escaped characters.
fn redact_json_value(value: &mut Value, stats: &runtime::BackendStats) {
    match value {
        Value::String(s) => {
            let clean = stats.redact(s);
            if clean != *s {
                *s = clean;
            }
        }
        Value::Array(items) => {
            for item in items {
                redact_json_value(item, stats);
            }
        }
        Value::Object(map) => {
            for v in map.values_mut() {
                redact_json_value(v, stats);
            }
        }
        _ => {}
    }
}

/// The connector's recent stderr and lifecycle events (secrets redacted). Empty when it is not
/// connected or never ran.
#[tauri::command]
pub async fn connector_logs(
    state: State<'_, AppState>,
    id: String,
) -> VeloxResult<Vec<ConnectorLogLine>> {
    Ok(enabled_backend(&state, &id)
        .await?
        .and_then(|backend| runtime::existing_stats(&backend))
        .map(|stats| stats.logs())
        .unwrap_or_default())
}

/// Stops the connector's server and starts it again (in the background).
#[tauri::command]
pub async fn restart_connector(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> VeloxResult<ConnectorsOverview> {
    ensure_runtime_emitter(&app);
    let backend = require_backend(&state, &id).await?;
    tools::forget_tools(&backend);
    state.mcp.restart_backend(&backend).await?;
    overview(&state).await
}

/// Searches the official MCP Registry (`version=latest`), falling back to the on-disk cache
/// in `%APPDATA%\velox\registry-cache.json` when offline.
#[tauri::command]
pub async fn search_connector_registry(
    state: State<'_, AppState>,
    query: String,
    cursor: Option<String>,
) -> VeloxResult<RegistrySearchResult> {
    let paths = connector_paths(&state)?;
    let cache_path = velox_config_dir().join("registry-cache.json");
    registry::search(&paths, &cache_path, &query, cursor.as_deref()).await
}

/// Adds a server from the official MCP Registry as a disconnected connector (`origin: "registry"`),
/// returning its id so the UI can open the setup dialog.
#[tauri::command]
pub async fn add_registry_connector(
    state: State<'_, AppState>,
    name: String,
    version: String,
    option: usize,
) -> VeloxResult<String> {
    let paths = connector_paths(&state)?;
    let cache_path = velox_config_dir().join("registry-cache.json");
    registry::add_from_registry(&paths, &cache_path, &name, &version, option).await
}

/// Payload of the `connector-runtime` event.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectorRuntimeEvent {
    id: String,
    state: manager::ConnectorState,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    runtime: ConnectorRuntime,
}

/// Starts (once) the task that pushes `connector-runtime` events. It sleeps on a `Notify` until
/// a backend changes (no polling), then waits 1 s so every connector gets at most one event per
/// second, and sends only connectors whose stats moved since their last event.
fn ensure_runtime_emitter(app: &AppHandle) {
    static STARTED: std::sync::OnceLock<()> = std::sync::OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut sent: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
        loop {
            runtime::changes().notified().await;
            tokio::time::sleep(Duration::from_secs(1)).await;
            let state = app.state::<AppState>();
            let Ok(paths) = connector_paths(&state) else {
                continue;
            };
            let registry = match tokio::task::spawn_blocking(move || {
                manager::load_registry(&paths.registry_path)
            })
            .await
            {
                Ok(Ok(registry)) => registry,
                _ => continue,
            };
            let changed: Vec<(String, String, u64)> = registry
                .connectors
                .iter()
                .filter_map(|(id, record)| {
                    let version = runtime::existing_stats(&record.backend)?.version();
                    (sent.get(id).copied().unwrap_or(0) != version)
                        .then(|| (id.clone(), record.backend.clone(), version))
                })
                .collect();
            if changed.is_empty() {
                continue;
            }
            let snapshot = state.mcp.snapshot().await;
            let lookup = runtime_lookup(&snapshot);
            for (id, backend, version) in changed {
                let rt = lookup(&backend).unwrap_or_default();
                let down = rt.health.as_deref() == Some("down");
                let event = ConnectorRuntimeEvent {
                    id: id.clone(),
                    state: if down {
                        manager::ConnectorState::Error
                    } else {
                        manager::ConnectorState::On
                    },
                    error: if down { rt.last_error.clone() } else { None },
                    runtime: rt,
                };
                let _ = app.emit("connector-runtime", event);
                sent.insert(id, version);
            }
        }
    });
}

async fn with_timeout<F>(limit: Duration, fut: F) -> VeloxResult<Option<Value>>
where
    F: std::future::Future<Output = VeloxResult<Option<Value>>>,
{
    tokio::time::timeout(limit, fut)
        .await
        .map_err(|_| VeloxError::Mcp("The connector did not answer in time".to_string()))?
}

fn parse_tools(response: Option<Value>) -> VeloxResult<ConnectorTestResult> {
    let response =
        response.ok_or_else(|| VeloxError::Mcp("The connector sent no answer".to_string()))?;
    if let Some(err) = response.get("error") {
        let msg = err
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("unknown error");
        return Err(VeloxError::Mcp(msg.to_string()));
    }
    let tools: Vec<String> = response
        .get("result")
        .and_then(|r| r.get("tools"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Ok(ConnectorTestResult {
        tool_count: tools.len(),
        tools,
    })
}

// == Lane Q ==
#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::mcp::gateway::McpGatewayManager;

    /// Answers every request except `tools/call`, which it never answers.
    const PS_HANGING_SERVER: &str = r#"
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $m = $line | ConvertFrom-Json
  if ($m.method -eq 'initialize') {
    $r = @{ jsonrpc = '2.0'; id = $m.id; result = @{ protocolVersion = $m.params.protocolVersion; capabilities = @{}; serverInfo = @{ name = 'hang' } } }
    [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress -Depth 6))
  } elseif ($m.method -ne 'tools/call' -and $null -ne $m.id) {
    $r = @{ jsonrpc = '2.0'; id = $m.id; result = @{ tools = @() } }
    [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress -Depth 6))
  }
}
"#;

    #[tokio::test]
    async fn playground_call_respects_its_deadline_when_the_backend_hangs() {
        let dir = std::env::temp_dir().join(format!("velox-q-hang-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("hang.ps1");
        std::fs::write(&script, PS_HANGING_SERVER).unwrap();
        let name = format!("q-hang-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
        let file = dir.join("backends.json");
        // The backend itself would wait 120 s.
        let backends = json!({ "backends": { name.clone(): {
            "command": "powershell",
            "args": ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
            "timeoutMs": 120000,
            "idleMs": 60000
        }}});
        std::fs::write(&file, backends.to_string()).unwrap();
        let mgr = McpGatewayManager::with_schema_cache_path(file, 0, None);

        // Warm up (spawn + initialize) so the deadline only measures the hung call.
        mgr.call_backend(&name, json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}))
            .await
            .ok();
        let started = std::time::Instant::now();
        let result = run_tool_call(&mgr, &name, "anything", json!({}), Duration::from_secs(2)).await;
        let elapsed = started.elapsed();
        let calls = runtime::existing_stats(&name).unwrap().snapshot();
        mgr.sleep_all().await.unwrap();
        let _ = std::fs::remove_dir_all(&dir);

        assert!(elapsed < Duration::from_secs(5), "took {elapsed:?}");
        assert!(result.is_error);
        assert_eq!(result.text, "The tool did not answer within 2 s");
        assert_eq!((calls.call_count, calls.error_count), (1, 1));
    }

    #[test]
    fn redact_json_value_handles_escaped_secrets_without_breaking_json() {
        let stats = runtime::BackendStats::new();
        stats.process_started(None, vec!["sec\"ret\\val".to_string()]);
        let mut raw = json!([
            { "type": "text", "text": "leaked sec\"ret\\val here" },
            { "nested": { "arr": ["ok", "sec\"ret\\val"] } }
        ]);
        redact_json_value(&mut raw, &stats);
        assert_eq!(raw[0]["text"], "leaked •••• here");
        assert_eq!(raw[1]["nested"]["arr"][1], "••••");
    }
}
