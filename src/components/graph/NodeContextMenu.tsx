import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Columns2,
  Crown,
  GitBranchPlus,
  MessageSquare,
  Moon,
  Play,
  Sun,
  Terminal,
  Trash2,
  Unlink2,
  UserPlus,
} from "lucide-react";
import { useT } from "../../i18n";
import type { GraphNodeModel } from "../../lib/sessionGraph";
import { getAssignableLeaders } from "../../lib/sessionGraphQuery";
import type { LeaderSource, SessionRecord } from "../../types/ipc";
import { AgentIcon } from "../icons/AgentIcons";

export interface NodeContextMenuProps {
  node: GraphNodeModel;
  allNodes: readonly GraphNodeModel[];
  position: { x: number; y: number };
  onOpenTerminal: (sessionId: string) => void;
  onOpenInSplit?: (session: SessionRecord) => void;
  onSendMessage: (sessionId: string) => void;
  onOpenLeaderPicker?: (leaderId: string, anchor: { x: number; y: number }) => void;
  onAssignLeader: (sessionId: string, leaderId: string) => Promise<void>;
  onStopReporting: (sessionId: string, source: LeaderSource | null) => Promise<void>;
  onToggleKeepAwake: (sessionId: string, nextKeepAwake: boolean) => Promise<void>;
  onSleepSession?: (sessionId: string) => void;
  onWakeSession: (sessionId: string) => void;
  onSpawnWorker: (leaderId: string) => void;
  onCloseSession?: (sessionId: string) => void;
  onClose: () => void;
}

const MENU_WIDTH = 240;
const CONFIRM_CLOSE_MS = 4000;

export const NodeContextMenu = memo(function NodeContextMenu({
  node,
  allNodes,
  position,
  onOpenTerminal,
  onOpenInSplit,
  onSendMessage,
  onOpenLeaderPicker,
  onAssignLeader,
  onStopReporting,
  onToggleKeepAwake,
  onSleepSession,
  onWakeSession,
  onSpawnWorker,
  onCloseSession,
  onClose,
}: NodeContextMenuProps) {
  const t = useT();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const { session } = node;
  const isSleeping = session.status === "sleeping";
  const isExited = session.status === "exited";
  const keepAwake = Boolean(session.keepAwake);

  const assignableLeaders = useMemo(
    () => getAssignableLeaders(node.id, allNodes),
    [node.id, allNodes],
  );

  useEffect(() => {
    if (!confirmClose) return;
    const timer = window.setTimeout(() => setConfirmClose(false), CONFIRM_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [confirmClose]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose]);

  const maxH = 420;
  const left =
    typeof window !== "undefined"
      ? Math.max(8, Math.min(position.x, window.innerWidth - MENU_WIDTH - 12))
      : position.x;
  const top =
    typeof window !== "undefined"
      ? Math.max(8, Math.min(position.y, window.innerHeight - maxH - 12))
      : position.y;

  const itemCls =
    "w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left text-[12px] text-[var(--velox-ink-secondary)] hover:bg-[var(--velox-hover)] hover:text-[var(--velox-ink)] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed";

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={session.title}
      style={{ position: "fixed", left, top, width: MENU_WIDTH }}
      className="z-[var(--velox-z-menu)] rounded-xl bg-[var(--velox-elevated)] border border-[var(--velox-border-strong)] shadow-[var(--velox-shadow-popover)] p-1.5 space-y-0.5 animate-velox-pop-in select-none"
    >
      <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--velox-ink)] truncate border-b border-[var(--velox-border-subtle)] mb-1">
        {session.title}
      </div>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onOpenTerminal(session.id);
        }}
        className={itemCls}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-muted)]" />
          <span className="truncate">{t("graph.panel.openTerminal")}</span>
        </span>
        <span className="velox-kbd text-[10px]">Enter</span>
      </button>

      {onOpenInSplit && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onOpenInSplit(session);
          }}
          className={itemCls}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Columns2 className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-muted)]" />
            <span className="truncate">{t("graph.u.action.openSplit")}</span>
          </span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        disabled={isExited}
        onClick={() => {
          onClose();
          onSendMessage(session.id);
        }}
        className={itemCls}
      >
        <span className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[var(--velox-accent-soft)]" />
          <span className="truncate">{t("graph.u.action.sendMessage")}</span>
        </span>
        <span className="velox-kbd text-[10px]">M</span>
      </button>

      <div className="my-1 border-t border-[var(--velox-border-subtle)]" />

      {onOpenLeaderPicker && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onOpenLeaderPicker(session.id, { x: left + MENU_WIDTH / 2, y: top + 36 });
          }}
          className={itemCls}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Crown className="w-3.5 h-3.5 shrink-0 text-[var(--velox-warning-text)]" />
            <span className="truncate">
              {node.isLeader ? t("graph.hover.chooseVassals") : t("graph.hover.makeLeader")}
            </span>
          </span>
        </button>
      )}

      {assignableLeaders.length > 0 && (
        <div>
          <button
            type="button"
            role="menuitem"
            aria-expanded={assignOpen}
            onClick={() => setAssignOpen((v) => !v)}
            className={itemCls}
          >
            <span className="flex items-center gap-2 min-w-0">
              <UserPlus className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-muted)]" />
              <span className="truncate">{t("graph.u.action.assignLeader")}</span>
            </span>
            <ChevronRight
              className={`w-3.5 h-3.5 text-[var(--velox-ink-muted)] transition-transform ${
                assignOpen ? "rotate-90" : ""
              }`}
            />
          </button>

          {assignOpen && (
            <div className="mt-0.5 ml-3 pl-2 border-l border-[var(--velox-border-subtle)] max-h-[132px] overflow-y-auto space-y-0.5">
              {assignableLeaders.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    void onAssignLeader(session.id, cand.id);
                  }}
                  className="w-full px-2 py-1 rounded-md flex items-center gap-1.5 text-left text-[11.5px] text-[var(--velox-ink-secondary)] hover:bg-[var(--velox-hover)] hover:text-[var(--velox-ink)] cursor-pointer"
                >
                  <AgentIcon
                    kind={cand.session.activeAgent ?? cand.session.agentKind}
                    className="w-3.5 h-3.5 shrink-0"
                    active={cand.session.status !== "sleeping"}
                  />
                  <span className="truncate">{cand.session.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {node.leaderId && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            void onStopReporting(session.id, node.leaderSource);
          }}
          className={itemCls}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Unlink2 className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-muted)]" />
            <span className="truncate">{t("graph.panel.stopReporting")}</span>
          </span>
        </button>
      )}

      {!isExited && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onSpawnWorker(session.id);
          }}
          className={itemCls}
        >
          <span className="flex items-center gap-2 min-w-0">
            <GitBranchPlus className="w-3.5 h-3.5 shrink-0 text-[var(--velox-accent-soft)]" />
            <span className="truncate">{t("graph.u.action.spawnWorker")}</span>
          </span>
        </button>
      )}

      <div className="my-1 border-t border-[var(--velox-border-subtle)]" />

      {!isExited && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            void onToggleKeepAwake(session.id, !keepAwake);
          }}
          className={itemCls}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Sun
              className={`w-3.5 h-3.5 shrink-0 ${
                keepAwake ? "text-[var(--velox-warning-text)]" : "text-[var(--velox-ink-muted)]"
              }`}
            />
            <span className="truncate">
              {keepAwake ? t("graph.u.action.keepAwakeOff") : t("graph.u.action.keepAwakeOn")}
            </span>
          </span>
        </button>
      )}

      {isSleeping ? (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onWakeSession(session.id);
          }}
          className={itemCls}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Play className="w-3.5 h-3.5 shrink-0 text-[var(--velox-accent-soft)]" />
            <span className="truncate">{t("graph.panel.wake")}</span>
          </span>
        </button>
      ) : (
        !isExited &&
        onSleepSession && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onSleepSession(session.id);
            }}
            className={itemCls}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Moon className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-muted)]" />
              <span className="truncate">{t("graph.u.action.sleep")}</span>
            </span>
          </button>
        )
      )}

      {onCloseSession && (
        <>
          <div className="my-1 border-t border-[var(--velox-border-subtle)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              if (!confirmClose) {
                setConfirmClose(true);
                return;
              }
              onClose();
              onCloseSession(session.id);
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg flex items-center gap-2 text-left text-[12px] font-medium transition-colors cursor-pointer ${
              confirmClose
                ? "bg-[var(--velox-danger-bg)] text-[var(--velox-danger-text)] border border-[var(--velox-danger-border)]"
                : "text-[var(--velox-danger-text)] hover:bg-[var(--velox-danger-bg)]"
            }`}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {confirmClose ? t("graph.u.action.confirmClose") : t("graph.u.action.closeSession")}
            </span>
          </button>
        </>
      )}
    </div>
  );
});
