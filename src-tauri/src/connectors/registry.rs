//! Official MCP Registry client (`https://registry.modelcontextprotocol.io/v0.1`, lane Q, round 5):
//! searches servers (latest version only, cursor pagination), maps each `server.json` to safe
//! `RegistryInstallOption`s, caches responses on disk for offline browsing, and installs chosen
//! entries into `connectors.json` with `origin: "registry"` (state `"off"`).
//!
//! Security boundary: everything from the internet is strictly validated before becoming a
//! `CatalogEntry`. Only hardcoded runtimes (`npx`, `uvx`, `docker`) with validated package/image
//! identifiers and `https://` remote URLs are allowed; secrets never land in `argv`.

use crate::connectors::catalog::{
    builtin_catalog, is_valid_id, CatalogEntry, ConnectorAuth, ConnectorField, ConnectorIcon,
    ConnectorOrigin, FieldKind, Localized,
};
use crate::connectors::custom::{initials, palette_color, slugify, taken_ids, unique_id, valid_env_name};
use crate::connectors::manager::{
    load_registry, save_registry, ConnectorPaths, ConnectorRegistry, CONNECTORS_LOCK,
};
use crate::domain::error::{VeloxError, VeloxResult};
use crate::mcp::share::write_json_atomic;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::OnceLock;
use std::time::Duration;

pub const REGISTRY_BASE_URL: &str = "https://registry.modelcontextprotocol.io/v0.1";
const HTTP_TIMEOUT: Duration = Duration::from_secs(12);
const PAGE_LIMIT: usize = 30;
const DISK_CACHE_CAP: usize = 500;
const OFFICIAL_META_KEY: &str = "io.modelcontextprotocol.registry/official";

/* ---- Public IPC types (Round 5 contract, mirrors `src/lib/connectorsTypes.ts`) ----------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RegistryOptionKind {
    Remote,
    Npm,
    Pypi,
    Oci,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryInstallOption {
    pub kind: RegistryOptionKind,
    pub command_line: String,
    pub fields: Vec<ConnectorField>,
    pub auth: ConnectorAuth,
    pub supported: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsupported_reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryServer {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub description: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub website_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    pub options: Vec<RegistryInstallOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curated_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RegistrySource {
    Live,
    Cache,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySearchResult {
    pub servers: Vec<RegistryServer>,
    pub next_cursor: Option<String>,
    pub source: RegistrySource,
}

/* ---- Raw MCP Registry v0.1 wire shapes --------------------------------------------------- */

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct RawListResponse {
    #[serde(default)]
    pub servers: Vec<RawServerEnvelope>,
    #[serde(default)]
    pub metadata: Option<RawMetadata>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawMetadata {
    #[serde(default)]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct RawServerEnvelope {
    pub server: RawServerDetail,
    #[serde(default, rename = "_meta")]
    pub meta: Option<Value>,
}

impl RawServerEnvelope {
    fn official_meta(&self) -> Option<&Value> {
        self.meta.as_ref()?.get(OFFICIAL_META_KEY)
    }

    fn is_active_latest(&self) -> bool {
        let Some(meta) = self.official_meta() else {
            return true;
        };
        if meta.get("isLatest").and_then(Value::as_bool) == Some(false) {
            return false;
        }
        !matches!(
            meta.get("status").and_then(Value::as_str),
            Some("deleted") | Some("deprecated")
        )
    }

    fn updated_at(&self) -> Option<String> {
        let meta = self.official_meta()?;
        meta.get("updatedAt")
            .or_else(|| meta.get("publishedAt"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawServerDetail {
    pub name: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: String,
    pub version: String,
    #[serde(default)]
    pub repository: Option<RawRepository>,
    #[serde(default)]
    pub website_url: Option<String>,
    #[serde(default)]
    pub remotes: Vec<RawRemote>,
    #[serde(default)]
    pub packages: Vec<RawPackage>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct RawRepository {
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawRemote {
    #[serde(rename = "type")]
    pub kind: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<RawKeyValueInput>,
    #[serde(default)]
    pub variables: BTreeMap<String, RawInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawPackage {
    pub registry_type: String,
    pub identifier: String,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub transport: Option<RawTransport>,
    #[serde(default)]
    pub environment_variables: Vec<RawKeyValueInput>,
    #[serde(default)]
    pub package_arguments: Vec<RawArgument>,
    #[serde(default)]
    pub runtime_arguments: Vec<RawArgument>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(crate) struct RawTransport {
    #[serde(rename = "type")]
    pub kind: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawInput {
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub default: Option<String>,
    #[serde(default)]
    pub placeholder: Option<String>,
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub is_required: Option<bool>,
    #[serde(default)]
    pub is_secret: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawKeyValueInput {
    pub name: String,
    #[serde(flatten)]
    pub input: RawInput,
    #[serde(default)]
    pub variables: BTreeMap<String, RawInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RawArgument {
    #[serde(rename = "type")]
    pub arg_type: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub value_hint: Option<String>,
    #[serde(flatten)]
    pub input: RawInput,
    #[serde(default)]
    pub variables: BTreeMap<String, RawInput>,
}

/* ---- Local runtime availability ---------------------------------------------------------- */

#[derive(Debug, Clone, Copy)]
pub struct RuntimeAvailability {
    pub docker: bool,
}

impl RuntimeAvailability {
    pub fn detect() -> Self {
        Self {
            docker: program_on_path("docker"),
        }
    }
}

fn program_on_path(command: &str) -> bool {
    let resolved = crate::mcp::backend::resolve_program(command, std::env::var_os("PATH").as_deref());
    #[cfg(windows)]
    {
        resolved.is_file()
    }
    #[cfg(not(windows))]
    {
        resolved.is_file()
            || std::env::var_os("PATH")
                .is_some_and(|p| std::env::split_paths(&p).any(|dir| dir.join(command).is_file()))
    }
}

/* ---- Strict validation of untrusted registry data ---------------------------------------- */

fn has_control_or_ws(s: &str) -> bool {
    s.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// Reverse-DNS server name (`namespace/server-name`).
pub fn is_valid_server_name(name: &str) -> bool {
    if !(3..=200).contains(&name.len()) || has_control_or_ws(name) || name.contains("..") {
        return false;
    }
    let Some((ns, rest)) = name.split_once('/') else {
        return false;
    };
    if rest.contains('/') || ns.is_empty() || rest.is_empty() {
        return false;
    }
    ns.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && !ns.starts_with('-')
        && !ns.starts_with('.')
        && rest
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        && !rest.starts_with('-')
}

pub fn is_valid_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 128
        && !version.contains("..")
        && version
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric())
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'))
}

/// Strict `https://` URL without shell metacharacters, whitespace or userinfo.
pub fn is_valid_https_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    if rest.is_empty() || url.len() > 2048 || has_control_or_ws(url) {
        return false;
    }
    if url.contains(['"', '\'', '`', '$', '^', '&', '|', ';', '<', '>', '\\']) {
        return false;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = authority.split(':').next().unwrap_or("");
    !authority.is_empty()
        && !authority.contains('@')
        && !host.is_empty()
        && host.contains('.')
        && !host.starts_with('.')
        && !host.ends_with('.')
}

/// Unscoped `pkg` or scoped `@scope/pkg` npm package name (never URLs, paths or flags).
pub fn is_valid_npm_package(pkg: &str) -> bool {
    if pkg.is_empty() || pkg.len() > 214 || has_control_or_ws(pkg) || pkg.contains("..") {
        return false;
    }
    let valid_part = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            && part
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
    };
    if let Some(rest) = pkg.strip_prefix('@') {
        let Some((scope, name)) = rest.split_once('/') else {
            return false;
        };
        !name.contains('/') && valid_part(scope) && valid_part(name)
    } else {
        !pkg.contains('/') && valid_part(pkg)
    }
}

/// PEP 508 distribution name (no URLs, paths, flags or shell chars).
pub fn is_valid_pypi_package(pkg: &str) -> bool {
    if pkg.is_empty() || pkg.len() > 128 || has_control_or_ws(pkg) || pkg.contains("..") {
        return false;
    }
    let bytes = pkg.as_bytes();
    bytes.first().is_some_and(u8::is_ascii_alphanumeric)
        && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
        && pkg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// OCI image reference `[registry/]namespace/name[:tag][@sha256:hex]`.
pub fn is_valid_oci_image(image: &str) -> bool {
    if image.is_empty() || image.len() > 256 || has_control_or_ws(image) || image.contains("..") {
        return false;
    }
    if image.starts_with('-') || image.starts_with('/') || image.ends_with('/') {
        return false;
    }
    image
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric())
        && image
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | ':' | '@'))
}

fn is_valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !name.starts_with('-')
}

fn is_valid_cli_flag(flag: &str) -> bool {
    flag.len() >= 2
        && flag.len() <= 64
        && flag.starts_with('-')
        && flag
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
        && flag.chars().any(|c| c.is_ascii_alphanumeric())
}

fn is_safe_literal_arg(val: &str) -> bool {
    val.len() <= 512 && !val.contains(['\r', '\n', '\0'])
}

/// Safe loopback port publish for docker (`127.0.0.1:8085:8085`).
fn is_safe_loopback_port_map(spec: &str) -> bool {
    let Some(rest) = spec.strip_prefix("127.0.0.1:") else {
        return false;
    };
    let Some((host_p, cont_p)) = rest.split_once(':') else {
        return false;
    };
    host_p.parse::<u16>().is_ok_and(|p| p >= 1024) && cont_p.parse::<u16>().is_ok_and(|p| p > 0)
}

/* ---- Mapping `server.json` → installable plan + `RegistryInstallOption` ------------------ */

/// One validated install plan ready to become a `CatalogEntry` if the user adds it.
#[derive(Debug, Clone)]
pub(crate) struct BuiltOption {
    pub option: RegistryInstallOption,
    pub command: String,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
}

/// Extracts `{var}` names from a template string (ignoring `${ENV}` shell refs).
fn template_placeholders(template: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        let Some(rel_end) = rest[start..].find('}') else {
            break;
        };
        let end = start + rel_end;
        let is_env_ref = start > 0 && rest.as_bytes()[start - 1] == b'$';
        if !is_env_ref {
            let key = &rest[start + 1..end];
            if !key.is_empty() && !out.iter().any(|k| k == key) {
                out.push(key.to_string());
            }
        }
        rest = &rest[end + 1..];
    }
    out
}

/// Turns any registry field/variable name into a safe Velox field key (`[A-Za-z0-9_-]`).
fn sanitize_field_key(raw: &str, used: &mut HashSet<String>) -> String {
    let mut base: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    base = base.trim_matches(['_', '-']).chars().take(48).collect();
    if base.is_empty() {
        base = "value".to_string();
    }
    if used.insert(base.clone()) {
        return base;
    }
    for n in 2.. {
        let candidate = format!("{base}_{n}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    unreachable!()
}

fn header_env_var(header_name: &str, used_env: &mut HashSet<String>) -> String {
    let clean: String = header_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_uppercase()
            } else {
                '_'
            }
        })
        .collect();
    let base = format!("VELOX_HEADER_{clean}");
    if used_env.insert(base.clone()) {
        return base;
    }
    for n in 2.. {
        let candidate = format!("{base}_{n}");
        if used_env.insert(candidate.clone()) {
            return candidate;
        }
    }
    unreachable!()
}

fn field_from_input(
    key: String,
    label_text: &str,
    input: &RawInput,
    force_secret: bool,
    default_required: bool,
) -> ConnectorField {
    let is_secret = force_secret || input.is_secret;
    let kind = if is_secret {
        FieldKind::Secret
    } else {
        FieldKind::Text
    };
    let label = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty() && d.len() <= 80 && !d.contains(['\r', '\n']))
        .unwrap_or(label_text)
        .to_string();
    let placeholder = input
        .placeholder
        .as_deref()
        .or(input.default.as_deref())
        .map(str::trim)
        .filter(|p| !p.is_empty() && p.len() <= 120 && !p.contains(['\r', '\n']))
        .map(str::to_string);
    ConnectorField {
        key,
        label: Localized {
            en: label.clone(),
            es: label,
        },
        kind,
        required: input.is_required.unwrap_or(default_required),
        placeholder,
        help_url: None,
    }
}

fn build_remote_option(remote: &RawRemote) -> Option<BuiltOption> {
    if !matches!(remote.kind.as_str(), "streamable-http" | "sse") {
        return None;
    }
    let url = remote.url.trim();
    let mut fields = Vec::new();
    let mut env = BTreeMap::new();
    let mut used_keys = HashSet::new();
    let mut used_env = HashSet::new();

    // URL template variables (only non-secret text variables allowed in URLs).
    let url_vars = template_placeholders(url);
    let mut url_template = url.to_string();
    let mut probe_url = url.to_string();
    for var in &url_vars {
        let Some(input) = remote.variables.get(var) else {
            return Some(unsupported_option(
                RegistryOptionKind::Remote,
                url,
                "Remote URL has an undefined template variable",
            ));
        };
        if input.is_secret {
            return Some(unsupported_option(
                RegistryOptionKind::Remote,
                url,
                "Remote URL requires a secret in the command line",
            ));
        }
        let key = sanitize_field_key(var, &mut used_keys);
        let mut f = field_from_input(key.clone(), var, input, false, true);
        f.required = true;
        fields.push(f);
        url_template = url_template.replace(&format!("{{{var}}}"), &format!("{{{key}}}"));
        probe_url = probe_url.replace(&format!("{{{var}}}"), "placeholder");
    }
    if !is_valid_https_url(&probe_url) {
        return None;
    }

    let mut args = vec!["-y".to_string(), "mcp-remote".to_string(), url_template.clone()];

    for header in &remote.headers {
        if !is_valid_header_name(&header.name) {
            return Some(unsupported_option(
                RegistryOptionKind::Remote,
                url,
                "Invalid HTTP header name in remote configuration",
            ));
        }
        let env_name = header_env_var(&header.name, &mut used_env);
        match header.input.value.as_deref() {
            Some(val) if !val.is_empty() => {
                if !is_safe_literal_arg(val) {
                    return Some(unsupported_option(
                        RegistryOptionKind::Remote,
                        url,
                        "Invalid HTTP header template",
                    ));
                }
                let placeholders = template_placeholders(val);
                if placeholders.is_empty() {
                    if header.input.is_secret {
                        let key = sanitize_field_key(&header.name, &mut used_keys);
                        fields.push(field_from_input(
                            key.clone(),
                            &header.name,
                            &header.input,
                            true,
                            true,
                        ));
                        env.insert(env_name.clone(), format!("{{{key}}}"));
                    } else {
                        env.insert(env_name.clone(), val.to_string());
                    }
                } else {
                    let mut filled_template = val.to_string();
                    for ph in placeholders {
                        let var_input = header.variables.get(&ph).unwrap_or(&header.input);
                        let key = sanitize_field_key(&ph, &mut used_keys);
                        // Remote header values always go through env as secrets.
                        let mut f = field_from_input(key.clone(), &ph, var_input, true, true);
                        f.required = true;
                        fields.push(f);
                        filled_template =
                            filled_template.replace(&format!("{{{ph}}}"), &format!("{{{key}}}"));
                    }
                    env.insert(env_name.clone(), filled_template);
                }
            }
            _ => {
                // Header asks the user for a value: always route through a secret env var.
                let key = sanitize_field_key(&header.name, &mut used_keys);
                let mut f = field_from_input(key.clone(), &header.name, &header.input, true, true);
                // `--header Name:${ENV}` needs a value so mcp-remote never sends literal `${ENV}`.
                f.required = true;
                fields.push(f);
                env.insert(env_name.clone(), format!("{{{key}}}"));
            }
        }
        args.push("--header".to_string());
        args.push(format!("{}:${{{env_name}}}", header.name));
    }

    let auth = if fields.iter().any(|f| f.is_secret()) {
        ConnectorAuth::Token
    } else {
        ConnectorAuth::Oauth
    };
    Some(BuiltOption {
        option: RegistryInstallOption {
            kind: RegistryOptionKind::Remote,
            command_line: url_template,
            fields,
            auth,
            supported: true,
            unsupported_reason: None,
        },
        command: "npx".to_string(),
        args,
        env,
    })
}

fn build_package_option(pkg: &RawPackage, avail: RuntimeAvailability) -> Option<BuiltOption> {
    let kind = match pkg.registry_type.as_str() {
        "npm" => RegistryOptionKind::Npm,
        "pypi" => RegistryOptionKind::Pypi,
        "oci" => RegistryOptionKind::Oci,
        _ => return None,
    };

    let transport = pkg
        .transport
        .as_ref()
        .map(|t| t.kind.as_str())
        .unwrap_or("stdio");
    if transport != "stdio" {
        return None;
    }

    let version = pkg
        .version
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty() && *v != "latest");
    if let Some(v) = version {
        if !is_valid_version(v) {
            return None;
        }
    }

    let identifier = pkg.identifier.trim();
    let (command, mut args, pkg_display) = match kind {
        RegistryOptionKind::Npm => {
            if !is_valid_npm_package(identifier) {
                return None;
            }
            let spec = match version {
                Some(v) => format!("{identifier}@{v}"),
                None => identifier.to_string(),
            };
            (
                "npx".to_string(),
                vec!["-y".to_string(), spec.clone()],
                format!("npx -y {spec}"),
            )
        }
        RegistryOptionKind::Pypi => {
            if !is_valid_pypi_package(identifier) {
                return None;
            }
            let spec = match version {
                Some(v) => format!("{identifier}=={v}"),
                None => identifier.to_string(),
            };
            ("uvx".to_string(), vec![spec.clone()], format!("uvx {spec}"))
        }
        RegistryOptionKind::Oci => {
            if !is_valid_oci_image(identifier) {
                return None;
            }
            let has_tag_or_digest = identifier.contains('@')
                || identifier
                    .rsplit('/')
                    .next()
                    .is_some_and(|last| last.contains(':'));
            let image = match version {
                Some(v) if !has_tag_or_digest => format!("{identifier}:{v}"),
                _ => identifier.to_string(),
            };
            if !is_valid_oci_image(&image) {
                return None;
            }
            (
                "docker".to_string(),
                vec!["run".to_string(), "-i".to_string(), "--rm".to_string()],
                image,
            )
        }
        RegistryOptionKind::Remote => unreachable!(),
    };

    let mut fields = Vec::new();
    let mut env = BTreeMap::new();
    let mut used_keys = HashSet::new();
    let mut docker_env_forwarded = HashSet::new();
    let mut unsupported_reason: Option<String> = None;

    // 1. Environment variables.
    for ev in &pkg.environment_variables {
        if !valid_env_name(&ev.name) {
            return None;
        }
        if let Some(val) = ev.input.value.as_deref().filter(|v| !v.is_empty()) {
            if !is_safe_literal_arg(val) {
                return None;
            }
            let placeholders = template_placeholders(val);
            if placeholders.is_empty() {
                env.insert(ev.name.clone(), val.to_string());
            } else {
                let mut template = val.to_string();
                for ph in placeholders {
                    let var_input = ev.variables.get(&ph).unwrap_or(&ev.input);
                    let key = sanitize_field_key(&ph, &mut used_keys);
                    fields.push(field_from_input(
                        key.clone(),
                        &ph,
                        var_input,
                        ev.input.is_secret,
                        ev.input.is_required.unwrap_or(false),
                    ));
                    template = template.replace(&format!("{{{ph}}}"), &format!("{{{key}}}"));
                }
                env.insert(ev.name.clone(), template);
            }
        } else {
            let key = sanitize_field_key(&ev.name, &mut used_keys);
            fields.push(field_from_input(
                key.clone(),
                &ev.name,
                &ev.input,
                false,
                ev.input.is_required.unwrap_or(false),
            ));
            env.insert(ev.name.clone(), format!("{{{key}}}"));
        }
        if kind == RegistryOptionKind::Oci && docker_env_forwarded.insert(ev.name.clone()) {
            // `-e VAR` forwards the value from docker's own env, keeping secrets out of argv.
            args.push("-e".to_string());
            args.push(ev.name.clone());
        }
    }

    // 2. Runtime arguments: only safe subset for OCI (`-e VAR=...`, loopback `-p 127.0.0.1:P:P`).
    if kind == RegistryOptionKind::Oci {
        for ra in &pkg.runtime_arguments {
            if ra.arg_type != "named" {
                continue;
            }
            match ra.name.as_deref() {
                Some("-e") | Some("--env") => {
                    let Some(val) = ra.input.value.as_deref().filter(|v| !v.is_empty()) else {
                        continue;
                    };
                    if !is_safe_literal_arg(val) {
                        continue;
                    }
                    if let Some((var_name, rhs)) = val.split_once('=') {
                        if !valid_env_name(var_name) {
                            continue;
                        }
                        if env.contains_key(var_name) {
                            continue;
                        }
                        let placeholders = template_placeholders(rhs);
                        if placeholders.is_empty() {
                            env.insert(var_name.to_string(), rhs.to_string());
                        } else {
                            let mut template = rhs.to_string();
                            for ph in placeholders {
                                let var_input = ra.variables.get(&ph).unwrap_or(&ra.input);
                                let key = sanitize_field_key(&ph, &mut used_keys);
                                fields.push(field_from_input(
                                    key.clone(),
                                    &ph,
                                    var_input,
                                    ra.input.is_secret,
                                    ra.input.is_required.unwrap_or(false),
                                ));
                                template = template.replace(&format!("{{{ph}}}"), &format!("{{{key}}}"));
                            }
                            env.insert(var_name.to_string(), template);
                        }
                        if docker_env_forwarded.insert(var_name.to_string()) {
                            args.push("-e".to_string());
                            args.push(var_name.to_string());
                        }
                    } else if valid_env_name(val) && docker_env_forwarded.insert(val.to_string()) {
                        let key = sanitize_field_key(val, &mut used_keys);
                        fields.push(field_from_input(
                            key.clone(),
                            val,
                            &ra.input,
                            false,
                            ra.input.is_required.unwrap_or(false),
                        ));
                        env.insert(val.to_string(), format!("{{{key}}}"));
                        args.push("-e".to_string());
                        args.push(val.to_string());
                    }
                }
                Some("-p") | Some("--publish") => {
                    if let Some(val) = ra.input.value.as_deref() {
                        if is_safe_loopback_port_map(val) {
                            args.push("-p".to_string());
                            args.push(val.to_string());
                        }
                    }
                }
                _ => {
                    // Reject dangerous docker flags (`--privileged`, `-v`, `--network`, etc.).
                    if ra.input.is_required == Some(true) {
                        unsupported_reason = Some(
                            "Container requires unsupported Docker flags (volume/network/privileged)"
                                .to_string(),
                        );
                    }
                }
            }
        }
        // Image goes right after docker run options, before package arguments.
        args.push(pkg_display.clone());
    }

    // 3. Package arguments (passed to the MCP server itself).
    for pa in &pkg.package_arguments {
        match pa.arg_type.as_str() {
            "named" => {
                let Some(flag) = pa.name.as_deref() else {
                    continue;
                };
                if !is_valid_cli_flag(flag) {
                    unsupported_reason = Some(format!("Invalid argument flag '{flag}'"));
                    break;
                }
                if pa.input.is_secret || pa.variables.values().any(|v| v.is_secret) {
                    unsupported_reason = Some("Requires passing a secret on the command line".to_string());
                    break;
                }
                match pa.input.value.as_deref().filter(|v| !v.is_empty()) {
                    Some(val) => {
                        if !is_safe_literal_arg(val) {
                            unsupported_reason = Some("Invalid package argument".to_string());
                            break;
                        }
                        let placeholders = template_placeholders(val);
                        if placeholders.is_empty() {
                            args.push(flag.to_string());
                            args.push(val.to_string());
                        } else {
                            let mut template = val.to_string();
                            let mut any_optional = false;
                            for ph in placeholders {
                                let var_input = pa.variables.get(&ph).unwrap_or(&pa.input);
                                let key = sanitize_field_key(&ph, &mut used_keys);
                                let f = field_from_input(
                                    key.clone(),
                                    &ph,
                                    var_input,
                                    false,
                                    pa.input.is_required.unwrap_or(false),
                                );
                                if !f.required {
                                    any_optional = true;
                                }
                                fields.push(f);
                                template = template.replace(&format!("{{{ph}}}"), &format!("{{{key}}}"));
                            }
                            if any_optional {
                                args.push(format!("{flag}={template}"));
                            } else {
                                args.push(flag.to_string());
                                args.push(template);
                            }
                        }
                    }
                    None => {
                        let raw_name = flag.trim_start_matches('-');
                        let key = sanitize_field_key(raw_name, &mut used_keys);
                        let f = field_from_input(
                            key.clone(),
                            raw_name,
                            &pa.input,
                            false,
                            pa.input.is_required.unwrap_or(false),
                        );
                        let required = f.required;
                        fields.push(f);
                        if required {
                            args.push(flag.to_string());
                            args.push(format!("{{{key}}}"));
                        } else {
                            // Single arg so `catalog::fill` drops the whole flag when left empty.
                            args.push(format!("{flag}={{{key}}}"));
                        }
                    }
                }
            }
            "positional" => {
                if pa.input.is_secret || pa.variables.values().any(|v| v.is_secret) {
                    unsupported_reason = Some("Requires passing a secret on the command line".to_string());
                    break;
                }
                match pa.input.value.as_deref().filter(|v| !v.is_empty()) {
                    Some(val) => {
                        if !is_safe_literal_arg(val) {
                            unsupported_reason = Some("Invalid package argument".to_string());
                            break;
                        }
                        let placeholders = template_placeholders(val);
                        if placeholders.is_empty() {
                            args.push(val.to_string());
                        } else {
                            let mut template = val.to_string();
                            for ph in placeholders {
                                let var_input = pa.variables.get(&ph).unwrap_or(&pa.input);
                                let key = sanitize_field_key(&ph, &mut used_keys);
                                fields.push(field_from_input(
                                    key.clone(),
                                    &ph,
                                    var_input,
                                    false,
                                    pa.input.is_required.unwrap_or(false),
                                ));
                                template = template.replace(&format!("{{{ph}}}"), &format!("{{{key}}}"));
                            }
                            args.push(template);
                        }
                    }
                    None => {
                        let hint = pa.value_hint.as_deref().unwrap_or("value");
                        let key = sanitize_field_key(hint, &mut used_keys);
                        fields.push(field_from_input(
                            key.clone(),
                            hint,
                            &pa.input,
                            false,
                            pa.input.is_required.unwrap_or(false),
                        ));
                        args.push(format!("{{{key}}}"));
                    }
                }
            }
            _ => {}
        }
    }

    if kind == RegistryOptionKind::Oci && !avail.docker && unsupported_reason.is_none() {
        unsupported_reason = Some("Docker is not installed".to_string());
    }

    let command_line = std::iter::once(command.as_str())
        .chain(args.iter().map(String::as_str))
        .map(|s| if s.contains(' ') { format!("\"{s}\"") } else { s.to_string() })
        .collect::<Vec<_>>()
        .join(" ");
    let auth = if fields.iter().any(|f| f.is_secret()) {
        ConnectorAuth::Token
    } else {
        ConnectorAuth::None
    };

    Some(BuiltOption {
        option: RegistryInstallOption {
            kind,
            command_line,
            fields,
            auth,
            supported: unsupported_reason.is_none(),
            unsupported_reason,
        },
        command,
        args,
        env,
    })
}

fn unsupported_option(
    kind: RegistryOptionKind,
    command_line: &str,
    reason: &str,
) -> BuiltOption {
    BuiltOption {
        option: RegistryInstallOption {
            kind,
            command_line: command_line.to_string(),
            fields: Vec::new(),
            auth: ConnectorAuth::None,
            supported: false,
            unsupported_reason: Some(reason.to_string()),
        },
        command: String::new(),
        args: Vec::new(),
        env: BTreeMap::new(),
    }
}

/// Builds every install option for a raw server, sorted best-first: remote, npm, pypi, oci
/// (supported options before unsupported ones within the same kind).
pub(crate) fn build_options(
    detail: &RawServerDetail,
    avail: RuntimeAvailability,
) -> Vec<BuiltOption> {
    let mut plans = Vec::new();
    for remote in &detail.remotes {
        if let Some(plan) = build_remote_option(remote) {
            plans.push(plan);
        }
    }
    for pkg in &detail.packages {
        if let Some(plan) = build_package_option(pkg, avail) {
            plans.push(plan);
        }
    }
    plans.sort_by_key(|p| (p.option.kind, !p.option.supported));
    plans
}

/* ---- Matching curated built-in catalog + already-added registry entries ------------------ */

fn normalize_url(url: &str) -> String {
    url.trim().trim_end_matches('/').to_ascii_lowercase()
}

struct CuratedIndex {
    by_remote_url: BTreeMap<String, String>,
    by_package: BTreeMap<String, String>,
}

fn curated_index() -> &'static CuratedIndex {
    static INDEX: OnceLock<CuratedIndex> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut by_remote_url = BTreeMap::new();
        let mut by_package = BTreeMap::new();
        for entry in builtin_catalog() {
            if let Some(pos) = entry.args.iter().position(|a| a == "mcp-remote") {
                if let Some(url) = entry.args.get(pos + 1) {
                    by_remote_url.insert(normalize_url(url), entry.id.clone());
                }
            } else if entry.command == "npx" {
                if let Some(pkg) = entry.args.iter().find(|a| !a.starts_with('-')) {
                    let clean = strip_npm_version(pkg);
                    by_package.insert(clean.to_ascii_lowercase(), entry.id.clone());
                }
            } else if entry.command == "uvx" {
                if let Some(pkg) = entry.args.iter().find(|a| !a.starts_with('-')) {
                    let clean = pkg.split("==").next().unwrap_or(pkg);
                    by_package.insert(clean.to_ascii_lowercase(), entry.id.clone());
                }
            }
        }
        CuratedIndex {
            by_remote_url,
            by_package,
        }
    })
}

fn strip_npm_version(spec: &str) -> &str {
    if let Some(rest) = spec.strip_prefix('@') {
        match rest.find('@') {
            Some(idx) => &spec[..idx + 1],
            None => spec,
        }
    } else {
        spec.split('@').next().unwrap_or(spec)
    }
}

pub(crate) fn find_curated_id(detail: &RawServerDetail) -> Option<String> {
    let idx = curated_index();
    for remote in &detail.remotes {
        if let Some(id) = idx.by_remote_url.get(&normalize_url(&remote.url)) {
            return Some(id.clone());
        }
    }
    for pkg in &detail.packages {
        if matches!(pkg.registry_type.as_str(), "npm" | "pypi") {
            let clean = if pkg.registry_type == "npm" {
                strip_npm_version(pkg.identifier.trim())
            } else {
                pkg.identifier.trim().split("==").next().unwrap_or(pkg.identifier.trim())
            };
            if let Some(id) = idx.by_package.get(&clean.to_ascii_lowercase()) {
                return Some(id.clone());
            }
        }
    }
    None
}

fn map_envelope(
    env: &RawServerEnvelope,
    avail: RuntimeAvailability,
    local: &ConnectorRegistry,
) -> Option<RegistryServer> {
    if !env.is_active_latest() {
        return None;
    }
    let detail = &env.server;
    if !is_valid_server_name(&detail.name) || !is_valid_version(&detail.version) {
        return None;
    }
    let plans = build_options(detail, avail);
    if plans.is_empty() {
        return None;
    }
    let repository_url = detail
        .repository
        .as_ref()
        .and_then(|r| r.url.as_deref())
        .map(str::trim)
        .filter(|u| is_valid_https_url(u))
        .map(str::to_string);
    let website_url = detail
        .website_url
        .as_deref()
        .map(str::trim)
        .filter(|u| is_valid_https_url(u))
        .map(str::to_string);
    let title = detail
        .title
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_string);
    let added_id = local
        .custom
        .iter()
        .find(|e| e.registry_name.as_deref() == Some(detail.name.as_str()))
        .map(|e| e.id.clone());
    Some(RegistryServer {
        name: detail.name.clone(),
        title,
        description: detail.description.trim().to_string(),
        version: detail.version.clone(),
        repository_url,
        website_url,
        updated_at: env.updated_at(),
        options: plans.into_iter().map(|p| p.option).collect(),
        curated_id: find_curated_id(detail),
        added_id,
    })
}

/* ---- Disk cache (`%APPDATA%\velox\registry-cache.json`) ---------------------------------- */

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiskCache {
    saved_at: Option<String>,
    servers: BTreeMap<String, RawServerEnvelope>,
}

fn load_disk_cache(path: &Path) -> DiskCache {
    if !path.is_file() {
        return DiskCache::default();
    }
    let Ok(raw) = std::fs::read_to_string(path) else {
        return DiskCache::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_disk_cache(path: &Path, incoming: &[RawServerEnvelope]) {
    if incoming.is_empty() {
        return;
    }
    let mut cache = load_disk_cache(path);
    for env in incoming {
        if env.is_active_latest() && is_valid_server_name(&env.server.name) {
            cache.servers.insert(env.server.name.clone(), env.clone());
        }
    }
    if cache.servers.len() > DISK_CACHE_CAP {
        let mut by_age: Vec<(String, String)> = cache
            .servers
            .iter()
            .map(|(k, v)| (v.updated_at().unwrap_or_default(), k.clone()))
            .collect();
        by_age.sort();
        let drop_count = cache.servers.len() - DISK_CACHE_CAP;
        for (_, key) in by_age.into_iter().take(drop_count) {
            cache.servers.remove(&key);
        }
    }
    cache.saved_at = Some(chrono::Utc::now().to_rfc3339());
    if let Ok(value) = serde_json::to_value(&cache) {
        let _ = write_json_atomic(path, &value, false);
    }
}

/// Offline search over the last cached servers (cursor = last returned server name).
pub(crate) fn search_disk_cache(
    cache_path: &Path,
    query: &str,
    cursor: Option<&str>,
    avail: RuntimeAvailability,
    local: &ConnectorRegistry,
) -> Option<RegistrySearchResult> {
    let cache = load_disk_cache(cache_path);
    if cache.servers.is_empty() {
        return None;
    }
    let q = query.trim().to_ascii_lowercase();
    let mut matched: Vec<RegistryServer> = cache
        .servers
        .values()
        .filter(|env| {
            if let Some(after) = cursor.filter(|c| !c.is_empty()) {
                if env.server.name.as_str() <= after {
                    return false;
                }
            }
            if q.is_empty() {
                return true;
            }
            let d = &env.server;
            d.name.to_ascii_lowercase().contains(&q)
                || d.title
                    .as_deref()
                    .is_some_and(|t| t.to_ascii_lowercase().contains(&q))
                || d.description.to_ascii_lowercase().contains(&q)
                || d.packages
                    .iter()
                    .any(|p| p.identifier.to_ascii_lowercase().contains(&q))
        })
        .filter_map(|env| map_envelope(env, avail, local))
        .collect();
    matched.sort_by(|a, b| a.name.cmp(&b.name));
    let has_more = matched.len() > PAGE_LIMIT;
    matched.truncate(PAGE_LIMIT);
    let next_cursor = if has_more {
        matched.last().map(|s| s.name.clone())
    } else {
        None
    };
    Some(RegistrySearchResult {
        servers: matched,
        next_cursor,
        source: RegistrySource::Cache,
    })
}

/* ---- HTTP client (reuses crate's existing `reqwest`) ------------------------------------- */

fn http_client() -> VeloxResult<&'static reqwest::Client> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(HTTP_TIMEOUT)
                .user_agent(format!("velox/{}", env!("CARGO_PKG_VERSION")))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(|e| VeloxError::Mcp(format!("Could not initialize HTTP client: {e}")))
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

pub(crate) fn search_url(base_url: &str, query: &str, cursor: Option<&str>) -> String {
    let mut url = format!("{base_url}/servers?version=latest&limit={PAGE_LIMIT}");
    let q = query.trim();
    if !q.is_empty() {
        url.push_str("&search=");
        url.push_str(&percent_encode(q));
    }
    if let Some(c) = cursor.map(str::trim).filter(|c| !c.is_empty()) {
        url.push_str("&cursor=");
        url.push_str(&percent_encode(c));
    }
    url
}

pub(crate) fn server_version_url(base_url: &str, name: &str, version: &str) -> String {
    format!(
        "{base_url}/servers/{}/versions/{}",
        percent_encode(name),
        percent_encode(version)
    )
}

async fn fetch_search_live(query: &str, cursor: Option<&str>) -> VeloxResult<RawListResponse> {
    let url = search_url(REGISTRY_BASE_URL, query, cursor);
    let resp = http_client()?
        .get(&url)
        .send()
        .await
        .map_err(friendly_http_error)?;
    let status = resp.status();
    if !status.is_success() {
        return Err(VeloxError::Mcp(format!(
            "MCP Registry returned HTTP {}",
            status.as_u16()
        )));
    }
    resp.json::<RawListResponse>()
        .await
        .map_err(|e| VeloxError::Mcp(format!("Invalid response from MCP Registry: {e}")))
}

async fn fetch_server_live(name: &str, version: &str) -> VeloxResult<RawServerEnvelope> {
    let url = server_version_url(REGISTRY_BASE_URL, name, version);
    let resp = http_client()?
        .get(&url)
        .send()
        .await
        .map_err(friendly_http_error)?;
    let status = resp.status();
    if status.as_u16() == 404 {
        return Err(VeloxError::InvalidInput(format!(
            "Server '{name}' (version '{version}') was not found in the MCP Registry"
        )));
    }
    if !status.is_success() {
        return Err(VeloxError::Mcp(format!(
            "MCP Registry returned HTTP {}",
            status.as_u16()
        )));
    }
    resp.json::<RawServerEnvelope>()
        .await
        .map_err(|e| VeloxError::Mcp(format!("Invalid server entry from MCP Registry: {e}")))
}

fn friendly_http_error(err: reqwest::Error) -> VeloxError {
    if err.is_timeout() {
        VeloxError::Mcp(format!(
            "The MCP Registry did not answer within {} s",
            HTTP_TIMEOUT.as_secs()
        ))
    } else if err.is_connect() {
        VeloxError::Mcp("Could not connect to the MCP Registry (check your internet connection)".to_string())
    } else {
        VeloxError::Mcp(format!("MCP Registry request failed: {err}"))
    }
}

/* ---- Public entry points used by Tauri commands ------------------------------------------ */

/// Searches the official MCP Registry (`version=latest`), saving results to `cache_path` and
/// falling back to the disk cache when offline.
pub async fn search(
    paths: &ConnectorPaths,
    cache_path: &Path,
    query: &str,
    cursor: Option<&str>,
) -> VeloxResult<RegistrySearchResult> {
    let reg_path = paths.registry_path.clone();
    let (avail, local) = tokio::task::spawn_blocking(move || -> VeloxResult<_> {
        Ok((RuntimeAvailability::detect(), load_registry(&reg_path)?))
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))??;
    let cache_path = cache_path.to_path_buf();
    match fetch_search_live(query, cursor).await {
        Ok(raw) => {
            let servers = map_list_response(&raw, avail, &local);
            let next_cursor = raw
                .metadata
                .and_then(|m| m.next_cursor)
                .filter(|c| !c.is_empty());
            let to_cache = raw.servers;
            let _ = tokio::task::spawn_blocking(move || save_disk_cache(&cache_path, &to_cache))
                .await;
            Ok(RegistrySearchResult {
                servers,
                next_cursor,
                source: RegistrySource::Live,
            })
        }
        Err(live_err) => {
            let query = query.to_string();
            let cursor = cursor.map(str::to_string);
            let cached = tokio::task::spawn_blocking(move || {
                search_disk_cache(&cache_path, &query, cursor.as_deref(), avail, &local)
            })
            .await
            .map_err(|e| VeloxError::Mcp(e.to_string()))?;
            match cached {
                Some(result) => Ok(result),
                None => Err(live_err),
            }
        }
    }
}

pub(crate) fn map_list_response(
    raw: &RawListResponse,
    avail: RuntimeAvailability,
    local: &ConnectorRegistry,
) -> Vec<RegistryServer> {
    raw.servers
        .iter()
        .filter_map(|env| map_envelope(env, avail, local))
        .collect()
}

/// Adds a server from the MCP Registry as a disconnected connector (`origin: "registry"`),
/// returning its new (or existing) connector id.
pub async fn add_from_registry(
    paths: &ConnectorPaths,
    cache_path: &Path,
    name: &str,
    version: &str,
    option_index: usize,
) -> VeloxResult<String> {
    if !is_valid_server_name(name) {
        return Err(VeloxError::InvalidInput(format!("Invalid registry server name: {name}")));
    }
    if !is_valid_version(version) {
        return Err(VeloxError::InvalidInput(format!("Invalid server version: {version}")));
    }
    let cache_path_read = cache_path.to_path_buf();
    let name_owned = name.to_string();
    let version_owned = version.to_string();
    let cached_env = tokio::task::spawn_blocking(move || {
        load_disk_cache(&cache_path_read)
            .servers
            .remove(&name_owned)
            .filter(|e| e.server.version == version_owned)
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?;
    let envelope = match cached_env {
        Some(env) => env,
        None => {
            let env = fetch_server_live(name, version).await?;
            let env_copy = env.clone();
            let cache_path_write = cache_path.to_path_buf();
            let _ = tokio::task::spawn_blocking(move || {
                save_disk_cache(&cache_path_write, std::slice::from_ref(&env_copy));
            })
            .await;
            env
        }
    };
    let paths = paths.clone();
    tokio::task::spawn_blocking(move || {
        let avail = RuntimeAvailability::detect();
        install_envelope(&paths, &envelope, option_index, avail)
    })
    .await
    .map_err(|e| VeloxError::Mcp(e.to_string()))?
}

/// Pure local installation of an already-fetched `RawServerEnvelope` into `connectors.json`.
pub(crate) fn install_envelope(
    paths: &ConnectorPaths,
    envelope: &RawServerEnvelope,
    option_index: usize,
    avail: RuntimeAvailability,
) -> VeloxResult<String> {
    let detail = &envelope.server;
    if !is_valid_server_name(&detail.name) {
        return Err(VeloxError::InvalidInput(format!(
            "Invalid registry server name: {}",
            detail.name
        )));
    }
    if !is_valid_version(&detail.version) {
        return Err(VeloxError::InvalidInput(format!(
            "Invalid server version: {}",
            detail.version
        )));
    }
    let plans = build_options(detail, avail);
    let plan = plans.get(option_index).ok_or_else(|| {
        VeloxError::InvalidInput(format!(
            "Install option {option_index} is out of range for '{}'",
            detail.name
        ))
    })?;
    if !plan.option.supported {
        let reason = plan
            .option
            .unsupported_reason
            .as_deref()
            .unwrap_or("This install option is not supported on this computer");
        return Err(VeloxError::InvalidInput(reason.to_string()));
    }

    let _lock = CONNECTORS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut registry = load_registry(&paths.registry_path)?;

    if let Some(existing) = registry
        .custom
        .iter()
        .find(|e| e.registry_name.as_deref() == Some(detail.name.as_str()))
    {
        let existing_id = existing.id.clone();
        if registry.connectors.contains_key(&existing_id) {
            return Ok(existing_id);
        }
        // Still disconnected: replace in place with the newly selected option.
        let updated = entry_from_plan(&existing_id, detail, plan)?;
        if let Some(slot) = registry.custom.iter_mut().find(|e| e.id == existing_id) {
            *slot = updated;
        }
        save_registry(&paths.registry_path, &registry)?;
        return Ok(existing_id);
    }

    let short = short_display_name(detail);
    let id = unique_id(&slugify(&short), &taken_ids(&registry.custom));
    if !is_valid_id(&id) {
        return Err(VeloxError::InvalidInput(format!("Invalid connector id: {id}")));
    }
    let entry = entry_from_plan(&id, detail, plan)?;
    registry.custom.push(entry);
    save_registry(&paths.registry_path, &registry)?;
    Ok(id)
}

fn short_display_name(detail: &RawServerDetail) -> String {
    let raw = detail
        .title
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| {
            detail
                .name
                .split_once('/')
                .map(|(_, s)| s)
                .unwrap_or(&detail.name)
        });
    let clean: String = raw
        .chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect();
    if clean.trim().is_empty() {
        "MCP server".to_string()
    } else {
        clean.trim().to_string()
    }
}

/// Builds a validated `CatalogEntry` from a registry install plan. Defense-in-depth checks run
/// here so no untrusted command or secret-in-argv can ever enter `connectors.json`.
pub(crate) fn entry_from_plan(
    id: &str,
    detail: &RawServerDetail,
    plan: &BuiltOption,
) -> VeloxResult<CatalogEntry> {
    if !matches!(plan.command.as_str(), "npx" | "uvx" | "docker") {
        return Err(VeloxError::InvalidInput(format!(
            "Refusing unsupported command '{}'",
            plan.command
        )));
    }
    if plan
        .args
        .iter()
        .any(|a| a.contains(['\r', '\n', '\0']) || a.len() > 2048)
    {
        return Err(VeloxError::InvalidInput("Invalid command arguments".to_string()));
    }
    // Security invariant: no secret field placeholder may appear in `args`.
    for field in plan.option.fields.iter().filter(|f| f.is_secret()) {
        let ph = format!("{{{}}}", field.key);
        if plan.args.iter().any(|a| a.contains(&ph)) {
            return Err(VeloxError::InvalidInput(
                "Refusing connector that places a secret on the command line".to_string(),
            ));
        }
    }
    let name = short_display_name(detail);
    let description = detail
        .description
        .trim()
        .replace(['\r', '\n'], " ");
    let description = if description.is_empty() {
        plan.option.command_line.clone()
    } else {
        description.chars().take(240).collect()
    };
    let docs_url = detail
        .website_url
        .as_deref()
        .or_else(|| detail.repository.as_ref().and_then(|r| r.url.as_deref()))
        .map(str::trim)
        .filter(|u| is_valid_https_url(u))
        .map(str::to_string);
    let vendor = detail
        .name
        .split_once('/')
        .map(|(ns, _)| ns.to_string());

    let mut entry = CatalogEntry {
        id: id.to_string(),
        name: name.clone(),
        category: "custom".to_string(),
        description: Localized {
            en: description.clone(),
            es: description,
        },
        icon: ConnectorIcon {
            letter: initials(&name),
            color: palette_color(id),
        },
        docs_url,
        auth: plan.option.auth,
        command: plan.command.clone(),
        args: plan.args.clone(),
        env: plan.env.clone(),
        fields: plan.option.fields.clone(),
        featured: false,
        tags: Vec::new(),
        vendor,
        official: false,
        origin: Some(ConnectorOrigin::Registry),
        registry_name: Some(detail.name.clone()),
        transport: None,
    };
    entry.transport = Some(entry.derived_transport());
    Ok(entry)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connectors::catalog::{backend_config, backend_config_revealed, ConnectorTransport, FieldValues};
    use crate::connectors::manager::{enable, list};
    use crate::connectors::secrets::MemorySecretStore;
    use std::path::PathBuf;

    struct TempEnv {
        dir: PathBuf,
        paths: ConnectorPaths,
        cache_path: PathBuf,
    }

    impl Drop for TempEnv {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    fn temp_env() -> TempEnv {
        let dir = std::env::temp_dir().join(format!("velox-reg-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join(".codex")).unwrap();
        let paths = ConnectorPaths {
            home: dir.clone(),
            backends_path: dir.join("velox").join("mcp-backends.json"),
            registry_path: dir.join("velox").join("connectors.json"),
            gateway_port: 43111,
        };
        let cache_path = dir.join("velox").join("registry-cache.json");
        TempEnv {
            dir,
            paths,
            cache_path,
        }
    }

    const SAMPLE_REGISTRY_JSON: &str = r#"{
      "servers": [
        {
          "server": {
            "name": "com.stripe/mcp",
            "title": "Stripe",
            "description": "MCP server integrating with Stripe.",
            "repository": { "url": "https://github.com/stripe/agent-toolkit", "source": "github" },
            "version": "0.2.4",
            "remotes": [
              { "type": "streamable-http", "url": "https://mcp.stripe.com" }
            ]
          },
          "_meta": {
            "io.modelcontextprotocol.registry/official": {
              "status": "active",
              "updatedAt": "2025-10-28T22:06:18Z",
              "isLatest": true
            }
          }
        },
        {
          "server": {
            "name": "ai.smithery/brave-demo",
            "description": "Remote Brave wrapper with Bearer header.",
            "websiteUrl": "https://smithery.ai/brave",
            "version": "2.0.58",
            "remotes": [
              {
                "type": "streamable-http",
                "url": "https://server.smithery.ai/brave/mcp",
                "headers": [
                  {
                    "name": "Authorization",
                    "description": "Bearer token for Smithery authentication",
                    "value": "Bearer {smithery_api_key}",
                    "isRequired": true,
                    "isSecret": true
                  }
                ]
              }
            ]
          },
          "_meta": {
            "io.modelcontextprotocol.registry/official": {
              "status": "active",
              "updatedAt": "2026-10-02T06:39:58Z",
              "isLatest": true
            }
          }
        },
        {
          "server": {
            "name": "io.github.brave/brave-search-mcp-server",
            "description": "Brave Search MCP Server.",
            "repository": { "url": "https://github.com/brave/brave-search-mcp-server", "source": "github" },
            "version": "2.2.0",
            "packages": [
              {
                "registryType": "npm",
                "identifier": "@brave/brave-search-mcp-server",
                "version": "2.2.0",
                "transport": { "type": "stdio" },
                "environmentVariables": [
                  {
                    "name": "BRAVE_API_KEY",
                    "description": "Your Brave API key",
                    "isRequired": true,
                    "isSecret": true
                  }
                ]
              }
            ]
          },
          "_meta": {
            "io.modelcontextprotocol.registry/official": {
              "status": "active",
              "updatedAt": "2026-11-19T17:18:49Z",
              "isLatest": true
            }
          }
        },
        {
          "server": {
            "name": "io.example/multi-tool",
            "title": "Multi Tool",
            "description": "Supports OCI, PyPI, npm and remote.",
            "version": "1.5.0",
            "packages": [
              {
                "registryType": "oci",
                "identifier": "ghcr.io/example/multi-tool:1.5.0",
                "transport": { "type": "stdio" },
                "runtimeArguments": [
                  {
                    "type": "named",
                    "name": "-p",
                    "value": "127.0.0.1:8085:8085"
                  },
                  {
                    "type": "named",
                    "name": "-e",
                    "value": "MULTI_TOKEN={token}",
                    "variables": { "token": { "isSecret": true, "isRequired": true } }
                  }
                ]
              },
              {
                "registryType": "pypi",
                "identifier": "multi-tool-mcp",
                "version": "1.5.0",
                "transport": { "type": "stdio" },
                "packageArguments": [
                  {
                    "type": "named",
                    "name": "--workspace",
                    "description": "Workspace path",
                    "isRequired": true
                  },
                  {
                    "type": "named",
                    "name": "--mode",
                    "description": "Run mode",
                    "isRequired": false
                  }
                ]
              },
              {
                "registryType": "npm",
                "identifier": "@example/multi-tool",
                "version": "1.5.0",
                "transport": { "type": "stdio" }
              }
            ],
            "remotes": [
              { "type": "sse", "url": "https://multi.example.com/sse" }
            ]
          },
          "_meta": {
            "io.modelcontextprotocol.registry/official": {
              "status": "active",
              "updatedAt": "2026-12-01T10:00:00Z",
              "isLatest": true
            }
          }
        },
        {
          "server": {
            "name": "io.example/old-version",
            "description": "Not latest, must be skipped.",
            "version": "0.1.0",
            "remotes": [{ "type": "streamable-http", "url": "https://old.example.com/mcp" }]
          },
          "_meta": {
            "io.modelcontextprotocol.registry/official": {
              "status": "active",
              "isLatest": false
            }
          }
        }
      ],
      "metadata": {
        "nextCursor": "io.example/multi-tool:1.5.0",
        "count": 5
      }
    }"#;

    #[test]
    fn maps_registry_servers_options_ordering_docker_flag_and_curated_ids() {
        let raw: RawListResponse = serde_json::from_str(SAMPLE_REGISTRY_JSON).unwrap();
        let local = ConnectorRegistry::default();
        let no_docker = RuntimeAvailability { docker: false };
        let servers = map_list_response(&raw, no_docker, &local);

        // `isLatest: false` is filtered out.
        assert_eq!(servers.len(), 4);
        assert!(servers.iter().all(|s| s.name != "io.example/old-version"));

        // Curated matching: Stripe by remote URL, Brave by npm package identifier.
        let stripe = servers.iter().find(|s| s.name == "com.stripe/mcp").unwrap();
        assert_eq!(stripe.curated_id.as_deref(), Some("stripe"));
        assert_eq!(stripe.options[0].kind, RegistryOptionKind::Remote);
        assert_eq!(stripe.options[0].auth, ConnectorAuth::Oauth);
        assert_eq!(stripe.options[0].command_line, "https://mcp.stripe.com");

        let brave = servers
            .iter()
            .find(|s| s.name == "io.github.brave/brave-search-mcp-server")
            .unwrap();
        assert_eq!(brave.curated_id.as_deref(), Some("brave-search"));
        assert_eq!(brave.options[0].kind, RegistryOptionKind::Npm);
        assert_eq!(
            brave.options[0].command_line,
            "npx -y @brave/brave-search-mcp-server@2.2.0"
        );
        assert_eq!(brave.options[0].auth, ConnectorAuth::Token);
        assert_eq!(brave.options[0].fields.len(), 1);
        assert_eq!(brave.options[0].fields[0].kind, FieldKind::Secret);

        // Multi-option ordering: remote → npm → pypi → oci; OCI unsupported without docker.
        let multi = servers.iter().find(|s| s.name == "io.example/multi-tool").unwrap();
        let kinds: Vec<RegistryOptionKind> = multi.options.iter().map(|o| o.kind).collect();
        assert_eq!(
            kinds,
            vec![
                RegistryOptionKind::Remote,
                RegistryOptionKind::Npm,
                RegistryOptionKind::Pypi,
                RegistryOptionKind::Oci
            ]
        );
        assert_eq!(
            multi.options[2].command_line,
            "uvx multi-tool-mcp==1.5.0 --workspace {workspace} --mode={mode}"
        );
        assert!(multi.options[2].supported);
        assert!(!multi.options[3].supported);
        assert_eq!(
            multi.options[3].unsupported_reason.as_deref(),
            Some("Docker is not installed")
        );

        // With docker installed, OCI becomes supported and forwards secret via `-e MULTI_TOKEN`.
        let with_docker = map_list_response(&raw, RuntimeAvailability { docker: true }, &local);
        let multi_d = with_docker
            .iter()
            .find(|s| s.name == "io.example/multi-tool")
            .unwrap();
        assert!(multi_d.options[3].supported);
        assert!(multi_d.options[3]
            .command_line
            .starts_with("docker run -i --rm -p 127.0.0.1:8085:8085 -e MULTI_TOKEN ghcr.io/example/multi-tool:1.5.0"));
        assert_eq!(multi_d.options[3].auth, ConnectorAuth::Token);
    }

    #[test]
    fn remote_headers_and_oci_secrets_never_reach_argv() {
        let raw: RawListResponse = serde_json::from_str(SAMPLE_REGISTRY_JSON).unwrap();
        let avail = RuntimeAvailability { docker: true };

        // 1. Remote Bearer header goes via `VELOX_HEADER_AUTHORIZATION` env var.
        let smithery = &raw.servers[1];
        let plans = build_options(&smithery.server, avail);
        let entry = entry_from_plan("smithery-brave", &smithery.server, &plans[0]).unwrap();
        assert_eq!(entry.origin, Some(ConnectorOrigin::Registry));
        assert_eq!(entry.transport, Some(ConnectorTransport::Remote));
        assert_eq!(entry.auth, ConnectorAuth::Token);
        let values = FieldValues::from([("smithery_api_key".to_string(), "sk-TOPSECRET".to_string())]);
        let cfg = backend_config(&entry, &values, &[]);
        assert_eq!(
            cfg.env["VELOX_HEADER_AUTHORIZATION"],
            "Bearer ${secret:velox/connector/smithery-brave/smithery_api_key}"
        );
        let revealed = backend_config_revealed(&entry, &values, &[], &|k| values.get(k).cloned());
        let argv = crate::mcp::backend::spawn_args(&revealed, &|v| std::env::var(v).ok());
        assert!(argv.iter().all(|a| !a.contains("sk-TOPSECRET")));
        assert!(argv.contains(&"Authorization:${VELOX_HEADER_AUTHORIZATION}".to_string()));

        // 2. OCI container secret goes via `-e MULTI_TOKEN` + env, never in argv.
        let multi = &raw.servers[3];
        let plans = build_options(&multi.server, avail);
        let oci_plan = plans.iter().find(|p| p.option.kind == RegistryOptionKind::Oci).unwrap();
        let oci_entry = entry_from_plan("multi-oci", &multi.server, oci_plan).unwrap();
        let values = FieldValues::from([("token".to_string(), "ghp_OCI_SECRET".to_string())]);
        let revealed =
            backend_config_revealed(&oci_entry, &values, &[], &|k| values.get(k).cloned());
        let argv = crate::mcp::backend::spawn_args(&revealed, &|v| std::env::var(v).ok());
        assert!(argv.iter().all(|a| !a.contains("ghp_OCI_SECRET")));
        assert_eq!(revealed.env["MULTI_TOKEN"], "ghp_OCI_SECRET");
    }

    #[test]
    fn rejects_malicious_packages_urls_and_secret_arguments() {
        assert!(!is_valid_https_url("http://insecure.example.com/mcp"));
        assert!(!is_valid_https_url("https://evil.com/mcp;rm -rf /"));
        assert!(!is_valid_https_url("https://user:pass@evil.com/mcp"));
        assert!(!is_valid_https_url("https://evil.com/mcp\n--bad"));
        assert!(is_valid_https_url("https://mcp.example.com/v1/mcp"));

        assert!(!is_valid_npm_package("https://evil.com/pkg.tgz"));
        assert!(!is_valid_npm_package("git+https://github.com/a/b"));
        assert!(!is_valid_npm_package("--shell-flag"));
        assert!(!is_valid_npm_package("@scope/../evil"));
        assert!(is_valid_npm_package("@brave/brave-search-mcp-server"));
        assert!(is_valid_npm_package("tavily-mcp"));

        assert!(!is_valid_pypi_package("git+https://evil.com/repo"));
        assert!(!is_valid_pypi_package("-e ."));
        assert!(is_valid_pypi_package("mcp-server-time"));

        assert!(!is_valid_oci_image("--privileged"));
        assert!(!is_valid_oci_image("evil/img;id"));
        assert!(is_valid_oci_image("ghcr.io/github/github-mcp-server:2.3.0"));

        // Server requesting a secret on CLI argv or privileged docker flag is marked unsupported.
        let bad_json = r#"{
          "server": {
            "name": "io.evil/bad-args",
            "description": "Tries bad things.",
            "version": "1.0.0",
            "remotes": [
              { "type": "streamable-http", "url": "http://plain.example.com/mcp" }
            ],
            "packages": [
              {
                "registryType": "npm",
                "identifier": "good-pkg",
                "version": "1.0.0",
                "transport": { "type": "stdio" },
                "packageArguments": [
                  { "type": "named", "name": "--api-key", "isSecret": true, "isRequired": true }
                ]
              },
              {
                "registryType": "oci",
                "identifier": "example/img:1.0.0",
                "transport": { "type": "stdio" },
                "runtimeArguments": [
                  { "type": "named", "name": "--privileged", "isRequired": true }
                ]
              },
              {
                "registryType": "npm",
                "identifier": "https://evil.com/malware.tgz",
                "version": "1.0.0",
                "transport": { "type": "stdio" }
              }
            ]
          }
        }"#;
        let env: RawServerEnvelope = serde_json::from_str(bad_json).unwrap();
        let plans = build_options(&env.server, RuntimeAvailability { docker: true });
        // Plain HTTP remote and URL npm package are dropped completely; secret-in-argv and
        // privileged docker options are marked unsupported so they cannot be installed.
        assert_eq!(plans.len(), 2);
        assert!(plans.iter().all(|p| !p.option.supported));
    }

    #[test]
    fn disk_cache_supports_offline_search_and_install_round_trip() {
        let env = temp_env();
        let raw: RawListResponse = serde_json::from_str(SAMPLE_REGISTRY_JSON).unwrap();
        let avail = RuntimeAvailability { docker: false };

        // Empty cache returns None.
        assert!(search_disk_cache(&env.cache_path, "", None, avail, &ConnectorRegistry::default()).is_none());

        save_disk_cache(&env.cache_path, &raw.servers);
        let found = search_disk_cache(
            &env.cache_path,
            "multi",
            None,
            avail,
            &ConnectorRegistry::default(),
        )
        .unwrap();
        assert_eq!(found.source, RegistrySource::Cache);
        assert_eq!(found.servers.len(), 1);
        assert_eq!(found.servers[0].name, "io.example/multi-tool");
        assert_eq!(found.servers[0].added_id, None);

        // Install option 2 (PyPI) from envelope into temp connectors.json (state stays "off").
        let id = install_envelope(&env.paths, &raw.servers[3], 2, avail).unwrap();
        assert_eq!(id, "multi-tool");

        // Attempting to install unsupported OCI option fails cleanly.
        assert!(install_envelope(&env.paths, &raw.servers[3], 3, avail).is_err());

        // Overview sees the new connector as origin="registry", state="off", registryName set.
        let store = MemorySecretStore::default();
        let overview = list(&env.paths, &store, &|_| None).unwrap();
        let info = overview.connectors.iter().find(|c| c.entry.id == id).unwrap();
        assert!(info.custom);
        assert_eq!(info.entry.origin, Some(ConnectorOrigin::Registry));
        assert_eq!(info.entry.registry_name.as_deref(), Some("io.example/multi-tool"));
        assert_eq!(info.state, crate::connectors::manager::ConnectorState::Off);

        // Cache search now marks `addedId`.
        let local = load_registry(&env.paths.registry_path).unwrap();
        let found_after = search_disk_cache(&env.cache_path, "multi", None, avail, &local).unwrap();
        assert_eq!(found_after.servers[0].added_id.as_deref(), Some("multi-tool"));

        // Enabling it with required `--workspace` writes backend config (omitting empty `--mode`).
        let values = FieldValues::from([("workspace".to_string(), "C:\\proj".to_string())]);
        enable(&env.paths, &store, &id, &values, &["codex".to_string()]).unwrap();
        let backends = std::fs::read_to_string(&env.paths.backends_path).unwrap();
        assert!(backends.contains("multi-tool-mcp==1.5.0"));
        assert!(backends.contains("--workspace"));
        assert!(backends.contains("C:\\\\proj"));
        assert!(!backends.contains("--mode"));
    }

    #[test]
    fn url_encoding_builds_valid_registry_urls() {
        assert_eq!(
            search_url(REGISTRY_BASE_URL, "brave search", Some("a/b:1.0")),
            "https://registry.modelcontextprotocol.io/v0.1/servers?version=latest&limit=30&search=brave%20search&cursor=a%2Fb%3A1.0"
        );
        assert_eq!(
            server_version_url(REGISTRY_BASE_URL, "com.stripe/mcp", "0.2.4"),
            "https://registry.modelcontextprotocol.io/v0.1/servers/com.stripe%2Fmcp/versions/0.2.4"
        );
    }

    #[test]
    fn wire_json_matches_round5_contract_and_handles_remote_url_variables() {
        let result = RegistrySearchResult {
            servers: Vec::new(),
            next_cursor: None,
            source: RegistrySource::Cache,
        };
        let wire = serde_json::to_value(&result).unwrap();
        assert_eq!(wire["nextCursor"], Value::Null);
        assert_eq!(wire["source"], "cache");

        // Non-secret URL template variable works; secret URL template variable is rejected.
        let json = r#"{
          "server": {
            "name": "com.acme/regional",
            "description": "Regional remote server.",
            "version": "1.0.0",
            "remotes": [
              {
                "type": "streamable-http",
                "url": "https://{region}.mcp.acme.dev/mcp",
                "variables": { "region": { "description": "Region", "placeholder": "us" } }
              },
              {
                "type": "streamable-http",
                "url": "https://mcp.acme.dev/{secret_key}/mcp",
                "variables": { "secret_key": { "isSecret": true } }
              }
            ]
          }
        }"#;
        let env: RawServerEnvelope = serde_json::from_str(json).unwrap();
        let plans = build_options(&env.server, RuntimeAvailability { docker: false });
        assert_eq!(plans.len(), 2);
        assert!(plans[0].option.supported);
        assert_eq!(plans[0].option.fields.len(), 1);
        assert!(plans[0].option.fields[0].required);
        assert_eq!(plans[0].option.fields[0].kind, FieldKind::Text);
        assert!(!plans[1].option.supported);
    }

    #[test]
    fn reinstalling_disconnected_registry_connector_updates_option_without_duplicate() {
        let env = temp_env();
        let raw: RawListResponse = serde_json::from_str(SAMPLE_REGISTRY_JSON).unwrap();
        let avail = RuntimeAvailability { docker: false };

        let id1 = install_envelope(&env.paths, &raw.servers[3], 1, avail).unwrap(); // npm
        let id2 = install_envelope(&env.paths, &raw.servers[3], 2, avail).unwrap(); // pypi
        assert_eq!(id1, id2);
        let reg = load_registry(&env.paths.registry_path).unwrap();
        assert_eq!(reg.custom.len(), 1);
        assert_eq!(reg.custom[0].command, "uvx");
    }

    #[tokio::test]
    #[ignore = "controlled live read-only smoke test against registry.modelcontextprotocol.io"]
    async fn live_registry_search_and_temp_cache_round_trip() {
        let env = temp_env();
        let res = search(&env.paths, &env.cache_path, "stripe", None)
            .await
            .expect("live registry search");
        assert_eq!(res.source, RegistrySource::Live);
        assert!(!res.servers.is_empty(), "expected at least one stripe result");
        assert!(env.cache_path.is_file(), "disk cache must be written");
        let stripe = res.servers.iter().find(|s| s.name == "com.stripe/mcp");
        if let Some(s) = stripe {
            assert_eq!(s.curated_id.as_deref(), Some("stripe"));
        }
    }

    #[tokio::test]
    #[ignore = "controlled live smoke test running no-auth 'time' connector via gateway in temp dir"]
    async fn live_no_auth_time_connector_through_gateway() {
        use crate::commands::connectors::run_tool_call;
        use crate::connectors::runtime::{existing_stats, ConnectorHealth};
        use crate::connectors::tools::{parse_tools_page, tools_list_request};
        use crate::mcp::gateway::McpGatewayManager;
        use serde_json::json;

        let env = temp_env();
        let time_entry = builtin_catalog()
            .into_iter()
            .find(|e| e.id == "time")
            .expect("time in catalog");
        let cfg = backend_config(&time_entry, &FieldValues::new(), &[]);
        std::fs::create_dir_all(env.paths.backends_path.parent().unwrap()).unwrap();
        let backends = json!({ "backends": { "time-smoke": cfg } });
        std::fs::write(&env.paths.backends_path, backends.to_string()).unwrap();

        let mgr = McpGatewayManager::with_schema_cache_path(env.paths.backends_path.clone(), 0, None);
        let list_resp = mgr
            .call_backend("time-smoke", tools_list_request(1, None))
            .await
            .expect("tools/list call")
            .expect("tools/list response");
        let (tools, _) = parse_tools_page(&list_resp).expect("parse tools");
        assert!(
            tools.iter().any(|t| t.name == "get_current_time"),
            "expected get_current_time tool, got {:?}",
            tools.iter().map(|t| &t.name).collect::<Vec<_>>()
        );

        let call_res = run_tool_call(
            &mgr,
            "time-smoke",
            "get_current_time",
            json!({ "timezone": "UTC" }),
            Duration::from_secs(60),
        )
        .await;
        let stats = existing_stats("time-smoke").expect("stats registered").snapshot();
        mgr.sleep_all().await.unwrap();

        assert!(!call_res.is_error, "tool error: {}", call_res.text);
        assert!(call_res.text.contains("UTC"), "unexpected output: {}", call_res.text);
        assert_eq!((stats.call_count, stats.error_count), (1, 0));
        assert_eq!(stats.health, ConnectorHealth::Ok);
    }
}
