import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, Pause, Play, RefreshCw, ScrollText, Search, X } from "lucide-react";
import { t, useT } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import { errorText } from "../../lib/sharedMcp";
import {
  filterLogLines,
  formatLogsForCopy,
  formatLogTime,
  type LogStreamFilter,
} from "../../lib/connectors";
import type { ConnectorInfo, ConnectorLogLine } from "../../lib/connectorsTypes";
import { Badge, IconButton } from "../ui";
import { HubEmpty } from "./hubBits";
import { secondaryButton } from "./styles";

const REFRESH_MS = 2500;

/**
 * Logs tab: shows recent server stderr + lifecycle events with text/stream filtering, copy,
 * and auto-refresh strictly scoped to while this tab is mounted and the document is visible.
 */
export function DetailLogsTab({ connector }: { connector: ConnectorInfo }) {
  useT();
  const [lines, setLines] = useState<ConnectorLogLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [stream, setStream] = useState<LogStreamFilter>("all");
  const [live, setLive] = useState(true);
  const [copied, setCopied] = useState(false);

  const fetchLogs = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      setLines(await veloxApi.connectorLogs(connector.id));
    } catch (err) {
      setError(errorText(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [connector.id]);

  // Initial load.
  useEffect(() => {
    void fetchLogs(false);
  }, [fetchLogs]);

  // Auto-refresh ONLY while this tab is mounted, live is enabled, and the window is visible.
  useEffect(() => {
    if (!live) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer !== null || document.visibilityState !== "visible") return;
      timer = setInterval(() => void fetchLogs(true), REFRESH_MS);
    };
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void fetchLogs(true);
        start();
      } else {
        stop();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [live, fetchLogs]);

  const filtered = useMemo(
    () => (lines ? filterLogLines(lines, query, stream) : []),
    [lines, query, stream],
  );

  const copyLogs = async () => {
    try {
      await navigator.clipboard.writeText(formatLogsForCopy(filtered));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  if (error && !lines) {
    return (
      <HubEmpty icon={AlertTriangle} title={t("connectorsHub.logs.loadError", { error })}>
        <button type="button" onClick={() => void fetchLogs(false)} className={secondaryButton}>
          {t("connectorsHub.retry")}
        </button>
      </HubEmpty>
    );
  }

  return (
    <div className="flex flex-col gap-3 max-w-[1040px]">
      {/* Toolbar */}
      <div className="flex items-center gap-2 flex-wrap">
        <label className="flex-1 min-w-[200px] max-w-[340px] flex items-center gap-2 h-8 px-2.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] focus-within:border-[var(--velox-accent)]">
          <Search className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-faint)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("connectorsHub.logs.filterPlaceholder")}
            aria-label={t("connectorsHub.logs.filterPlaceholder")}
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent outline-none focus-visible:outline-none text-[length:var(--velox-text-sm)] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)]"
          />
          {query && (
            <IconButton label={t("connectorsHub.search.clear")} size="sm" onClick={() => setQuery("")}>
              <X className="w-3 h-3" />
            </IconButton>
          )}
        </label>

        <div className="inline-flex rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] p-0.5">
          {(["all", "stderr", "event"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => setStream(kind)}
              className={`h-6 px-2.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] transition-colors cursor-pointer ${
                stream === kind
                  ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              {kind === "all"
                ? t("connectorsHub.logs.streamAll")
                : kind === "stderr"
                  ? "stderr"
                  : t("connectorsHub.logs.streamEvent")}
            </button>
          ))}
        </div>

        <div className="flex-1" />

        <button
          type="button"
          onClick={() => setLive((v) => !v)}
          aria-pressed={live}
          className={`h-8 px-2.5 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] border text-[length:var(--velox-text-xs)] transition-colors cursor-pointer ${
            live
              ? "border-[var(--velox-success-border)] bg-[var(--velox-success-bg)] text-[var(--velox-success-text)]"
              : "border-[var(--velox-border)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)]"
          }`}
        >
          {live ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          {live ? t("connectorsHub.logs.liveOn") : t("connectorsHub.logs.liveOff")}
        </button>

        <IconButton label={t("connectorsHub.logs.refresh")} size="md" disabled={loading} onClick={() => void fetchLogs(false)}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
        </IconButton>

        <button
          type="button"
          onClick={() => void copyLogs()}
          disabled={filtered.length === 0}
          className={secondaryButton}
        >
          {copied ? <Check className="w-3.5 h-3.5 text-[var(--velox-success-text)]" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? t("connectorsHub.copied") : t("connectorsHub.copy")}
        </button>
      </div>

      {/* Log viewport */}
      <div className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-canvas)] overflow-hidden">
        {!lines ? (
          <div className="p-4 flex flex-col gap-2" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div
                key={i}
                className="h-4 rounded bg-[var(--velox-tint)] animate-pulse motion-reduce:animate-none"
                style={{ width: `${55 + ((i * 17) % 40)}%` }}
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <HubEmpty
            icon={ScrollText}
            title={lines.length === 0 ? t("connectorsHub.logs.emptyTitle") : t("connectorsHub.logs.noMatch")}
            hint={lines.length === 0 ? t("connectorsHub.logs.emptyHint") : undefined}
          />
        ) : (
          <div className="max-h-[460px] overflow-y-auto divide-y divide-[var(--velox-border-subtle)] font-mono text-[length:var(--velox-text-xs)]">
            {filtered.map((line, i) => (
              <div
                key={`${line.at}-${i}`}
                className="flex items-start gap-2.5 px-3 py-1.5 hover:bg-[var(--velox-hover)] select-text"
              >
                <span className="shrink-0 tabular-nums text-[var(--velox-ink-faint)] pt-px">
                  {formatLogTime(line.at)}
                </span>
                <Badge
                  tone={line.stream === "event" ? "info" : "neutral"}
                  size="xs"
                  mono
                  className="mt-px"
                >
                  {line.stream}
                </Badge>
                <span className="min-w-0 flex-1 break-all text-[var(--velox-ink-secondary)] leading-relaxed">
                  {line.text}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {lines && lines.length > 0 && (
        <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
          {t("connectorsHub.logs.count", { shown: filtered.length, total: lines.length })}
        </p>
      )}
    </div>
  );
}
