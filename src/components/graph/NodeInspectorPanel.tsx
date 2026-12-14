import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Columns2,
  Crown,
  GitBranch,
  GitBranchPlus,
  Loader2,
  Moon,
  Play,
  Send,
  Sun,
  Terminal,
  Trash2,
  Unlink2,
  X,
} from "lucide-react";
import { useT } from "../../i18n";
import type { AgentActivity } from "../../lib/agentActivity";
import { getErrorMessage } from "../../lib/errors";
import type { GraphNodeModel } from "../../lib/sessionGraph";
import { getAssignableLeaders } from "../../lib/sessionGraphQuery";
import { resolveNodeVisualState } from "../../lib/sessionGraphVisual";
import type {
  AgentPreset,
  LeaderSource,
  SessionGraphMessage,
  SessionRecord,
} from "../../types/ipc";
import { AgentIcon } from "../icons/AgentIcons";
import { AGENT_RING_COLOR, NODE_STATE_LABEL, StatusRing } from "./ConstellationNode";
import { formatRelativeTime } from "./relativeTime";

export interface NodeInspectorPanelProps {
  node: GraphNodeModel;
  allNodes: readonly GraphNodeModel[];
  sessions: readonly SessionRecord[];
  presets?: readonly AgentPreset[];
  recentMessages: readonly SessionGraphMessage[];
  activity: AgentActivity | null;
  /** Incrementing token requests focus on the inline message composer. */
  focusComposerToken?: number;
  /** Incrementing token opens & focuses the inline Create Worker form. */
  openSpawnToken?: number;
  onSelectNode: (sessionId: string) => void;
  onOpenTerminal: (sessionId: string) => void;
  onOpenInSplit?: (session: SessionRecord) => void;
  onWakeSession: (sessionId: string) => void;
  onSleepSession?: (sessionId: string) => void;
  onToggleKeepAwake: (sessionId: string, nextKeepAwake: boolean) => Promise<void>;
  onSendMessage: (params: {
    toSessionId: string;
    text: string;
    fromSessionId: string | null;
  }) => Promise<boolean>;
  onSpawnWorker: (params: {
    leaderSessionId: string;
    task: string;
    preset: string | null;
    branch: string | null;
  }) => Promise<boolean>;
  onCloseSession?: (sessionId: string) => void;
  onConfirmLeader: (sessionId: string, leaderId: string) => Promise<void>;
  onStopReporting: (sessionId: string, source: LeaderSource | null) => Promise<void>;
  onOpenLeaderPicker?: (leaderId: string, anchor: { x: number; y: number }) => void;
  onClose: () => void;
}

const CONFIRM_CLOSE_MS = 4000;

export const NodeInspectorPanel = memo(function NodeInspectorPanel({
  node,
  allNodes,
  sessions,
  presets = [],
  recentMessages,
  activity,
  focusComposerToken = 0,
  openSpawnToken = 0,
  onSelectNode,
  onOpenTerminal,
  onOpenInSplit,
  onWakeSession,
  onSleepSession,
  onToggleKeepAwake,
  onSendMessage,
  onSpawnWorker,
  onCloseSession,
  onConfirmLeader,
  onStopReporting,
  onOpenLeaderPicker,
  onClose,
}: NodeInspectorPanelProps) {
  const t = useT();
  const { session } = node;
  const state = resolveNodeVisualState({
    status: session.status,
    exitCode: session.exitCode,
    activity,
  });
  const isSleeping = state === "sleeping";
  const isExited = session.status === "exited";
  const asleep = state === "sleeping" || state === "exited" || state === "error";
  const isBlocked = state === "needsYou";
  const keepAwake = Boolean(session.keepAwake);
  const kind = session.activeAgent ?? session.agentKind;
  const agentColor = AGENT_RING_COLOR[kind] ?? "var(--velox-accent)";

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const spawnTaskRef = useRef<HTMLTextAreaElement | null>(null);

  const [msgText, setMsgText] = useState("");
  const [fromSessionId, setFromSessionId] = useState<string>("");
  const [sendingMsg, setSendingMsg] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);

  const [spawnOpen, setSpawnOpen] = useState(false);
  const [spawnTask, setSpawnTask] = useState("");
  const [spawnPreset, setSpawnPreset] = useState(session.presetId);
  const [spawnBranch, setSpawnBranch] = useState("");
  const [spawning, setSpawning] = useState(false);
  const [spawnError, setSpawnError] = useState<string | null>(null);

  const [confirmClose, setConfirmClose] = useState(false);

  const sessionById = useMemo(
    () => new Map(sessions.map((s) => [s.id, s])),
    [sessions],
  );
  const nodeById = useMemo(
    () => new Map(allNodes.map((n) => [n.id, n])),
    [allNodes],
  );

  // Reset per-node form defaults when selecting a different node.
  useEffect(() => {
    setMsgText("");
    setMsgError(null);
    setConfirmClose(false);
    setSpawnOpen(false);
    setSpawnTask("");
    setSpawnBranch("");
    setSpawnError(null);
    setSpawnPreset(session.presetId);
    // Default sender to the node's live leader if available so messages flow down the team beam.
    const defaultLeader =
      node.leaderId && sessionById.get(node.leaderId)?.status !== "exited" ? node.leaderId : "";
    setFromSessionId(defaultLeader);
  }, [session.id, session.presetId, node.leaderId, sessionById]);

  useEffect(() => {
    if (focusComposerToken > 0) {
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  }, [focusComposerToken]);

  useEffect(() => {
    if (openSpawnToken > 0 && !isExited) {
      setSpawnOpen(true);
      requestAnimationFrame(() => spawnTaskRef.current?.focus());
    }
  }, [openSpawnToken, isExited]);

  useEffect(() => {
    if (!confirmClose) return;
    const timer = window.setTimeout(() => setConfirmClose(false), CONFIRM_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [confirmClose]);

  const leaderSession = node.leaderId ? (sessionById.get(node.leaderId) ?? null) : null;
  const vassalNodes = useMemo(
    () =>
      node.vassalIds
        .map((vid) => nodeById.get(vid))
        .filter((n): n is GraphNodeModel => n !== undefined),
    [node.vassalIds, nodeById],
  );

  const assignableLeaders = useMemo(
    () => getAssignableLeaders(node.id, allNodes),
    [node.id, allNodes],
  );

  const senderOptions = useMemo(
    () => sessions.filter((s) => s.id !== session.id && s.status !== "exited"),
    [sessions, session.id],
  );

  const installedPresets = useMemo(
    () => presets.filter((p) => p.installed && p.kind !== "shell"),
    [presets],
  );

  const relatedMessages = useMemo(
    () =>
      recentMessages
        .filter((m) => m.fromSessionId === session.id || m.toSessionId === session.id)
        .slice(0, 25),
    [recentMessages, session.id],
  );

  const statusText = t(NODE_STATE_LABEL[state]);

  const handleOpenPickerFromButton = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!onOpenLeaderPicker) return;
    const rect = e.currentTarget.getBoundingClientRect();
    onOpenLeaderPicker(session.id, {
      x: Math.round(rect.left),
      y: Math.round(rect.bottom + 6),
    });
  };

  const handleSubmitMessage = async () => {
    const trimmed = msgText.trim();
    if (!trimmed || sendingMsg || isExited) return;
    setSendingMsg(true);
    setMsgError(null);
    try {
      const ok = await onSendMessage({
        toSessionId: session.id,
        text: trimmed,
        fromSessionId: fromSessionId || null,
      });
      if (ok) setMsgText("");
    } catch (err) {
      setMsgError(getErrorMessage(err, "Failed to send message"));
    } finally {
      setSendingMsg(false);
    }
  };

  const handleSubmitSpawn = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTask = spawnTask.trim();
    if (!trimmedTask || spawning || isExited) return;
    setSpawning(true);
    setSpawnError(null);
    try {
      const ok = await onSpawnWorker({
        leaderSessionId: session.id,
        task: trimmedTask,
        preset: spawnPreset || null,
        branch: spawnBranch.trim() || null,
      });
      if (ok) {
        setSpawnTask("");
        setSpawnBranch("");
        setSpawnOpen(false);
      }
    } catch (err) {
      setSpawnError(getErrorMessage(err, "Could not spawn worker"));
    } finally {
      setSpawning(false);
    }
  };

  return (
    <aside className="w-[324px] shrink-0 h-full bg-[var(--velox-surface)] border-l border-[var(--velox-border)] flex flex-col overflow-hidden animate-velox-slide-in z-[var(--velox-z-raised)]">
      {/* Header with circular planet orb */}
      <div className="px-4 py-3.5 border-b border-[var(--velox-border-subtle)] flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <StatusRing state={state} color={agentColor} keepAwake={keepAwake} inset={-4} />
            <div
              className={`w-12 h-12 rounded-full bg-[var(--velox-card-bg)] border border-[var(--velox-border-strong)] flex items-center justify-center ${
                asleep ? "opacity-60 grayscale-[45%]" : ""
              }`}
              style={{
                boxShadow: !asleep
                  ? `0 0 14px color-mix(in srgb, ${agentColor} 32%, transparent)`
                  : undefined,
              }}
            >
              <AgentIcon kind={kind} className="w-6 h-6" active={!asleep} blocked={isBlocked} />
            </div>
            {node.isLeader && (
              <span className="absolute -top-2 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-warning-border)] flex items-center justify-center shadow-sm">
                <Crown className="w-3 h-3 text-[var(--velox-warning-text)]" />
              </span>
            )}
            {isSleeping && (
              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-border-strong)] flex items-center justify-center">
                <Moon className="w-2.5 h-2.5 text-[var(--velox-ink-muted)]" />
              </span>
            )}
            {keepAwake && !isSleeping && (
              <span
                className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-warning-text)] flex items-center justify-center"
                title={t("graph.u.keepAwake")}
              >
                <Sun className="w-2.5 h-2.5 text-[var(--velox-warning-text)]" />
              </span>
            )}
          </div>

          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-[var(--velox-ink)] truncate leading-tight">
              {session.title}
            </h3>
            <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[var(--velox-ink-muted)]">
              <span className="truncate">{node.workspaceName}</span>
              <span>·</span>
              <span className="shrink-0">{statusText}</span>
            </div>
            {(keepAwake || session.worktree?.branch) && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {keepAwake && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--velox-warning-bg)] border border-[var(--velox-warning-border)] text-[10px] font-medium text-[var(--velox-warning-text)]">
                    <Sun className="w-2.5 h-2.5 shrink-0" />
                    <span>{t("graph.u.keepAwake")}</span>
                  </span>
                )}
                {session.worktree?.branch && (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--velox-pill-bg)] border border-[var(--velox-pill-border)] text-[10px] font-mono text-[var(--velox-ink-secondary)] max-w-[180px] truncate"
                    title={session.worktree.branch}
                  >
                    <GitBranch className="w-2.5 h-2.5 shrink-0" />
                    <span className="truncate">{session.worktree.branch}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t("graph.panel.close")}
          className="h-7 w-7 flex items-center justify-center rounded-md text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary + lifecycle actions */}
      <div className="px-4 py-2.5 border-b border-[var(--velox-border-subtle)] space-y-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onOpenTerminal(session.id)}
            className="flex-1 h-8 px-3 rounded-lg bg-[var(--velox-accent)] hover:brightness-110 text-[var(--velox-accent-fg)] text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>{t("graph.panel.openTerminal")}</span>
          </button>

          {onOpenInSplit && (
            <button
              type="button"
              onClick={() => onOpenInSplit(session)}
              title={t("graph.u.action.openSplit")}
              aria-label={t("graph.u.action.openSplit")}
              className="h-8 px-2.5 rounded-lg bg-[var(--velox-elevated)] hover:bg-[var(--velox-hover)] border border-[var(--velox-border-strong)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!isExited && (
            <button
              type="button"
              onClick={() => void onToggleKeepAwake(session.id, !keepAwake)}
              aria-pressed={keepAwake}
              title={keepAwake ? t("graph.u.action.keepAwakeOff") : t("graph.u.action.keepAwakeOn")}
              className={`flex-1 min-w-[112px] h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                keepAwake
                  ? "bg-[var(--velox-warning-bg)] border-[var(--velox-warning-border)] text-[var(--velox-warning-text)]"
                  : "bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border-[var(--velox-pill-border)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Sun className="w-3 h-3 shrink-0" />
              <span className="truncate">{t("graph.u.keepAwake")}</span>
            </button>
          )}

          {isSleeping ? (
            <button
              type="button"
              onClick={() => onWakeSession(session.id)}
              className="h-7 px-2.5 rounded-md bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <Play className="w-3 h-3 text-[var(--velox-accent-soft)]" />
              <span>{t("graph.panel.wake")}</span>
            </button>
          ) : (
            !isExited &&
            onSleepSession && (
              <button
                type="button"
                onClick={() => onSleepSession(session.id)}
                className="h-7 px-2.5 rounded-md bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Moon className="w-3 h-3 text-[var(--velox-ink-muted)]" />
                <span>{t("graph.u.action.sleep")}</span>
              </button>
            )
          )}

          {onCloseSession && (
            <button
              type="button"
              onClick={() => {
                if (!confirmClose) {
                  setConfirmClose(true);
                  return;
                }
                setConfirmClose(false);
                onCloseSession(session.id);
              }}
              title={confirmClose ? t("graph.u.action.confirmClose") : t("graph.u.action.closeSession")}
              className={`h-7 px-2 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                confirmClose
                  ? "bg-[var(--velox-danger-bg)] border-[var(--velox-danger-border)] text-[var(--velox-danger-text)]"
                  : "bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-danger-bg)] border-[var(--velox-pill-border)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-danger-text)]"
              }`}
            >
              <Trash2 className="w-3 h-3 shrink-0" />
              {confirmClose && <span>{t("graph.u.action.confirmClose")}</span>}
            </button>
          )}
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
        {/* Inline message composer */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--velox-ink-muted)]">
              {t("graph.u.composer.title")}
            </h4>
            {!isExited && senderOptions.length > 0 && (
              <label className="flex items-center gap-1 text-[10.5px] text-[var(--velox-ink-muted)] min-w-0">
                <span className="shrink-0">{t("graph.u.composer.from")}:</span>
                <select
                  value={fromSessionId}
                  onChange={(e) => setFromSessionId(e.target.value)}
                  className="h-5 max-w-[130px] rounded bg-[var(--velox-pill-bg)] border border-[var(--velox-pill-border)] px-1.5 text-[10.5px] text-[var(--velox-ink-secondary)] focus:outline-none focus:border-[var(--velox-accent)] truncate cursor-pointer"
                >
                  <option value="">{t("graph.u.composer.fromYou")}</option>
                  {senderOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {isExited ? (
            <div className="px-2.5 py-2 rounded-lg bg-[var(--velox-card-bg)] border border-[var(--velox-border-subtle)] text-[11.5px] text-[var(--velox-ink-muted)]">
              {t("graph.u.composer.exitedHint")}
            </div>
          ) : (
            <div className="space-y-1.5">
              <textarea
                ref={composerRef}
                rows={2}
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmitMessage();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
                placeholder={t("graph.u.composer.placeholder", { title: session.title })}
                className="w-full rounded-lg bg-[var(--velox-canvas)]/70 border border-[var(--velox-border)] focus:border-[var(--velox-accent)] px-2.5 py-1.5 text-[12px] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)] resize-none focus:outline-none"
              />
              {msgError && (
                <div className="text-[11px] text-[var(--velox-danger-text)]">{msgError}</div>
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!msgText.trim() || sendingMsg}
                  onClick={() => void handleSubmitMessage()}
                  className="h-7 px-3 rounded-md bg-[var(--velox-accent)] hover:brightness-110 disabled:opacity-45 disabled:cursor-not-allowed text-[var(--velox-accent-fg)] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  {sendingMsg ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  <span>{sendingMsg ? t("graph.u.composer.sending") : t("graph.u.composer.send")}</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Team & worker orchestration section */}
        <section className="space-y-2.5 pt-2.5 border-t border-[var(--velox-border-subtle)]">
          <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--velox-ink-muted)]">
            {t("graph.panel.team")}
          </h4>

          {/* Reports to leader */}
          {leaderSession && (
            <div className="rounded-xl bg-[var(--velox-card-bg)] border border-[var(--velox-border-subtle)] p-2.5 space-y-2">
              <button
                type="button"
                onClick={() => onSelectNode(leaderSession.id)}
                className="w-full flex items-center gap-2 text-left group cursor-pointer"
              >
                <AgentIcon
                  kind={leaderSession.activeAgent ?? leaderSession.agentKind}
                  className="w-4 h-4 shrink-0"
                  active={leaderSession.status !== "sleeping" && leaderSession.status !== "exited"}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-[var(--velox-ink)] group-hover:text-[var(--velox-accent-soft)] truncate transition-colors">
                    {t("graph.panel.reportsTo", { leader: leaderSession.title })}
                  </div>
                  {node.leaderSource === "inferred" && (
                    <div className="text-[10.5px] text-[var(--velox-ink-muted)]">
                      {t("graph.panel.detectedFromMessages")}
                    </div>
                  )}
                </div>
              </button>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {node.leaderSource === "inferred" && (
                  <button
                    type="button"
                    onClick={() => void onConfirmLeader(session.id, leaderSession.id)}
                    className="flex-1 min-w-[100px] min-h-7 py-1 px-2.5 rounded-md bg-[var(--velox-accent)]/16 hover:bg-[var(--velox-accent)]/26 border border-[var(--velox-accent)]/35 text-[11.5px] font-medium text-[var(--velox-accent-soft)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Check className="w-3 h-3 shrink-0" />
                    <span>{t("graph.panel.confirmLeader")}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void onStopReporting(session.id, node.leaderSource)}
                  className="flex-1 min-w-[126px] min-h-7 py-1 px-2.5 rounded-md bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[11.5px] font-medium text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Unlink2 className="w-3 h-3 shrink-0" />
                  <span>{t("graph.panel.stopReporting")}</span>
                </button>
              </div>
            </div>
          )}

          {/* Direct assign / reassign leader */}
          {!isExited && assignableLeaders.length > 0 && (
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--velox-ink-muted)] block">
                {t("graph.u.action.assignLeader")}
              </label>
              <select
                value=""
                onChange={(e) => {
                  const chosen = e.target.value;
                  if (chosen) void onConfirmLeader(session.id, chosen);
                }}
                className="w-full h-8 px-2.5 rounded-lg bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[12px] text-[var(--velox-ink-secondary)] focus:outline-none focus:border-[var(--velox-accent)] cursor-pointer"
              >
                <option value="">{t("graph.u.action.assignPlaceholder")}</option>
                {assignableLeaders.map((cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.session.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Leads vassals */}
          {vassalNodes.length > 0 && (
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-[var(--velox-ink)]">
                {vassalNodes.length === 1
                  ? t("graph.panel.leadsCountOne")
                  : t("graph.panel.leadsCountMany", { count: vassalNodes.length })}
              </div>

              <div className="space-y-1">
                {vassalNodes.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onSelectNode(v.id)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--velox-card-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-border-subtle)] flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <AgentIcon
                        kind={v.session.activeAgent ?? v.session.agentKind}
                        className="w-3.5 h-3.5 shrink-0"
                        active={v.session.status !== "sleeping" && v.session.status !== "exited"}
                      />
                      <span className="text-[12px] text-[var(--velox-ink)] truncate">
                        {v.session.title}
                      </span>
                    </span>
                    {v.leaderSource === "inferred" && (
                      <span className="text-[10px] text-[var(--velox-ink-muted)] shrink-0">
                        {t("graph.panel.detectedFromMessages")}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Crown button (Make leader / Choose vassals) */}
          {onOpenLeaderPicker && (
            <button
              type="button"
              onClick={handleOpenPickerFromButton}
              className="w-full h-8 px-3 rounded-lg bg-[var(--velox-warning-bg)] hover:brightness-110 border border-[var(--velox-warning-border)] text-[var(--velox-warning-text)] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
            >
              <Crown className="w-3.5 h-3.5" />
              <span>
                {node.isLeader ? t("graph.panel.chooseVassals") : t("graph.panel.makeLeader")}
              </span>
            </button>
          )}

          {/* Create worker for this leader (reuses velox spawn / SpawnInbox) */}
          {!isExited &&
            (!spawnOpen ? (
              <button
                type="button"
                onClick={() => {
                  setSpawnOpen(true);
                  requestAnimationFrame(() => spawnTaskRef.current?.focus());
                }}
                className="w-full h-8 px-3 rounded-lg bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <GitBranchPlus className="w-3.5 h-3.5 text-[var(--velox-accent-soft)]" />
                <span>{t("graph.u.action.spawnWorker")}</span>
              </button>
            ) : (
              <form
                onSubmit={(e) => void handleSubmitSpawn(e)}
                className="rounded-xl bg-[var(--velox-card-bg)] border border-[var(--velox-border-strong)] p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-[var(--velox-ink)] truncate">
                    {t("graph.u.spawn.title", { leader: session.title })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSpawnOpen(false)}
                    className="h-5 w-5 flex items-center justify-center rounded text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1">
                  <label className="text-[10.5px] text-[var(--velox-ink-muted)] block">
                    {t("graph.u.spawn.taskLabel")}
                  </label>
                  <textarea
                    ref={spawnTaskRef}
                    rows={2}
                    required
                    value={spawnTask}
                    onChange={(e) => setSpawnTask(e.target.value)}
                    placeholder={t("graph.u.spawn.taskPlaceholder")}
                    className="w-full rounded-md bg-[var(--velox-canvas)]/70 border border-[var(--velox-border)] focus:border-[var(--velox-accent)] px-2 py-1.5 text-[11.5px] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)] resize-none focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {installedPresets.length > 0 && (
                    <div className="space-y-1">
                      <label className="text-[10.5px] text-[var(--velox-ink-muted)] block">
                        {t("graph.u.spawn.agentLabel")}
                      </label>
                      <select
                        value={spawnPreset}
                        onChange={(e) => setSpawnPreset(e.target.value)}
                        className="w-full h-7 px-1.5 rounded-md bg-[var(--velox-canvas)]/70 border border-[var(--velox-border)] text-[11px] text-[var(--velox-ink)] focus:outline-none focus:border-[var(--velox-accent)]"
                      >
                        {installedPresets.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className={`space-y-1 ${installedPresets.length === 0 ? "col-span-2" : ""}`}>
                    <label className="text-[10.5px] text-[var(--velox-ink-muted)] block">
                      {t("graph.u.spawn.branchLabel")}
                    </label>
                    <input
                      type="text"
                      value={spawnBranch}
                      onChange={(e) => setSpawnBranch(e.target.value)}
                      placeholder={t("graph.u.spawn.branchPlaceholder")}
                      className="w-full h-7 px-2 rounded-md bg-[var(--velox-canvas)]/70 border border-[var(--velox-border)] focus:border-[var(--velox-accent)] text-[11px] font-mono text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)] focus:outline-none"
                    />
                  </div>
                </div>

                {spawnError && (
                  <div className="text-[11px] text-[var(--velox-danger-text)]">{spawnError}</div>
                )}

                <div className="flex items-center justify-end gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setSpawnOpen(false)}
                    className="h-7 px-2.5 rounded-md bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] text-[11px] text-[var(--velox-ink-secondary)] cursor-pointer"
                  >
                    {t("graph.u.spawn.cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={!spawnTask.trim() || spawning}
                    className="h-7 px-3 rounded-md bg-[var(--velox-accent)] hover:brightness-110 disabled:opacity-45 text-[var(--velox-accent-fg)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {spawning && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>
                      {spawning ? t("graph.u.spawn.submitting") : t("graph.u.spawn.submit")}
                    </span>
                  </button>
                </div>
              </form>
            ))}
        </section>

        {/* Recent messages */}
        <section className="space-y-2 pt-2.5 border-t border-[var(--velox-border-subtle)]">
          <h4 className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--velox-ink-muted)]">
            {t("graph.panel.recent")}
          </h4>
          {relatedMessages.length === 0 ? (
            <div className="text-[11.5px] text-[var(--velox-ink-faint)]">
              {t("graph.panel.noRecent")}
            </div>
          ) : (
            <div className="space-y-1.5">
              {relatedMessages.map((msg) => {
                const outgoing = msg.fromSessionId === session.id;
                const peerId = outgoing ? msg.toSessionId : msg.fromSessionId;
                const peerTitle = sessionById.get(peerId)?.title ?? peerId.slice(0, 8);
                const failed = msg.status === "failed";
                return (
                  <div
                    key={msg.id}
                    className="px-2.5 py-2 rounded-lg bg-[var(--velox-card-bg)] border border-[var(--velox-border-subtle)] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          if (nodeById.has(peerId)) onSelectNode(peerId);
                        }}
                        className="flex items-center gap-1 font-medium text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] truncate cursor-pointer"
                      >
                        {outgoing ? (
                          <ArrowUpRight className="w-3 h-3 text-[var(--velox-accent-soft)] shrink-0" />
                        ) : (
                          <ArrowDownLeft className="w-3 h-3 text-[var(--velox-success-text)] shrink-0" />
                        )}
                        <span className="truncate">{peerTitle}</span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0 text-[10px] text-[var(--velox-ink-muted)]">
                        {failed ? (
                          <span
                            title={t("graph.panel.msgStatusFailed")}
                            className="text-[var(--velox-danger-text)]"
                          >
                            <AlertCircle className="w-3 h-3" />
                          </span>
                        ) : (
                          <span
                            title={t("graph.panel.msgStatusDelivered")}
                            className="text-[var(--velox-success-text)]"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                          </span>
                        )}
                        <span>{formatRelativeTime(t, msg.at)}</span>
                      </div>
                    </div>
                    {msg.preview && (
                      <p className="text-[11.5px] text-[var(--velox-ink)] leading-snug line-clamp-2 break-words">
                        {msg.preview}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
});
