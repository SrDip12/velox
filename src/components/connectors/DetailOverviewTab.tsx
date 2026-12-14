import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  Clock,
  Copy,
  Cpu,
  ExternalLink,
  Gauge,
  Globe,
  HardDrive,
  RotateCcw,
  Terminal,
  Zap,
} from "lucide-react";
import { getLocale, t, useT } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import {
  downloadsPackage,
  durationSince,
  formatLatency,
  localized,
  type RelativeDuration,
} from "../../lib/connectors";
import type { ConnectorHealth, ConnectorInfo, ConnectorTarget } from "../../lib/connectorsTypes";
import { formatMemory } from "../../lib/sharedMcp";
import { Badge, type BadgeTone } from "../ui";
import { SetupBadge } from "./hubBits";
import { secondaryButton } from "./styles";
import { targetLabel, type ConnectorFormState } from "./useConnectorForm";

const HEALTH_STYLE: Record<ConnectorHealth, { tone: BadgeTone; key: "ok" | "degraded" | "down" | "unknown" }> = {
  ok: { tone: "success", key: "ok" },
  degraded: { tone: "warning", key: "degraded" },
  down: { tone: "danger", key: "down" },
  unknown: { tone: "neutral", key: "unknown" },
};

function formatRelDuration(d: RelativeDuration | null): string {
  if (!d) return "—";
  if (d.unit === "s") return t("connectorsHub.metrics.seconds", { n: d.value });
  if (d.unit === "m") return t("connectorsHub.metrics.minutes", { n: d.value });
  if (d.unit === "h") return t("connectorsHub.metrics.hours", { n: d.value });
  return t("connectorsHub.metrics.days", { n: d.value });
}

function MetricCard({
  icon,
  label,
  value,
  sub,
  tone = "default",
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  sub?: string;
  tone?: "default" | "danger";
}) {
  return (
    <div className="rounded-[var(--velox-radius-md)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] px-3.5 py-2.5 flex flex-col gap-1 min-w-0">
      <span className="flex items-center gap-1.5 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
        <span className="[&>svg]:w-3.5 [&>svg]:h-3.5 shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <div
        className={`text-[length:var(--velox-text-lg)] font-semibold tabular-nums truncate ${
          tone === "danger" ? "text-[var(--velox-danger-text)]" : "text-[var(--velox-ink)]"
        }`}
      >
        {value}
      </div>
      {sub && <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] truncate">{sub}</span>}
    </div>
  );
}

/** Shared target checkboxes used in both Overview and Settings tabs. */
export function TargetsFieldset({
  targets,
  chosen,
  onToggle,
}: {
  targets: readonly ConnectorTarget[];
  chosen: readonly string[];
  onToggle: (id: string) => void;
}) {
  useT();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]">
        {t("connectors.dialog.targets")}
      </legend>
      {targets.length === 0 && (
        <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">{t("connectors.noAgents")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {targets.map((target) => {
          const on = chosen.includes(target.id);
          return (
            <label
              key={target.id}
              title={target.paths.join("\n")}
              className={`h-8 px-2.5 rounded-[var(--velox-radius-md)] border text-[length:var(--velox-text-sm)] inline-flex items-center gap-2 cursor-pointer transition-colors ${
                on
                  ? "border-[var(--velox-accent)] bg-[var(--velox-tint)] text-[var(--velox-ink)]"
                  : "border-[var(--velox-border)] text-[var(--velox-ink-muted)] hover:bg-[var(--velox-hover)]"
              }`}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => onToggle(target.id)}
                className="accent-[var(--velox-accent)]"
              />
              {targetLabel(target)}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Overview tab: description, auth/docs metadata, live runtime metrics, agents and exact command. */
export function DetailOverviewTab({
  connector,
  targets,
  form,
  onOpenSettings,
}: {
  connector: ConnectorInfo;
  targets: readonly ConnectorTarget[];
  form: ConnectorFormState;
  onOpenSettings: () => void;
}) {
  useT();
  const locale = getLocale();
  const [copiedCmd, setCopiedCmd] = useState(false);

  const now = Date.now();
  const rt = connector.runtime;
  const health: ConnectorHealth = rt.health ?? (connector.state === "error" ? "down" : rt.running ? "ok" : "unknown");
  const healthInfo = HEALTH_STYLE[health];
  const uptime = durationSince(rt.startedAt, now);
  const lastUsed = durationSince(rt.lastUsedAt, now);
  const latency = formatLatency(rt.lastLatencyMs);
  const transportLabel =
    connector.transport === "remote"
      ? t("connectorsHub.detail.transportRemote")
      : t("connectorsHub.detail.transportStdio");

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(form.command);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1600);
    } catch {
      // Clipboard unavailable in some preview environments.
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-[920px]">
      {connector.state === "error" && connector.error && (
        <div className="flex items-start gap-2.5 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] px-3.5 py-2.5 text-[var(--velox-danger-text)]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="break-words">{connector.error}</p>
          </div>
          {connector.fields.length > 0 && (
            <button type="button" onClick={onOpenSettings} className={`${secondaryButton} h-7 px-2.5 shrink-0`}>
              {t("connectorsHub.detail.tabSettings")}
            </button>
          )}
        </div>
      )}

      {connector.auth === "oauth" && (
        <p className="flex gap-2.5 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border border-[var(--velox-info-border)] bg-[var(--velox-info-bg)] px-3.5 py-2.5 text-[var(--velox-ink-secondary)]">
          <Globe className="w-4 h-4 shrink-0 mt-0.5 text-[var(--velox-info-text)]" />
          <span>{t("connectors.dialog.oauthNote", { name: connector.name })}</span>
        </p>
      )}

      {/* Description & quick metadata */}
      <section className="flex flex-col gap-3">
        <p className="text-[length:var(--velox-text-md)] leading-relaxed text-[var(--velox-ink-secondary)]">
          {localized(connector.description, locale)}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SetupBadge connector={connector} />
          <Badge outline icon={<Terminal />}>
            {transportLabel}
          </Badge>
          {connector.origin === "registry" && (
            <Badge outline tone="info">
              {t("connectorsHub.nav.registry")}
            </Badge>
          )}
          {connector.custom && connector.origin !== "registry" && (
            <Badge outline>{t("connectors.category.custom")}</Badge>
          )}
          {connector.docsUrl && (
            <button
              type="button"
              onClick={() => void veloxApi.openConnectorLink(connector.id, "docs")}
              title={connector.docsUrl}
              className="ml-auto h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {t("connectors.dialog.docs")}
              <ExternalLink className="w-3 h-3 opacity-70" />
            </button>
          )}
        </div>
      </section>

      {/* Runtime metrics */}
      <section className="flex flex-col gap-2.5">
        <h4 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-[0.06em] text-[var(--velox-ink-faint)]">
          {t("connectorsHub.metrics.heading")}
        </h4>
        {form.connected ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <MetricCard
                icon={<Activity />}
                label={t("connectorsHub.metrics.health")}
                value={
                  <Badge
                    tone={healthInfo.tone}
                    size="sm"
                    icon={<span className="block w-1.5 h-1.5 rounded-full bg-current" />}
                  >
                    {t(`connectorsHub.metrics.health.${healthInfo.key}`)}
                  </Badge>
                }
              />
              <MetricCard
                icon={<Zap />}
                label={t("connectorsHub.metrics.calls")}
                value={rt.callCount ?? 0}
              />
              <MetricCard
                icon={<AlertTriangle />}
                label={t("connectorsHub.metrics.errors")}
                value={rt.errorCount ?? 0}
                tone={(rt.errorCount ?? 0) > 0 ? "danger" : "default"}
              />
              <MetricCard
                icon={<Gauge />}
                label={t("connectorsHub.metrics.latency")}
                value={latency ?? "—"}
              />
              <MetricCard
                icon={<Cpu />}
                label={t("connectorsHub.metrics.memory")}
                value={rt.running ? formatMemory(rt.memoryMb) : t("connectorsHub.status.asleep")}
              />
              <MetricCard
                icon={<Clock />}
                label={rt.running ? t("connectorsHub.metrics.uptime") : t("connectorsHub.metrics.lastUsed")}
                value={rt.running ? formatRelDuration(uptime) : formatRelDuration(lastUsed)}
                sub={
                  rt.running && lastUsed
                    ? t("connectorsHub.metrics.usedAgo", { time: formatRelDuration(lastUsed) })
                    : undefined
                }
              />
            </div>
            {rt.lastError && rt.lastError !== connector.error && (
              <p className="flex items-start gap-2 text-[length:var(--velox-text-xs)] rounded-[var(--velox-radius-md)] border border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)] px-3 py-2 text-[var(--velox-warning-text)]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="font-mono break-all">
                  {t("connectorsHub.metrics.lastError", { error: rt.lastError })}
                </span>
              </p>
            )}
          </>
        ) : (
          <div className="rounded-[var(--velox-radius-md)] border border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)] px-4 py-3 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)] flex items-center gap-2.5">
            <HardDrive className="w-4 h-4 shrink-0 text-[var(--velox-ink-faint)]" />
            <span>{t("connectorsHub.metrics.notConnected")}</span>
          </div>
        )}
      </section>

      {/* Agents & accounts */}
      <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-3">
        <TargetsFieldset targets={targets} chosen={form.chosen} onToggle={form.toggleTarget} />
        <p className="flex items-start gap-2 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)]">
          <RotateCcw className="w-3.5 h-3.5 shrink-0 mt-px" />
          <span>{t("connectors.dialog.restartNote")}</span>
        </p>
      </section>

      {/* Command & Gateway URL */}
      <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]">
            {t("connectors.dialog.command")}
          </span>
          <button
            type="button"
            onClick={() => void copyCommand()}
            className="h-6 px-2 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer"
          >
            {copiedCmd ? <Check className="w-3 h-3 text-[var(--velox-success-text)]" /> : <Copy className="w-3 h-3" />}
            {copiedCmd ? t("connectorsHub.copied") : t("connectorsHub.copy")}
          </button>
        </div>
        <code className="block px-3 py-2 rounded-[var(--velox-radius-md)] bg-[var(--velox-canvas)] border border-[var(--velox-border-subtle)] text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink)] break-all select-text">
          {form.command}
        </code>
        {downloadsPackage(connector) && (
          <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
            {t("connectors.dialog.commandDownloads")}
          </p>
        )}
        <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
          {t("connectors.dialog.gatewayUrl")}: <span className="font-mono select-text">{connector.url}</span>
        </p>
      </section>
    </div>
  );
}
