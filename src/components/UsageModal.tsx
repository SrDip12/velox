import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Eye,
  EyeOff,
  FlaskConical,
  Gauge,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { openDailyStats } from "../lib/dailyStatsRecorder";
import { getErrorMessage } from "../lib/errors";
import { DEFAULT_USAGE_CONFIG, veloxApi } from "../lib/tauri";
import {
  accountName,
  formatAgo,
  formatPercent,
  formatReset,
  LEVEL_COLORS,
  sortAccounts,
  usageLevel,
} from "../lib/usage";
import type {
  AgentKind,
  CustomUsageSource,
  UsageAccount,
  UsageCommandTest,
  UsageConfig,
  UsageDisplay,
  UsageSnapshot,
  UsageWindow,
} from "../types/ipc";
import { AgentIcon } from "./icons/AgentIcons";
import { NumberedAgentIcon } from "./UsageMeters";
import { Badge, IconButton, ModalShell } from "./ui";
import { useT, type MessageKey } from "../i18n";

export interface UsageModalProps {
  open: boolean;
  onClose: () => void;
  config: UsageConfig | null;
  snapshot: UsageSnapshot | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSave: (next: UsageConfig) => Promise<void>;
}

const DISPLAY_OPTIONS: { value: UsageDisplay; label: MessageKey }[] = [
  { value: "max", label: "usage.display.max" },
  { value: "short", label: "usage.display.short" },
  { value: "long", label: "usage.display.long" },
];

const REFRESH_OPTIONS = [1, 2, 5, 10, 15, 30];

const ICON_OPTIONS: { value: AgentKind; label: string }[] = [
  { value: "claude", label: "Claude" },
  { value: "agy", label: "Antigravity" },
  { value: "codex", label: "Codex" },
  { value: "opencode", label: "OpenCode" },
  { value: "shell", label: "" }, // translated at render time (usage.icon.shell)
];

const inputClass =
  "h-7 px-2 rounded-[var(--velox-radius-sm)] bg-[var(--velox-canvas)] border border-[var(--velox-border-strong)] text-[length:var(--velox-text-sm)] text-[var(--velox-ink)] focus:border-[var(--velox-accent)]";

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
        checked
          ? "bg-[var(--velox-accent)] border-[var(--velox-accent)]"
          : "bg-[var(--velox-elevated)] border-[var(--velox-border-strong)]"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-[18px]" : "translate-x-[2px]"
        }`}
      />
    </button>
  );
}

function WindowBar({ w, cfg }: { w: UsageWindow; cfg: UsageConfig }) {
  const t = useT();
  const color = LEVEL_COLORS[usageLevel(w.usedPercent, cfg)];
  const reset = formatReset(w.resetsAt);
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-16 shrink-0 text-[var(--velox-ink-muted)] truncate">{w.label}</span>
      <div className="flex-1 h-1.5 rounded-full bg-[var(--velox-border)] overflow-hidden">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, Math.max(0, w.usedPercent))}%`, backgroundColor: color }}
        />
      </div>
      <span className="w-10 text-right font-mono tabular-nums" style={{ color }}>
        {formatPercent(w.usedPercent)}
      </span>
      <span className="w-28 shrink-0 text-[var(--velox-ink-muted)] truncate">
        {reset ? t("usage.resets", { when: reset }) : ""}
      </span>
    </div>
  );
}

function newSourceId(existing: CustomUsageSource[]): string {
  let n = existing.length + 1;
  while (existing.some((s) => s.id === `fuente-${n}`)) n += 1;
  return `fuente-${n}`;
}

export function UsageModal({
  open,
  onClose,
  config,
  snapshot,
  loading,
  error,
  onRefresh,
  onSave,
}: UsageModalProps) {
  const t = useT();
  const [draft, setDraft] = useState<UsageConfig>(() => ({
    ...DEFAULT_USAGE_CONFIG,
    ...config,
  }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, { result?: UsageCommandTest; error?: string; running?: boolean }>>({});

  const accounts = useMemo(
    () => (snapshot ? sortAccounts(snapshot.accounts, draft) : []),
    [snapshot, draft],
  );

  if (!open) return null;

  const patch = (p: Partial<UsageConfig>) => setDraft((d) => ({ ...d, ...p }));

  const toggleHidden = (id: string) =>
    patch({
      hidden: draft.hidden.includes(id)
        ? draft.hidden.filter((h) => h !== id)
        : [...draft.hidden, id],
    });

  const move = (id: string, delta: number) => {
    const ids = accounts.map((a) => a.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    patch({ order: ids });
  };

  const setLabel = (id: string, value: string) => {
    const labels = { ...draft.labels };
    if (value.trim()) labels[id] = value;
    else delete labels[id];
    patch({ labels });
  };

  const updateSource = (id: string, p: Partial<CustomUsageSource>) =>
    patch({ sources: draft.sources.map((s) => (s.id === id ? { ...s, ...p } : s)) });

  const addSource = () =>
    patch({
      sources: [
        ...draft.sources,
        {
          id: newSourceId(draft.sources),
          label: t("usage.newSource"),
          icon: "shell",
          command: "Write-Output '{\"percent\": 42}'",
          enabled: true,
        },
      ],
    });

  const removeSource = (id: string) =>
    patch({ sources: draft.sources.filter((s) => s.id !== id) });

  const testSource = async (source: CustomUsageSource) => {
    setTests((prev) => ({ ...prev, [source.id]: { running: true } }));
    try {
      const result = await veloxApi.testUsageCommand(source.command);
      setTests((prev) => ({ ...prev, [source.id]: { result } }));
    } catch (err) {
      const error = getErrorMessage(err, t("usage.testFailed"));
      setTests((prev) => ({ ...prev, [source.id]: { error } }));
    }
  };

  const warnValid =
    Number.isFinite(draft.warnPercent) &&
    Number.isFinite(draft.criticalPercent) &&
    draft.warnPercent >= 1 &&
    draft.criticalPercent <= 100 &&
    draft.warnPercent < draft.criticalPercent;
  const sourcesValid = draft.sources.every((s) => s.label.trim() && s.command.trim());
  const canSave = warnValid && sourcesValid && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({
        ...draft,
        sources: draft.sources.map((s) => ({ ...s, label: s.label.trim(), command: s.command.trim() })),
      });
      onClose();
    } catch (err) {
      setSaveError(getErrorMessage(err, t("usage.saveFailed")));
    } finally {
      setSaving(false);
    }
  };

  const renderAccount = (account: UsageAccount, i: number) => {
    const hidden = draft.hidden.includes(account.id);
    const noData = account.windows.length === 0;
    return (
      <div
        key={account.id}
        className="px-3 py-2.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-canvas)]/70 border border-[var(--velox-border-subtle)] space-y-2"
      >
        <div className="flex items-center gap-1.5">
          <NumberedAgentIcon account={account} className="w-4 h-4" dimmed={noData || hidden} />
          <input
            value={draft.labels[account.id] ?? ""}
            onChange={(e) => setLabel(account.id, e.target.value)}
            placeholder={accountName(account, { ...draft, labels: {} })}
            aria-label={t("usage.account.nameFor", { id: account.id })}
            className={`${inputClass} flex-1 min-w-0 ml-1`}
          />
          {account.account && (
            <Badge tone="neutral" size="xs" maxWidth="140px" title={account.account}>
              {account.account}
            </Badge>
          )}
          <IconButton
            size="sm"
            label={t("usage.moveUp")}
            onClick={() => move(account.id, -1)}
            disabled={i === 0}
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            size="sm"
            label={t("usage.moveDown")}
            onClick={() => move(account.id, 1)}
            disabled={i === accounts.length - 1}
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            size="sm"
            label={hidden ? t("usage.showInBar") : t("usage.hideFromBar")}
            onClick={() => toggleHidden(account.id)}
          >
            {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </IconButton>
        </div>
        {account.windows.map((w) => (
          <WindowBar key={w.label} w={w} cfg={draft} />
        ))}
        {(account.message || account.updatedAt) && (
          <p
            className={`text-[length:var(--velox-text-xs)] ${
              account.status === "error" || account.status === "stale"
                ? "text-[var(--velox-warning-text)]"
                : "text-[var(--velox-ink-muted)]"
            }`}
          >
            {account.message}
            {account.updatedAt
              ? `${account.message ? " · " : ""}${t("usage.measured", { ago: formatAgo(account.updatedAt) })}`
              : ""}
          </p>
        )}
      </div>
    );
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t("usage.title")}
      subtitle={snapshot ? t("usage.updated", { ago: formatAgo(snapshot.refreshedAt) }) : undefined}
      icon={<Gauge />}
      width="lg"
      titleId="velox-usage-title"
      headerActions={
        <>
          <button
            type="button"
            onClick={() => {
              onClose();
              openDailyStats();
            }}
            title={t("dailyStats.openButton.tooltip")}
            className="h-7 px-2 flex items-center gap-1.5 rounded-[var(--velox-radius-sm)] text-[11.5px] text-[var(--velox-accent-text,var(--velox-accent-soft))] bg-[var(--velox-accent)]/14 hover:bg-[var(--velox-accent)]/24 border border-[var(--velox-accent)]/28 cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            {t("dailyStats.openButton")}
          </button>
          <IconButton
            label={t("usage.refresh.aria")}
            title={t("usage.refresh.tooltip")}
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </IconButton>
        </>
      }
      footer={
        <div className="w-full flex items-center justify-between gap-3">
          <span className="text-[11.5px] text-[var(--velox-danger-text)] truncate">{saveError}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-[var(--velox-radius-md)] text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] cursor-pointer"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!canSave}
              className="h-8 px-4 rounded-[var(--velox-radius-md)] bg-[var(--velox-accent)] hover:brightness-110 text-[var(--velox-accent-fg)] text-[length:var(--velox-text-sm)] font-semibold disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
            >
              {saving ? t("common.saving") : t("common.save")}
            </button>
          </div>
        </div>
      }
    >
        <div className="space-y-5">
          {/* General */}
          <section className="space-y-2.5">
            <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)]">
              {t("usage.section.titlebar")}
            </h3>
            <div className="flex items-center justify-between text-[12.5px] text-[var(--velox-ink-secondary)]">
              <span>{t("usage.showMeters")}</span>
              <Toggle checked={draft.enabled} onChange={(v) => patch({ enabled: v })} label={t("usage.showMeters.aria")} />
            </div>
            <div className="flex items-center justify-between text-[12.5px] text-[var(--velox-ink-secondary)]">
              <span>{t("usage.showPercent")}</span>
              <Toggle checked={draft.showPercent} onChange={(v) => patch({ showPercent: v })} label={t("usage.showPercent.aria")} />
            </div>
            <div className="flex items-center justify-between gap-3 text-[12.5px] text-[var(--velox-ink-secondary)]">
              <span>{t("usage.window")}</span>
              <select
                value={draft.display}
                onChange={(e) => patch({ display: e.target.value as UsageDisplay })}
                className={inputClass}
              >
                {DISPLAY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {t(o.label)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12.5px] text-[var(--velox-ink-secondary)]">
              <span>{t("usage.refreshEvery")}</span>
              <select
                value={draft.refreshMinutes}
                onChange={(e) => patch({ refreshMinutes: Number(e.target.value) })}
                className={inputClass}
              >
                {REFRESH_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {t("usage.minutes", { n: m })}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12.5px] text-[var(--velox-ink-secondary)]">
              <span>{t("usage.colors")}</span>
              <div className="flex items-center gap-2 text-[11.5px]">
                <span style={{ color: LEVEL_COLORS.warn }}>{t("usage.amber")}</span>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={draft.warnPercent}
                  onChange={(e) => patch({ warnPercent: Number(e.target.value) })}
                  className={`${inputClass} w-14`}
                />
                <span style={{ color: LEVEL_COLORS.critical }}>{t("usage.red")}</span>
                <input
                  type="number"
                  min={2}
                  max={100}
                  value={draft.criticalPercent}
                  onChange={(e) => patch({ criticalPercent: Number(e.target.value) })}
                  className={`${inputClass} w-14`}
                />
              </div>
            </div>
            {!warnValid && (
              <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-danger-text)]">
                {t("usage.thresholdError")}
              </p>
            )}
          </section>

          {/* Accounts */}
          <section className="space-y-2">
            <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)]">
              {t("usage.section.accounts")}
            </h3>
            {error && <p className="text-[11.5px] text-[var(--velox-danger-text)]">{error}</p>}
            {accounts.length === 0 ? (
              <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
                {loading ? t("usage.measuring") : t("usage.noAccounts")}
              </p>
            ) : (
              accounts.map(renderAccount)
            )}
            <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)]">
              {t("usage.accountsHint.prefix")} (<code>~/.claude-&lt;{t("usage.accountsHint.name")}&gt;</code>,{" "}
              <code>~/.codex-&lt;{t("usage.accountsHint.name")}&gt;</code>) {t("usage.accountsHint.suffix")}
            </p>
          </section>

          {/* Custom sources */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)]">
                {t("usage.section.custom")}
              </h3>
              <button
                type="button"
                onClick={addSource}
                className="h-6 px-2 flex items-center gap-1 rounded-[var(--velox-radius-sm)] text-[11.5px] text-[var(--velox-accent-text,var(--velox-accent-soft))] bg-[var(--velox-accent)]/14 hover:bg-[var(--velox-accent)]/24 border border-[var(--velox-accent)]/28 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                {t("common.add")}
              </button>
            </div>
            <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] leading-relaxed">
              {t("usage.customHint.prefix")} <code>{"{\"percent\": 42}"}</code>,{" "}
              <code>{"{\"used\": 30, \"limit\": 120}"}</code> {t("usage.customHint.or")}{" "}
              <code>{"{\"windows\": [{\"label\": \"5h\", \"percent\": 12}]}"}</code>.{" "}
              {t("usage.customHint.suffix")}
            </p>
            {draft.sources.map((source) => {
              const test = tests[source.id];
              return (
                <div
                  key={source.id}
                  className="px-3 py-2.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-canvas)]/70 border border-[var(--velox-border-subtle)] space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <AgentIcon kind={source.icon} className="w-4 h-4 shrink-0" active={source.enabled} />
                    <input
                      value={source.label}
                      onChange={(e) => updateSource(source.id, { label: e.target.value })}
                      placeholder={t("common.name")}
                      aria-label={t("usage.source.name.aria")}
                      className={`${inputClass} flex-1 min-w-0`}
                    />
                    <select
                      value={source.icon}
                      onChange={(e) => updateSource(source.id, { icon: e.target.value as AgentKind })}
                      aria-label={t("usage.source.icon")}
                      className={inputClass}
                    >
                      {ICON_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label || t("usage.icon.shell")}
                        </option>
                      ))}
                    </select>
                    <Toggle
                      checked={source.enabled}
                      onChange={(v) => updateSource(source.id, { enabled: v })}
                      label={t("usage.source.enabled")}
                    />
                    <IconButton
                      size="sm"
                      tone="danger"
                      label={t("common.remove")}
                      onClick={() => removeSource(source.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                  <div className="flex items-start gap-2">
                    <textarea
                      value={source.command}
                      onChange={(e) => updateSource(source.id, { command: e.target.value })}
                      rows={2}
                      spellCheck={false}
                      aria-label={t("usage.source.command")}
                      className={`${inputClass} h-auto py-1.5 flex-1 font-mono text-[11.5px] resize-y`}
                    />
                    <button
                      type="button"
                      onClick={() => void testSource(source)}
                      disabled={test?.running || !source.command.trim()}
                      className="h-7 px-2 flex items-center gap-1 rounded-[var(--velox-radius-sm)] text-[11.5px] text-[var(--velox-ink-secondary)] border border-[var(--velox-border-strong)] hover:bg-[var(--velox-hover)] disabled:opacity-50 cursor-pointer"
                    >
                      <FlaskConical className="w-3 h-3" />
                      {test?.running ? "…" : t("usage.source.test")}
                    </button>
                  </div>
                  {test?.error && (
                    <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-danger-text)]">{test.error}</p>
                  )}
                  {test?.result?.windows.map((w) => <WindowBar key={w.label} w={w} cfg={draft} />)}
                </div>
              );
            })}
          </section>
        </div>
    </ModalShell>
  );
}
