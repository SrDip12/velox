import { memo, useState } from "react";
import { ChevronDown, ChevronUp, Crown, Moon, Sun } from "lucide-react";
import { useT } from "../../i18n";
import type { AgentActivity } from "../../lib/agentActivity";
import {
  WORKSPACE_PALETTES,
  type DockWorkspaceGroup,
  type GraphNodeModel,
} from "../../lib/sessionGraph";
import { resolveNodeVisualState } from "../../lib/sessionGraphVisual";
import type { ColorMode } from "../../themes/types";
import { AgentIcon } from "../icons/AgentIcons";
import { AGENT_RING_COLOR, NODE_STATE_LABEL, StatusRing } from "./ConstellationNode";

export interface UnaffiliatedDockProps {
  groups: readonly DockWorkspaceGroup[];
  totalCount: number;
  selectedId: string | null;
  activeSessionId: string | null;
  activity: Record<string, AgentActivity | null>;
  colorMode: ColorMode;
  collapsed: boolean;
  matchedNodeIds?: ReadonlySet<string> | null;
  onToggleCollapse: () => void;
  onSelectSession: (sessionId: string) => void;
  onOpenSession: (sessionId: string) => void;
  onContextMenuSession?: (sessionId: string, x: number, y: number) => void;
  onOpenLeaderPicker?: (leaderId: string, anchor: { x: number; y: number }) => void;
}

export const UnaffiliatedDock = memo(function UnaffiliatedDock({
  groups,
  totalCount,
  selectedId,
  activeSessionId,
  activity,
  colorMode,
  collapsed,
  matchedNodeIds = null,
  onToggleCollapse,
  onSelectSession,
  onOpenSession,
  onContextMenuSession,
  onOpenLeaderPicker,
}: UnaffiliatedDockProps) {
  const t = useT();
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (totalCount === 0) return null;

  const isLight = colorMode === "light";

  const renderDockAvatar = (node: GraphNodeModel) => {
    const { session } = node;
    const act = activity[session.id] ?? null;
    const state = resolveNodeVisualState({
      status: session.status,
      exitCode: session.exitCode,
      activity: act,
    });
    const asleep = state === "sleeping" || state === "exited" || state === "error";
    const keepAwake = Boolean(session.keepAwake);
    const isSelected = selectedId === session.id;
    const isActive = activeSessionId === session.id;
    const isHovered = hoveredId === session.id;
    const kind = session.activeAgent ?? session.agentKind;
    const agentColor = AGENT_RING_COLOR[kind] ?? "var(--velox-accent)";

    return (
      <div
        key={session.id}
        className="relative flex items-center"
        onMouseEnter={() => setHoveredId(session.id)}
        onMouseLeave={() => setHoveredId((prev) => (prev === session.id ? null : prev))}
      >
        {/* Hover popover above the dock avatar with name + optional crown action */}
        {isHovered && (
          <div className="absolute bottom-full left-1/2 -translate-x-1/2 pb-2 z-[var(--velox-z-popover)]">
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[var(--velox-modal-bg)]/96 border border-[var(--velox-border-strong)] shadow-[var(--velox-shadow-popover)] whitespace-nowrap animate-velox-fade-in">
              <div className="min-w-0">
                <div className="text-[11.5px] font-semibold text-[var(--velox-ink)] max-w-[160px] truncate">
                  {session.title}
                </div>
                <div className="text-[10px] text-[var(--velox-ink-muted)] flex items-center gap-1">
                  <span>{t(NODE_STATE_LABEL[state])}</span>
                  {keepAwake && (
                    <span className="inline-flex items-center gap-0.5 text-[var(--velox-warning-text)]">
                      <span>·</span>
                      <Sun className="w-2.5 h-2.5" />
                      <span>{t("graph.u.keepAwakeShort")}</span>
                    </span>
                  )}
                </div>
              </div>

              {onOpenLeaderPicker && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    onOpenLeaderPicker(session.id, {
                      x: Math.round(r.left + r.width / 2),
                      y: Math.round(r.top),
                    });
                  }}
                  title={t("graph.hover.makeLeader")}
                  aria-label={t("graph.hover.crownAria", { title: session.title })}
                  className="h-6 px-2 rounded-lg bg-[var(--velox-warning-bg)] hover:brightness-110 border border-[var(--velox-warning-border)] text-[var(--velox-warning-text)] text-[11px] font-medium inline-flex items-center gap-1 transition-all cursor-pointer"
                >
                  <Crown className="w-3 h-3 shrink-0" />
                  <span>{t("graph.hover.makeLeader")}</span>
                </button>
              )}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => onSelectSession(session.id)}
          onDoubleClick={() => onOpenSession(session.id)}
          onContextMenu={(e) => {
            if (!onContextMenuSession) return;
            e.preventDefault();
            e.stopPropagation();
            onContextMenuSession(session.id, e.clientX, e.clientY);
          }}
          aria-label={session.title}
          className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-all duration-150 cursor-pointer hover:scale-110 ${
            matchedNodeIds !== null && !matchedNodeIds.has(session.id)
              ? "opacity-25 grayscale"
              : asleep
                ? "opacity-60 grayscale-[45%]"
                : ""
          }`}
          style={{
            backgroundColor: isLight ? "rgba(255, 255, 255, 0.92)" : "var(--velox-surface)",
            border: `1px solid ${isSelected ? "var(--velox-accent)" : "var(--velox-border-strong)"}`,
            boxShadow: isSelected
              ? "0 0 0 2px color-mix(in srgb, var(--velox-accent) 45%, transparent)"
              : isActive
                ? "0 0 0 2px color-mix(in srgb, var(--velox-accent) 28%, transparent)"
                : undefined,
          }}
        >
          <StatusRing state={state} color={agentColor} keepAwake={keepAwake} inset={-3} />
          <AgentIcon kind={kind} className="w-4 h-4" active={!asleep} blocked={state === "needsYou"} />

          {state === "sleeping" && (
            <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-border-strong)] flex items-center justify-center">
              <Moon className="w-2 h-2 text-[var(--velox-ink-muted)]" />
            </span>
          )}
          {keepAwake && state !== "sleeping" && (
            <span
              className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[var(--velox-elevated)] border border-[var(--velox-warning-text)] flex items-center justify-center"
              title={t("graph.u.keepAwake")}
            >
              <Sun className="w-2 h-2 text-[var(--velox-warning-text)]" />
            </span>
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[calc(100%-2rem)] lg:max-w-[calc(100%-26rem)] z-[var(--velox-z-raised)] flex flex-col items-center">
      <div
        className="pointer-events-auto max-w-full rounded-2xl border border-[var(--velox-border-strong)] shadow-[var(--velox-shadow-popover)] backdrop-blur-md transition-all"
        style={{
          backgroundColor: isLight
            ? "rgba(255, 255, 255, 0.86)"
            : "color-mix(in srgb, var(--velox-surface) 88%, transparent)",
        }}
      >
        <div className="flex items-center gap-3 px-3 py-2">
          {/* Collapse / expand header button */}
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t("graph.dock.expand") : t("graph.dock.collapse")}
            className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] transition-colors cursor-pointer shrink-0"
          >
            <span>{t("graph.dock.title", { count: totalCount })}</span>
            {collapsed ? (
              <ChevronUp className="w-3.5 h-3.5 text-[var(--velox-ink-muted)]" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[var(--velox-ink-muted)]" />
            )}
          </button>

          {/* Workspace-grouped mini avatars */}
          {!collapsed && (
            <div className="flex items-center gap-3 pl-3 border-l border-[var(--velox-border-subtle)] overflow-x-auto min-w-0">
              {groups.map((group) => {
                const palette = WORKSPACE_PALETTES[group.colorIndex] ?? WORKSPACE_PALETTES[0];
                const labelColor = isLight ? palette.lightLabel : palette.darkLabel;
                return (
                  <div
                    key={group.workspaceName}
                    className="flex items-center gap-2 shrink-0 pr-2 last:pr-0 border-r last:border-r-0 border-[var(--velox-border-subtle)]"
                  >
                    <span
                      className="text-[10.5px] font-medium tracking-wide opacity-85 shrink-0"
                      style={{ color: labelColor }}
                    >
                      · {group.workspaceName} ·
                    </span>
                    <div className="flex items-center gap-1.5">
                      {group.nodes.map(renderDockAvatar)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
