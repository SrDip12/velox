// == Lane V3 == Safe auto-updater commands (with graceful local/unsigned fallback)
// and `open_config_dir` (opens Velox's real config folder without shell injection).
use crate::domain::config::velox_config_dir;
use crate::domain::error::{VeloxError, VeloxResult};
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

pub const DEFAULT_UPDATER_ENDPOINT: &str =
    "https://github.com/zredo19/velox/releases/latest/download/latest.json";
pub const EVT_UPDATER_PROGRESS: &str = "updater-progress";

/// Minimum delta in bytes between consecutive progress IPC events (64 KiB).
const PROGRESS_EMIT_STEP_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterStatus {
    pub configured: bool,
    pub current_version: String,
    pub endpoint: String,
    pub config_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    /// "unconfigured" | "upToDate" | "available"
    pub status: String,
    pub current_version: String,
    pub version: Option<String>,
    pub date: Option<String>,
    pub body: Option<String>,
    pub endpoint: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterProgressEvent {
    /// "downloading" | "finished"
    pub phase: String,
    pub downloaded: u64,
    pub total: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdateResult {
    pub version: String,
    pub installed: bool,
}

/// Checks whether a minisign public key string looks populated and usable (not blank or placeholder).
pub fn has_valid_pubkey(pubkey: Option<&str>) -> bool {
    let Some(raw) = pubkey else {
        return false;
    };
    let trimmed = raw.trim();
    if trimmed.len() < 32 {
        return false;
    }
    let upper = trimmed.to_ascii_uppercase();
    if upper.contains("REPLACE") || upper.contains("YOUR_") || upper.contains("TODO") {
        return false;
    }
    !trimmed.chars().any(char::is_whitespace)
}

/// Extracts `(pubkey, endpoint)` from the `plugins.updater` JSON block in `tauri.conf.json`.
pub fn extract_updater_config(plugin_cfg: Option<&serde_json::Value>) -> (Option<String>, String) {
    let compile_time_key = option_env!("VELOX_UPDATER_PUBKEY")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let cfg_key = plugin_cfg
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let pubkey = cfg_key.or(compile_time_key);

    let endpoint = plugin_cfg
        .and_then(|v| v.get("endpoints"))
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_UPDATER_ENDPOINT)
        .to_string();

    (pubkey, endpoint)
}

/// Decides whether to emit a progress event so IPC stays smooth without flooding the UI.
pub fn should_emit_progress(downloaded: u64, last_emitted: u64, total: Option<u64>) -> bool {
    if last_emitted == 0 && downloaded > 0 {
        return true;
    }
    if let Some(t) = total {
        if downloaded >= t {
            return true;
        }
    }
    downloaded.saturating_sub(last_emitted) >= PROGRESS_EMIT_STEP_BYTES
}

/// Returns true if the bundled Tauri config (or compile-time env) carries a usable signing pubkey.
pub fn is_updater_configured(app: &AppHandle) -> bool {
    let plugin_cfg = app.config().plugins.0.get("updater");
    let (pubkey, _) = extract_updater_config(plugin_cfg);
    has_valid_pubkey(pubkey.as_deref())
}

fn resolved_updater_settings(app: &AppHandle) -> (Option<String>, String) {
    let plugin_cfg = app.config().plugins.0.get("updater");
    extract_updater_config(plugin_cfg)
}

#[tauri::command]
pub fn get_updater_status(app: AppHandle) -> UpdaterStatus {
    let (pubkey, endpoint) = resolved_updater_settings(&app);
    UpdaterStatus {
        configured: has_valid_pubkey(pubkey.as_deref()),
        current_version: app.package_info().version.to_string(),
        endpoint,
        config_dir: velox_config_dir().to_string_lossy().into_owned(),
    }
}

#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> VeloxResult<UpdateCheckResult> {
    let current_version = app.package_info().version.to_string();
    let (pubkey, endpoint) = resolved_updater_settings(&app);

    if !has_valid_pubkey(pubkey.as_deref()) {
        return Ok(UpdateCheckResult {
            status: "unconfigured".to_string(),
            current_version,
            version: None,
            date: None,
            body: None,
            endpoint,
        });
    }

    let pubkey = pubkey.expect("validated above");
    let updater = app
        .updater_builder()
        .pubkey(pubkey)
        .build()
        .map_err(|e| VeloxError::Config(format!("Updater initialization failed: {e}")))?;

    let update = updater
        .check()
        .await
        .map_err(|e| VeloxError::Config(format!("Update check failed: {e}")))?;

    match update {
        Some(u) => Ok(UpdateCheckResult {
            status: "available".to_string(),
            current_version,
            version: Some(u.version),
            date: u.date.map(|d| d.to_string()),
            body: u.body,
            endpoint,
        }),
        None => Ok(UpdateCheckResult {
            status: "upToDate".to_string(),
            current_version,
            version: None,
            date: None,
            body: None,
            endpoint,
        }),
    }
}

#[tauri::command]
pub async fn download_and_install_update(app: AppHandle) -> VeloxResult<InstallUpdateResult> {
    let (pubkey, _) = resolved_updater_settings(&app);
    if !has_valid_pubkey(pubkey.as_deref()) {
        return Err(VeloxError::Config(
            "Automatic updates are not configured in this local build".to_string(),
        ));
    }

    let pubkey = pubkey.expect("validated above");
    let updater = app
        .updater_builder()
        .pubkey(pubkey)
        .build()
        .map_err(|e| VeloxError::Config(format!("Updater initialization failed: {e}")))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|e| VeloxError::Config(format!("Update check failed: {e}")))?
    else {
        return Ok(InstallUpdateResult {
            version: app.package_info().version.to_string(),
            installed: false,
        });
    };

    let target_version = update.version.clone();
    let downloaded_acc = AtomicU64::new(0);
    let last_emitted = AtomicU64::new(0);
    let progress_app = app.clone();
    let finish_app = app.clone();

    update
        .download_and_install(
            move |chunk_len, content_len| {
                let prev = downloaded_acc.fetch_add(chunk_len as u64, Ordering::Relaxed);
                let total_now = prev.saturating_add(chunk_len as u64);
                let last = last_emitted.load(Ordering::Relaxed);
                if should_emit_progress(total_now, last, content_len) {
                    last_emitted.store(total_now, Ordering::Relaxed);
                    let _ = progress_app.emit(
                        EVT_UPDATER_PROGRESS,
                        UpdaterProgressEvent {
                            phase: "downloading".to_string(),
                            downloaded: total_now,
                            total: content_len,
                        },
                    );
                }
            },
            move || {
                let _ = finish_app.emit(
                    EVT_UPDATER_PROGRESS,
                    UpdaterProgressEvent {
                        phase: "finished".to_string(),
                        downloaded: 0,
                        total: None,
                    },
                );
            },
        )
        .await
        .map_err(|e| VeloxError::Config(format!("Update download failed: {e}")))?;

    Ok(InstallUpdateResult {
        version: target_version,
        installed: true,
    })
}

#[tauri::command]
pub fn restart_for_update(app: AppHandle) {
    app.restart();
}

/// Opens Velox's real configuration folder in the OS file manager without invoking a shell.
#[tauri::command]
pub fn open_config_dir() -> VeloxResult<String> {
    let dir = velox_config_dir();
    std::fs::create_dir_all(&dir)?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(VeloxError::Io)?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(VeloxError::Io)?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(VeloxError::Io)?;
    }

    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn pubkey_validation_rejects_empty_and_placeholders() {
        assert!(!has_valid_pubkey(None));
        assert!(!has_valid_pubkey(Some("")));
        assert!(!has_valid_pubkey(Some("   ")));
        assert!(!has_valid_pubkey(Some("REPLACE_WITH_MINISIGN_PUBKEY_BASE64_STRING")));
        assert!(!has_valid_pubkey(Some("short")));
        assert!(!has_valid_pubkey(Some(
            "dW50cnVzdGVkIGNvbW1lbnQ= with spaces in the middle"
        )));
    }

    #[test]
    fn pubkey_validation_accepts_base64_key() {
        let sample = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDEyMzQ1Njc4OTA=";
        assert!(has_valid_pubkey(Some(sample)));
    }

    #[test]
    fn extract_config_falls_back_to_default_endpoint() {
        let (key, ep) = extract_updater_config(None);
        assert!(key.is_none());
        assert_eq!(ep, DEFAULT_UPDATER_ENDPOINT);

        let cfg = json!({
            "endpoints": ["https://example.com/latest.json"],
            "pubkey": "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDEyMzQ1Njc4OTA="
        });
        let (key2, ep2) = extract_updater_config(Some(&cfg));
        assert!(has_valid_pubkey(key2.as_deref()));
        assert_eq!(ep2, "https://example.com/latest.json");
    }

    #[test]
    fn progress_throttle_emits_start_step_and_finish() {
        assert!(should_emit_progress(1024, 0, Some(200_000)));
        assert!(!should_emit_progress(10_000, 1024, Some(200_000)));
        assert!(should_emit_progress(1024 + PROGRESS_EMIT_STEP_BYTES, 1024, Some(200_000)));
        assert!(should_emit_progress(200_000, 199_000, Some(200_000)));
    }
}
