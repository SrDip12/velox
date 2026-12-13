import "./graph.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionGraph } from "../../hooks/useSessionGraph";
import { useT } from "../../i18n";
import type { AgentActivity } from "../../lib/agentActivity";
import { buildSessionGraph } from "../../lib/sessionGraph";
import { countUnreadByNode } from "../../lib/sessionGraphVisual";
import type { ColorMode } from "../../themes/types";
import type { LeaderSource, SessionRecord, WorkspaceConfig } from "../../types/ipc";
import {
  ConstellationCanvas,
  type ConstellationCanvasHandle,
} from "./ConstellationCanvas";
import { GraphToolbar } from "./GraphToolbar";
import { NodeInspectorPanel } from "./NodeInspectorPanel";
import { UnaffiliatedDock } from "./UnaffiliatedDock";
import { useSeenMessages } from "./useSeenMessages";

const MINIMAP_STORAGE_KEY = "velox.graph.minimap.v1";

function loadMinimapVisible(): boolean {
  try {
    const raw = window.localStorage.getItem(MINIMAP_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
  } catch {
    // Ignore storage errors; default to visible.
  }
  return true;
}

export interface SessionGraphViewProps {
  sessions: SessionRecord[];
  workspaces?: WorkspaceConfig[];
  activeSessionId: string | null;
  activity: Record<string, AgentActivity | null>;
  colorMode: ColorMode;
  onOpenSession: (sessionId: string) => void;
  onWakeSession: (sessionId: string) => void;
  onClose: () => void;
  onToast: (message: string, durationMs?: number) => void;
  /** Optional integration point from Lane G's LeaderPicker; crown buttons render only when set. */
  onOpenLeaderPicker?: (leaderId: string, anchor: { x: number; y: number }) => void;
}

export function SessionGraphView({
  sessions,
  workspaces,
  activeSessionId,
  activity,
  colorMode,
  onOpenSession,
  onWakeSession,
  onClose,
  onToast,
  onOpenLeaderPicker,
}: SessionGraphViewProps) {
  const t = useT();
  const canvasRef = useRef<ConstellationCanvasHandle | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dockVisible, setDockVisible] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [minimapVisible, setMinimapVisible] = useState<boolean>(loadMinimapVisible);

  const { since, seenAt, markSeen } = useSeenMessages();

  const toggleMinimap = useCallback(() => {
    setMinimapVisible((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MINIMAP_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const handleActionError = useCallback(
    (msg: string) => onToast(msg, 4200),
    [onToast],
  );

  const {
    snapshot,
    loading,
    pulses,
    queuedTargets,
    failedNodes,
    confirmLeader,
    stopReporting,
    clearHistory,
  } = useSessionGraph({ onActionError: handleActionError });

  const graph = useMemo(
    () => buildSessionGraph(sessions, snapshot, { workspaces }),
    [sessions, snapshot, workspaces],
  );

  const titleById = useMemo(
    () => new Map(sessions.map((s) => [s.id, s.title])),
    [sessions],
  );

  const recentMessages = useMemo(() => snapshot?.recent ?? [], [snapshot?.recent]);

  const unreadByNode = useMemo(
    () => countUnreadByNode(recentMessages, seenAt, since),
    [recentMessages, seenAt, since],
  );

  // Mark the active or selected session as seen so its unread badge clears right away.
  useEffect(() => {
    if (activeSessionId) markSeen(activeSessionId);
  }, [activeSessionId, markSeen]);

  useEffect(() => {
    if (selectedId) markSeen(selectedId);
  }, [selectedId, markSeen]);

  const handleOpenSession = useCallback(
    (sessionId: string) => {
      markSeen(sessionId);
      onOpenSession(sessionId);
    },
    [markSeen, onOpenSession],
  );

  // Clear selection if the selected session disappears.
  useEffect(() => {
    if (selectedId && !graph.allNodes.some((n) => n.id === selectedId)) {
      setSelectedId(null);
    }
  }, [selectedId, graph.allNodes]);

  // Esc closes the graph view and returns to terminals (unless a modal/popover dialog is open).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // An open popover (vassal picker, toolbar menu) takes Esc for itself.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const handleFitView = useCallback(() => {
    canvasRef.current?.fitView();
  }, []);

  const handleSelectAndFocus = useCallback((sessionId: string) => {
    setSelectedId(sessionId);
    canvasRef.current?.focusNode(sessionId);
  }, []);

  const handleConfirmLeader = useCallback(
    async (sessionId: string, leaderId: string) => {
      const ok = await confirmLeader(sessionId, leaderId);
      if (!ok) return;
      const sessionName = titleById.get(sessionId) ?? sessionId.slice(0, 8);
      const leaderName = titleById.get(leaderId) ?? leaderId.slice(0, 8);
      onToast(
        t("graph.toast.leaderConfirmed", { session: sessionName, leader: leaderName }),
        2400,
      );
    },
    [confirmLeader, titleById, onToast, t],
  );

  const handleStopReporting = useCallback(
    async (sessionId: string, source: LeaderSource | null) => {
      const ok = await stopReporting(sessionId, source);
      if (!ok) return;
      const sessionName = titleById.get(sessionId) ?? sessionId.slice(0, 8);
      onToast(t("graph.toast.stoppedReporting", { session: sessionName }), 2400);
    },
    [stopReporting, titleById, onToast, t],
  );

  const handleClearHistory = useCallback(async (): Promise<boolean> => {
    const ok = await clearHistory();
    if (ok) onToast(t("graph.toast.historyCleared"), 2200);
    return ok;
  }, [clearHistory, onToast, t]);

  const selectedNode = useMemo(
    () => (selectedId ? (graph.allNodes.find((n) => n.id === selectedId) ?? null) : null),
    [selectedId, graph.allNodes],
  );

  const hasHistory =
    (snapshot?.links.length ?? 0) > 0 || (snapshot?.recent.length ?? 0) > 0;

  const showDock = dockVisible && graph.unaffiliatedCount > 0;
  const dockInset = showDock ? (dockCollapsed ? 52 : 78) : 0;

  return (
    <div className="velox-graph-root relative z-10 h-full w-full flex flex-col bg-[var(--velox-canvas)] overflow-hidden">
      <GraphToolbar
        teamCount={graph.teamCount}
        unaffiliatedCount={graph.unaffiliatedCount}
        totalMessages={graph.totalMessages}
        hasTeams={graph.hasTeams}
        minimapVisible={minimapVisible}
        dockVisible={dockVisible}
        hasHistory={hasHistory}
        onFitView={handleFitView}
        onToggleMinimap={toggleMinimap}
        onToggleDock={() => setDockVisible((v) => !v)}
        onClearHistory={handleClearHistory}
        onClose={onClose}
      />

      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <div className="flex-1 relative min-w-0 h-full flex">
          {loading && !snapshot ? (
            <div className="h-full w-full flex flex-col items-center justify-center gap-2.5 text-[13px] text-[var(--velox-ink-muted)]">
              <div className="w-5 h-5 rounded-full border-2 border-[var(--velox-accent)]/30 border-t-[var(--velox-accent)] animate-spin" />
              <span>{t("graph.loading")}</span>
            </div>
          ) : (
            <>
              <ConstellationCanvas
                ref={canvasRef}
                graph={graph}
                recentMessages={recentMessages}
                unreadByNode={unreadByNode}
                activeSessionId={activeSessionId}
                selectedId={selectedId}
                activity={activity}
                pulses={pulses}
                queuedTargets={queuedTargets}
                failedNodes={failedNodes}
                colorMode={colorMode}
                dockInset={dockInset}
                minimapVisible={minimapVisible}
                onSelectNode={setSelectedId}
                onOpenSession={handleOpenSession}
                onOpenLeaderPicker={onOpenLeaderPicker}
              />

              {showDock && (
                <UnaffiliatedDock
                  groups={graph.dockGroups}
                  totalCount={graph.unaffiliatedCount}
                  selectedId={selectedId}
                  activeSessionId={activeSessionId}
                  activity={activity}
                  colorMode={colorMode}
                  collapsed={dockCollapsed}
                  onToggleCollapse={() => setDockCollapsed((v) => !v)}
                  onSelectSession={setSelectedId}
                  onOpenSession={handleOpenSession}
                  onOpenLeaderPicker={onOpenLeaderPicker}
                />
              )}
            </>
          )}
        </div>

        {selectedNode && (
          <NodeInspectorPanel
            node={selectedNode}
            allNodes={graph.allNodes}
            sessions={sessions}
            recentMessages={snapshot?.recent ?? []}
            activity={activity[selectedNode.id] ?? null}
            onSelectNode={handleSelectAndFocus}
            onOpenTerminal={onOpenSession}
            onWakeSession={onWakeSession}
            onConfirmLeader={handleConfirmLeader}
            onStopReporting={handleStopReporting}
            onOpenLeaderPicker={onOpenLeaderPicker}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}
