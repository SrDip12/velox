import { memo, useCallback, type CSSProperties } from "react";
import { AlertCircle, Crown, GitBranch, Moon, Sun } from "lucide-react";
import { useSessionWindowTitle } from "../../hooks/useSessionTaskTitle";
import { useT, type MessageKey } from "../../i18n";
import type { AgentActivity } from "../../lib/agentActivity";
import type { GraphNodeModel } from "../../lib/sessionGraph";
import {
  oneLine,
  resolveNodeVisualState,
  type NodeLastMessage,
  type NodeVisualState,
} from "../../lib/sessionGraphVisual";
import { cleanAgentTitle } from "../../lib/sessionTitles";
import type { AgentKind } from "../../types/ipc";
import { AgentIcon } from "../icons/AgentIcons";

export const AGENT_RING_COLOR: Record<AgentKind, string> = {
  claude: "var(--velox-agent-claude)",
  agy: "var(--velox-agent-agy)",
  codex: "var(--velox-agent-codex)",
  opencode: "var(--velox-agent-opencode)",
  shell: "var(--velox-agent-shell)",
};

export const NODE_STATE_LABEL: Record<NodeVisualState, MessageKey> = {
  working: "graph.u.state.working",
  waiting: "graph.u.state.waiting",
  needsYou: "graph.u.state.needsYou",
  starting: "graph.u.state.starting",
  sleeping: "graph.u.state.sleeping",
  exited: "graph.u.state.exited",
  error: "graph.u.state.error",
};

/** Dot / label color per state (theme tokens only). */
export const NODE_STATE_COLOR: Record<NodeVisualState, string> = {
  working: "var(--velox-success-text)",
  waiting: "var(--velox-ink-muted)",
  needsYou: "var(--velox-warning-text)",
  starting: "var(--velox-info-text)",
  sleeping: "var(--velox-ink-faint)",
  exited: "var(--velox-ink-faint)",
  error: "var(--velox-danger-text)",
};

/** Animated ring around an orb; `inset` lets small avatars (dock) use a tighter ring. */
export function StatusRing({
  state,
  color,
  keepAwake,
  inset,
}: {
  state: NodeVisualState;
  color: string;
  keepAwake?: boolean;
  inset?: number;
}) {
  const style = { "--ring-color": color, ...(inset !== undefined ? { inset } : {}) } as CSSProperties;
  return (
    <>
      <span className={`velox-ring velox-ring--${state}`} style={style} aria-hidden="true" />
      {keepAwake && state !== "sleeping" && (
        <span
          className="velox-ring-keep-awake"
          style={inset !== undefined ? { inset: inset - 4 } : undefined}
          aria-hidden="true"
        />
      )}
    </>
  );
}

export interface ConstellationNodeProps {
  node: GraphNodeModel;
  /** Orb center (may be mid-tween). */
  x: number;
  y: number;
  activity: AgentActivity | null;
  selected: boolean;
  active: boolean;
  hovered: boolean;
  queued: boolean;
  failed: boolean;
  unread: number;
  compact: boolean;
  lastMessage: NodeLastMessage | null;
  lastMessagePeerTitle: string | null;
  /** Id of the newest message currently landing on this node (drives a one-shot ripple). */
  arrivalKey: string | null;
  filteredOut?: boolean;
  filterMatched?: boolean;
  onHoverStart: (id: string) => void;
  onHoverEnd: (id: string) => void;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onContextMenu?: (id: string, x: number, y: number) => void;
}

export const ConstellationNode = memo(function ConstellationNode({
  node,
  x,
  y,
  activity,
  selected,
  active,
  hovered,
  queued,
  failed,
  unread,
  compact,
  lastMessage,
  lastMessagePeerTitle,
  arrivalKey,
  filteredOut = false,
  filterMatched = false,
  onHoverStart,
  onHoverEnd,
  onSelect,
  onOpen,
  onContextMenu,
}: ConstellationNodeProps) {
  const t = useT();
  const { session, card, radius } = node;
  const kind = session.activeAgent ?? session.agentKind;
  const agentColor = AGENT_RING_COLOR[kind] ?? "var(--velox-accent)";
  const state = resolveNodeVisualState({
    status: session.status,
    exitCode: session.exitCode,
    activity,
  });
  const asleep = state === "sleeping" || state === "exited" || state === "error";
  const keepAwake = Boolean(session.keepAwake);
  const isLeader = node.role === "leader";

  const selectTask = useCallback(
    (raw: string) => cleanAgentTitle(raw, { sessionTitle: session.title, cwd: session.cwd }),
    [session.title, session.cwd],
  );
  const task = useSessionWindowTitle(session.id, selectTask);

  // Third row: the agent's own task label, else its latest message, else nothing to report.
  let detail: string;
  let detailTitle: string | undefined;
  if (task) {
    detail = task;
  } else if (lastMessage && lastMessagePeerTitle) {
    const params = { name: lastMessagePeerTitle, preview: oneLine(lastMessage.preview) };
    detail =
      lastMessage.direction === "out"
        ? t("graph.u.lastMessageTo", params)
        : t("graph.u.lastMessageFrom", params);
    detailTitle = lastMessage.preview;
  } else {
    detail = t("graph.u.noTask");
  }
  const hasTaskLine = Boolean(task || lastMessage);

  const branch = session.worktree?.branch ?? null;
  const stateLabel = queued ? t("graph.u.queued") : t(NODE_STATE_LABEL[state]);
  const stateColor = queued ? "var(--velox-accent-soft)" : NODE_STATE_COLOR[state];
  const unreadLabel =
    unread === 1 ? t("graph.u.unreadOne") : t("graph.u.unreadMany", { count: unread });

  const orbTop = -card.top - radius; // crown space above the orb
  const diameter = radius * 2;
  const iconSize = isLeader ? "w-7 h-7" : node.role === "subleader" ? "w-6 h-6" : "w-5 h-5";

  return (
    <div
      data-constellation-node={node.id}
      data-constellation-interactive="node"
      data-selected={selected ? "true" : undefined}
      data-dim={asleep ? "true" : undefined}
      data-filtered-out={filteredOut ? "true" : undefined}
      data-filter-match={filterMatched ? "true" : undefined}
      onMouseEnter={() => onHoverStart(node.id)}
      onMouseLeave={() => onHoverEnd(node.id)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(node.id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpen(node.id);
      }}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(node.id, e.clientX, e.clientY);
      }}
      className="velox-planet absolute cursor-pointer"
      style={
        {
          left: x - card.width / 2,
          top: y + card.top,
          width: card.width,
          height: card.height,
          // Local stacking inside the transformed world (its own stacking context).
          zIndex: selected || hovered ? 3 : isLeader ? 2 : 1,
          "--planet-color": asleep ? "var(--velox-border-strong)" : agentColor,
        } as CSSProperties
      }
    >
      {/* Card hanging below the orb; the orb overlaps its top edge. */}
      <div
        className="velox-planet-card absolute inset-x-0 bottom-0 rounded-[14px]"
        style={{ top: orbTop + radius }}
      >
        {unread > 0 && (
          <span
            title={unreadLabel}
            aria-label={unreadLabel}
            className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--velox-accent)] text-white text-[10.5px] font-semibold leading-[18px] text-center tabular-nums shadow-sm"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}

        <div
          className="h-full flex flex-col items-center px-2.5 pb-2 text-center min-w-0"
          style={{ paddingTop: radius + (compact ? 10 : 7) }}
        >
          <div
            className={`w-full truncate font-semibold text-[var(--velox-ink)] ${
              compact ? "text-[17px] leading-[22px]" : isLeader ? "text-[13.5px] leading-4" : "text-[12.5px] leading-4"
            }`}
            title={session.title}
          >
            {session.title}
          </div>

          <div
            className={`mt-[3px] flex items-center justify-center gap-1.5 max-w-full min-w-0 font-medium ${
              compact ? "text-[14px] leading-5" : "text-[11px] leading-[15px] h-[15px]"
            }`}
            style={{ color: stateColor }}
          >
            <span
              className={`shrink-0 rounded-full ${compact ? "w-2 h-2" : "w-1.5 h-1.5"} ${
                queued ? "velox-dot-breathe" : ""
              }`}
              style={{ backgroundColor: stateColor }}
            />
            <span className="truncate">{stateLabel}</span>
            {keepAwake && !compact && (
              <span
                className="shrink-0 inline-flex items-center gap-0.5 text-[var(--velox-warning-text)]"
                title={t("graph.u.keepAwake")}
              >
                <span className="text-[var(--velox-ink-faint)]">·</span>
                <Sun className="w-3 h-3" />
                <span className="truncate">{t("graph.u.keepAwakeShort")}</span>
              </span>
            )}
          </div>

          {!compact && (
            <>
              <div
                className={`mt-[3px] w-full truncate text-[11px] leading-[15px] ${
                  hasTaskLine ? "text-[var(--velox-ink-secondary)]" : "text-[var(--velox-ink-faint)] italic"
                }`}
                title={detailTitle ?? detail}
              >
                {detail}
              </div>
              <div
                className="mt-[3px] w-full h-[15px] flex items-center justify-center gap-1 min-w-0 text-[10.5px] leading-[15px] text-[var(--velox-ink-muted)]"
                title={branch ?? session.cwd}
              >
                {branch ? (
                  <>
                    <GitBranch className="w-3 h-3 shrink-0" />
                    <span className="truncate font-mono">{branch}</span>
                  </>
                ) : (
                  <span className="truncate">{node.workspaceName}</span>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* The planet itself */}
      <div
        className="absolute left-1/2 -translate-x-1/2"
        style={{ top: orbTop, width: diameter, height: diameter }}
      >
        <StatusRing state={state} color={agentColor} keepAwake={keepAwake} />
        {arrivalKey && (
          <span
            key={arrivalKey}
            className="velox-ring-arrival"
            style={{ "--ring-color": agentColor } as CSSProperties}
            aria-hidden="true"
          />
        )}
        {active && !selected && (
          <span
            className="pointer-events-none absolute -inset-[11px] rounded-full"
            style={{
              border: "1.5px solid color-mix(in srgb, var(--velox-accent) 55%, transparent)",
            }}
            aria-hidden="true"
          />
        )}

        <div
          className={`velox-planet-orb relative w-full h-full rounded-full flex items-center justify-center ${
            failed ? "velox-star-failed" : ""
          }`}
          style={{
            border: `1px solid ${selected ? "var(--velox-accent)" : "var(--velox-border-strong)"}`,
            boxShadow:
              isLeader && !asleep
                ? `0 0 28px -6px color-mix(in srgb, ${agentColor} 55%, transparent)`
                : undefined,
          }}
        >
          <AgentIcon
            kind={kind}
            className={iconSize}
            active={!asleep}
            blocked={state === "needsYou"}
          />
        </div>

        {node.isLeader && (
          <span
            className={`absolute left-1/2 -translate-x-1/2 flex items-center justify-center rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-warning-border,var(--velox-border-strong))] shadow-sm ${
              isLeader ? "-top-4 w-6 h-6" : "-top-3.5 w-5 h-5"
            }`}
            title={isLeader ? t("graph.u.badge.leader") : t("graph.u.badge.subleader")}
            aria-label={isLeader ? t("graph.u.badge.leader") : t("graph.u.badge.subleader")}
          >
            <Crown
              className={`${isLeader ? "w-3.5 h-3.5" : "w-3 h-3"} text-[var(--velox-warning-text)]`}
            />
          </span>
        )}

        {state === "sleeping" && (
          <span
            className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-border-strong)] flex items-center justify-center"
            title={t("graph.u.badge.sleeping")}
            aria-label={t("graph.u.badge.sleeping")}
          >
            <Moon className="w-2.5 h-2.5 text-[var(--velox-ink-muted)]" />
          </span>
        )}
        {state === "needsYou" && (
          <span
            className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-warning-text)] flex items-center justify-center"
            title={t("graph.u.badge.needsYou")}
            aria-label={t("graph.u.badge.needsYou")}
          >
            <AlertCircle className="w-2.5 h-2.5 text-[var(--velox-warning-text)]" />
          </span>
        )}
        {keepAwake && state !== "sleeping" && (
          <span
            className="absolute -top-0.5 -right-1 w-4 h-4 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-warning-text)] flex items-center justify-center"
            title={t("graph.u.keepAwake")}
            aria-label={t("graph.u.keepAwake")}
          >
            <Sun className="w-2.5 h-2.5 text-[var(--velox-warning-text)]" />
          </span>
        )}
      </div>
    </div>
  );
});
