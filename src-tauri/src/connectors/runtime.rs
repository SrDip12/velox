//! Live runtime of connector backends (lane Q, round 5): call counters, health and a redacted
//! log ring for every gateway backend.
//!
//! The gateway's hot path (one agent tool call) only touches atomics here: counting a call never
//! takes a lock. The log ring and `last_error` have their own small mutexes, written by stderr
//! lines, lifecycle events and failed calls, never held across an `.await`.
//!
//! Secrets: every log line and error is passed through [`redact`] with the secret values the
//! running process received (from the Credential Manager), so they never leave Rust.

use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::sync::Notify;

/// Lines kept per backend.
pub const LOG_CAPACITY: usize = 500;
/// Longer stderr lines are cut (a server dumping a minified bundle must not eat the ring).
const MAX_LINE_CHARS: usize = 2_000;
/// Health looks at the last N tool calls.
const HEALTH_WINDOW: u32 = 20;
const MAX_ERROR_CHARS: usize = 500;
pub const REDACTED: &str = "••••";
const NO_LATENCY: u64 = u64::MAX;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConnectorHealth {
    Unknown,
    Ok,
    Degraded,
    Down,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LogStream {
    Stderr,
    Event,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorLogLine {
    /// ISO time.
    pub at: String,
    pub stream: LogStream,
    pub text: String,
}

/// What the overview and the `connector-runtime` event show.
#[derive(Debug, Clone, PartialEq)]
pub struct StatsSnapshot {
    pub started_at: Option<String>,
    pub call_count: u64,
    pub error_count: u64,
    pub last_error: Option<String>,
    pub last_latency_ms: Option<u64>,
    pub health: ConnectorHealth,
    /// Bumped on every change; the event emitter sends only when it moved.
    pub version: u64,
}

/// Counters and logs of one gateway backend (by backend name, so they survive reloads).
#[derive(Default)]
pub struct BackendStats {
    /// Unix ms of the current process start; 0 = not running.
    started_at_ms: AtomicI64,
    calls: AtomicU64,
    errors: AtomicU64,
    last_latency_ms: AtomicU64,
    /// Low 32 bits: outcome of the last calls (bit 0 = newest, 1 = failed). High 32: how many
    /// bits are valid (up to `HEALTH_WINDOW`).
    recent: AtomicU64,
    /// The last start attempt failed (spawn or `initialize`).
    down: AtomicBool,
    version: AtomicU64,
    last_error: Mutex<Option<String>>,
    logs: Mutex<VecDeque<ConnectorLogLine>>,
    /// Secret values the running process got; everything logged is redacted with them.
    secrets: Mutex<Vec<String>>,
}

impl BackendStats {
    pub fn new() -> Self {
        Self {
            last_latency_ms: AtomicU64::new(NO_LATENCY),
            ..Default::default()
        }
    }

    fn changed(&self) {
        self.version.fetch_add(1, Ordering::Release);
        changes().notify_one();
    }

    /// Records one tool call through the gateway. Lock-free unless it failed.
    pub fn record_call(&self, latency_ms: u64, error: Option<&str>) {
        self.calls.fetch_add(1, Ordering::Relaxed);
        self.last_latency_ms.store(latency_ms, Ordering::Relaxed);
        let failed = u64::from(error.is_some());
        // Lock-free shift of the outcome window (CAS loop; MSRV has no `try_update`).
        let mut current = self.recent.load(Ordering::Acquire);
        loop {
            let bits = (((current & 0xFFFF_FFFF) << 1) | failed) & ((1 << HEALTH_WINDOW) - 1);
            let len = ((current >> 32) as u32 + 1).min(HEALTH_WINDOW);
            let next = (u64::from(len) << 32) | bits;
            match self.recent.compare_exchange_weak(
                current,
                next,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => break,
                Err(actual) => current = actual,
            }
        }
        if let Some(error) = error {
            self.errors.fetch_add(1, Ordering::Relaxed);
            self.set_error(error);
        }
        self.changed();
    }

    fn set_error(&self, error: &str) {
        let clean = truncate_chars(&self.redact(error), MAX_ERROR_CHARS);
        *self.last_error.lock().unwrap_or_else(|e| e.into_inner()) = Some(clean);
    }

    /// A new process is up. `secrets` are the values it received, for redaction.
    pub fn process_started(&self, pid: Option<u32>, secrets: Vec<String>) {
        {
            let mut guard = self.secrets.lock().unwrap_or_else(|e| e.into_inner());
            *guard = secrets;
        }
        self.started_at_ms
            .store(chrono::Utc::now().timestamp_millis(), Ordering::Release);
        self.down.store(false, Ordering::Release);
        let text = match pid {
            Some(pid) => format!("Started (pid {pid})"),
            None => "Started".to_string(),
        };
        self.push(LogStream::Event, &text);
        self.changed();
    }

    /// Spawning or the `initialize` handshake failed: the connector cannot start.
    pub fn start_failed(&self, error: &str) {
        self.started_at_ms.store(0, Ordering::Release);
        self.down.store(true, Ordering::Release);
        self.set_error(error);
        self.push(LogStream::Event, &format!("Could not start: {error}"));
        self.changed();
    }

    /// The process stopped (`reason` is shown in the log).
    pub fn process_stopped(&self, reason: &str) {
        self.started_at_ms.store(0, Ordering::Release);
        self.push(LogStream::Event, reason);
        self.changed();
    }

    /// A lifecycle line that changes nothing else (e.g. "Restart requested").
    pub fn event(&self, text: &str) {
        self.push(LogStream::Event, text);
        self.changed();
    }

    pub fn stderr_line(&self, text: &str) {
        self.push(LogStream::Stderr, text);
    }

    pub fn redact(&self, text: &str) -> String {
        redact(text, &self.secrets.lock().unwrap_or_else(|e| e.into_inner()))
    }

    fn push(&self, stream: LogStream, text: &str) {
        let line = ConnectorLogLine {
            at: chrono::Utc::now().to_rfc3339(),
            stream,
            text: truncate_chars(&self.redact(text.trim_end()), MAX_LINE_CHARS),
        };
        let mut logs = self.logs.lock().unwrap_or_else(|e| e.into_inner());
        if logs.len() == LOG_CAPACITY {
            logs.pop_front();
        }
        logs.push_back(line);
    }

    pub fn logs(&self) -> Vec<ConnectorLogLine> {
        self.logs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .cloned()
            .collect()
    }

    pub fn version(&self) -> u64 {
        self.version.load(Ordering::Acquire)
    }

    pub fn health(&self) -> ConnectorHealth {
        if self.down.load(Ordering::Acquire) {
            return ConnectorHealth::Down;
        }
        let recent = self.recent.load(Ordering::Acquire);
        let len = (recent >> 32) as u32;
        let failures = (recent & 0xFFFF_FFFF).count_ones();
        if len > 0 && failures > 0 {
            ConnectorHealth::Degraded
        } else if len > 0 || self.started_at_ms.load(Ordering::Acquire) > 0 {
            ConnectorHealth::Ok
        } else {
            ConnectorHealth::Unknown
        }
    }

    pub fn snapshot(&self) -> StatsSnapshot {
        let started = self.started_at_ms.load(Ordering::Acquire);
        let latency = self.last_latency_ms.load(Ordering::Relaxed);
        StatsSnapshot {
            started_at: (started > 0)
                .then(|| chrono::DateTime::from_timestamp_millis(started))
                .flatten()
                .map(|t| t.to_rfc3339()),
            call_count: self.calls.load(Ordering::Relaxed),
            error_count: self.errors.load(Ordering::Relaxed),
            last_error: self
                .last_error
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone(),
            last_latency_ms: (latency != NO_LATENCY).then_some(latency),
            health: self.health(),
            version: self.version(),
        }
    }
}

/// Replaces every known secret value in `text` with `••••` (longest first, so a secret that
/// contains another is fully hidden).
pub fn redact(text: &str, secrets: &[String]) -> String {
    let mut sorted: Vec<&String> = secrets.iter().filter(|s| !s.is_empty()).collect();
    if sorted.is_empty() {
        return text.to_string();
    }
    sorted.sort_by_key(|s| std::cmp::Reverse(s.len()));
    let mut out = text.to_string();
    for secret in sorted {
        if out.contains(secret.as_str()) {
            out = out.replace(secret.as_str(), REDACTED);
        }
    }
    out
}

pub(crate) fn truncate_chars(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_string(),
    }
}

/// Reads a backend's stderr into its log until the pipe closes. Draining it also keeps a chatty
/// server from blocking on a full pipe.
pub async fn pump_stderr(stats: Arc<BackendStats>, reader: Box<dyn AsyncRead + Send + Unpin>) {
    let mut lines = BufReader::new(reader);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match lines.read_until(b'\n', &mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let text = String::from_utf8_lossy(&buf);
        let text = text.trim_end_matches(['\r', '\n']);
        if !text.trim().is_empty() {
            stats.stderr_line(text);
        }
    }
}

/* ---- Registry by backend name ---------------------------------------------------------- */

fn registry() -> &'static Mutex<HashMap<String, Arc<BackendStats>>> {
    static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<BackendStats>>>> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The stats of gateway backend `name`, created on first use. Called when the gateway builds a
/// backend (not per request), so counters survive `backends.json` reloads.
pub fn stats_for(name: &str) -> Arc<BackendStats> {
    let mut map = registry().lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        map.entry(name.to_string())
            .or_insert_with(|| Arc::new(BackendStats::new())),
    )
}

/// The stats of `name` if the gateway ever built that backend.
pub fn existing_stats(name: &str) -> Option<Arc<BackendStats>> {
    registry()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(name)
        .cloned()
}

/// Woken on every runtime change; the `connector-runtime` emitter waits on it (no polling).
pub fn changes() -> &'static Notify {
    static CHANGES: OnceLock<Notify> = OnceLock::new();
    CHANGES.get_or_init(Notify::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redact_hides_every_secret_value_longest_first() {
        let secrets = vec!["abc".to_string(), "abcdef-token".to_string(), String::new()];
        assert_eq!(
            redact("auth abcdef-token and abc!", &secrets),
            "auth •••• and ••••!"
        );
        assert_eq!(redact("nothing here", &secrets), "nothing here");
        assert_eq!(redact("x", &[]), "x");
    }

    #[test]
    fn logs_are_redacted_capped_and_truncated() {
        let stats = BackendStats::new();
        stats.process_started(Some(42), vec!["ghp_SUPERSECRET".to_string()]);
        stats.stderr_line("Authorization: Bearer ghp_SUPERSECRET failed");
        stats.record_call(10, Some("401 for token ghp_SUPERSECRET"));
        let logs = stats.logs();
        assert_eq!(logs[0].stream, LogStream::Event);
        assert_eq!(logs[0].text, "Started (pid 42)");
        assert_eq!(logs[1].text, "Authorization: Bearer •••• failed");
        assert!(logs.iter().all(|l| !l.text.contains("SUPERSECRET")));
        let snap = stats.snapshot();
        assert_eq!(snap.last_error.as_deref(), Some("401 for token ••••"));

        for i in 0..(LOG_CAPACITY + 50) {
            stats.stderr_line(&format!("line {i}"));
        }
        let logs = stats.logs();
        assert_eq!(logs.len(), LOG_CAPACITY);
        assert_eq!(logs.last().unwrap().text, format!("line {}", LOG_CAPACITY + 49));

        stats.stderr_line(&"x".repeat(MAX_LINE_CHARS + 100));
        assert_eq!(stats.logs().last().unwrap().text.chars().count(), MAX_LINE_CHARS + 1);
    }

    #[test]
    fn health_follows_starts_and_recent_calls() {
        let stats = BackendStats::new();
        assert_eq!(stats.health(), ConnectorHealth::Unknown);
        assert_eq!(stats.snapshot().last_latency_ms, None);

        stats.start_failed("spawn npx: not found");
        assert_eq!(stats.health(), ConnectorHealth::Down);
        stats.process_started(None, Vec::new());
        assert_eq!(stats.health(), ConnectorHealth::Ok);

        stats.record_call(120, None);
        stats.record_call(80, Some("boom"));
        let snap = stats.snapshot();
        assert_eq!((snap.call_count, snap.error_count), (2, 1));
        assert_eq!(snap.last_latency_ms, Some(80));
        assert_eq!(snap.health, ConnectorHealth::Degraded);
        assert!(snap.started_at.is_some());

        // The failure leaves the window after HEALTH_WINDOW good calls.
        for _ in 0..HEALTH_WINDOW {
            stats.record_call(5, None);
        }
        assert_eq!(stats.health(), ConnectorHealth::Ok);
        stats.process_stopped("Stopped");
        assert_eq!(stats.snapshot().started_at, None);
    }

    #[test]
    fn every_change_bumps_the_version() {
        let stats = BackendStats::new();
        let v0 = stats.version();
        stats.record_call(1, None);
        let v1 = stats.version();
        assert!(v1 > v0);
        stats.stderr_line("stderr alone is not a runtime change");
        assert_eq!(stats.version(), v1);
        stats.event("Restart requested");
        assert!(stats.version() > v1);
    }

    #[test]
    fn registry_returns_the_same_stats_for_a_name() {
        let name = format!("q-test-{}", uuid::Uuid::new_v4());
        assert!(existing_stats(&name).is_none());
        let a = stats_for(&name);
        a.record_call(3, None);
        assert_eq!(existing_stats(&name).unwrap().snapshot().call_count, 1);
        assert!(Arc::ptr_eq(&a, &stats_for(&name)));
    }

    #[tokio::test]
    async fn stderr_pump_reads_lines_until_eof() {
        let stats = Arc::new(BackendStats::new());
        let (mut tx, rx) = tokio::io::duplex(1024);
        let pump = tokio::spawn(pump_stderr(Arc::clone(&stats), Box::new(rx)));
        use tokio::io::AsyncWriteExt;
        tx.write_all(b"first\r\n\nsecond").await.unwrap();
        drop(tx);
        pump.await.unwrap();
        let texts: Vec<String> = stats.logs().into_iter().map(|l| l.text).collect();
        assert_eq!(texts, vec!["first", "second"]);
    }
}
