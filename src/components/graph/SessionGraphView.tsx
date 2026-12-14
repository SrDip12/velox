import "./graph.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSessionGraph } from "../../hooks/useSessionGraph";
import { useT } from "../../i18n";
import type { AgentActivity } from "../../lib/agentActivity";
import { getErrorMessage } from "../../lib/errors";
import { buildSessionGraph } from "../../lib/sessionGraph";
import { sendLocalSessionMessage, spawnGraphWorker } from "../../lib/sessionGraphApi";
import { buildDevGraphPreviewOverride } from "../../lib/sessionGraphMock";
import {
  EMPTY_GRAPH_FILTERS,
  filterGraphNodeIds,
  findDirectionalNeighbor,
  hasActiveGraphFilters,
  type GraphFilters,
  type NavDirection,
} from "../../lib/sessionGraphQuery";
import { countUnreadByNode } from "../../lib/sessionGraphVisual";
import { veloxApi } from "../../lib/tauri";
import type { ColorMode } from "../../themes/types";
import type {
  AgentPreset,
  LeaderSource,
  SessionRecord,
  WorkspaceConfig,
} from "../../types/ipc";
import { ActivityFeedPanel } from "./ActivityFeedPanel";
import {
  ConstellationCanvas,
  type ConstellationCanvasHandle,
} from "./ConstellationCanvas";
import { GraphSearchBar } from "./GraphSearchBar";
import { GraphToolbar } from "./GraphToolbar";
import { NodeContextMenu } from "./NodeContextMenu";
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

type SidePanelMode = "none" | "inspector" | "feed";

export interface SessionGraphViewProps {
  sessions: SessionRecord[];
  presets?: readonly AgentPreset[];
  workspaces?: WorkspaceConfig[];
  activeSessionId: string | null;
  activity: Record<string, AgentActivity | null>;
  colorMode: ColorMode;
  onOpenSession: (sessionId: string) => void;
  onOpenInSplit?: (session: SessionRecord) => void;
  onWakeSession: (sessionId: string) => void;
  onSleepSession?: (sessionId: string) => void;
  onCloseSession?: (sessionId: string) => void;
  onClose: () => void;
  onToast: (message: string, durationMs?: number) => void;
  /** Optional integration point from Lane G's LeaderPicker; crown buttons render only when set. */
  onOpenLeaderPicker?: (leaderId: string, anchor: { x: number; y: number }) => void;
}

export function SessionGraphView({
  sessions,
  presets = [],
  workspaces,
  activeSessionId,
  activity,
  colorMode,
  onOpenSession,
  onOpenInSplit,
  onWakeSession,
  onSleepSession,
  onCloseSession,
  onClose,
  onToast,
  onOpenLeaderPicker,
}: SessionGraphViewProps) {
  const t = useT();
  const canvasRef = useRef<ConstellationCanvasHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const jumpIdxRef = useRef(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sidePanel, setSidePanel] = useState<SidePanelMode>("none");
  const [dockVisible, setDockVisible] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [minimapVisible, setMinimapVisible] = useState<boolean>(loadMinimapVisible);
  const [filters, setFilters] = useState<GraphFilters>(EMPTY_GRAPH_FILTERS);
  const [contextMenu, setContextMenu] = useState<{
    sessionId: string;
    x: number;
    y: number;
  } | null>(null);
  const [focusComposerToken, setFocusComposerToken] = useState(0);
  const [openSpawnToken, setOpenSpawnToken] = useState(0);
  // Optimistic keepAwake overrides so dev mock & immediate toggles update visually right away.
  const [keepAwakeOverrides, setKeepAwakeOverrides] = useState<Record<string, boolean>>({});

  const { since, seenAt, markSeen } = useSeenMessages();

  // Reconcile optimistic keepAwake overrides whenever upstream sessions reflect the change.
  useEffect(() => {
    setKeepAwakeOverrides((prev) => {
      const entries = Object.entries(prev);
      if (entries.length === 0) return prev;
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [id, val] of entries) {
        const s = sessions.find((item) => item.id === id);
        if (s && Boolean(s.keepAwake) !== val) {
          next[id] = val;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [sessions]);

  // Dev-only preview overrides (`?graphStress=36` or `?graphEmpty=1`), tree-shaken from production.
  const devOverride = useMemo(
    () => (import.meta.env.DEV ? buildDevGraphPreviewOverride() : null),
    [],
  );

  const baseSessions = devOverride ? devOverride.sessions : sessions;

  const effectiveSessions = useMemo(() => {
    if (Object.keys(keepAwakeOverrides).length === 0) return baseSessions;
    return baseSessions.map((s) =>
      s.id in keepAwakeOverrides ? { ...s, keepAwake: keepAwakeOverrides[s.id] } : s,
    );
  }, [baseSessions, keepAwakeOverrides]);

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

  const effectiveSnapshot = devOverride ? devOverride.snapshot : snapshot;

  const graph = useMemo(
    () => buildSessionGraph(effectiveSessions, effectiveSnapshot, { workspaces }),
    [effectiveSessions, effectiveSnapshot, workspaces],
  );

  const titleById = useMemo(
    () => new Map(effectiveSessions.map((s) => [s.id, s.title])),
    [effectiveSessions],
  );

  const recentMessages = useMemo(
    () => effectiveSnapshot?.recent ?? [],
    [effectiveSnapshot?.recent],
  );

  const unreadByNode = useMemo(
    () => countUnreadByNode(recentMessages, seenAt, since),
    [recentMessages, seenAt, since],
  );

  const filtersActive = hasActiveGraphFilters(filters);
  const matchedNodeIds = useMemo(() => {
    if (!filtersActive) return null;
    return filterGraphNodeIds(graph.allNodes, filters, activity);
  }, [filtersActive, graph.allNodes, filters, activity]);

  // Reset jump index whenever filter results change.
  useEffect(() => {
    jumpIdxRef.current = 0;
  }, [filters]);

  // Mark the active or selected session as seen so its unread badge clears right away.
  useEffect(() => {
    if (activeSessionId) markSeen(activeSessionId);
  }, [activeSessionId, markSeen]);

  useEffect(() => {
    if (selectedId) markSeen(selectedId);
  }, [selectedId, markSeen]);

  const handleSelectNode = useCallback((sessionId: string | null) => {
    setContextMenu(null);
    setSelectedId(sessionId);
    if (sessionId) {
      setSidePanel("inspector");
    } else {
      setSidePanel((prev) => (prev === "inspector" ? "none" : prev));
    }
  }, []);

  const handleOpenSession = useCallback(
    (sessionId: string) => {
      markSeen(sessionId);
      onOpenSession(sessionId);
    },
    [markSeen, onOpenSession],
  );

  const handleSelectAndFocus = useCallback((sessionId: string) => {
    setContextMenu(null);
    setSelectedId(sessionId);
    setSidePanel("inspector");
    canvasRef.current?.focusNode(sessionId);
  }, []);

  const handleFocusFromFeed = useCallback((sessionId: string) => {
    setSelectedId(sessionId);
    canvasRef.current?.focusNode(sessionId);
  }, []);

  const handleToggleFeed = useCallback(() => {
    setContextMenu(null);
    setSidePanel((prev) => (prev === "feed" ? "none" : "feed"));
  }, []);

  const handleJumpNextMatch = useCallback(() => {
    const orderedMatches = matchedNodeIds
      ? graph.allNodes.filter((n) => matchedNodeIds.has(n.id))
      : graph.nodes;
    if (orderedMatches.length === 0) return;
    const target = orderedMatches[jumpIdxRef.current % orderedMatches.length];
    jumpIdxRef.current = (jumpIdxRef.current + 1) % orderedMatches.length;
    setSelectedId(target.id);
    setSidePanel("inspector");
    if (!target.standalone) {
      canvasRef.current?.focusNode(target.id);
    }
  }, [matchedNodeIds, graph.allNodes, graph.nodes]);

  const handleOpenContextMenu = useCallback((sessionId: string, x: number, y: number) => {
    setSelectedId(sessionId);
    setContextMenu({ sessionId, x, y });
  }, []);

  const handleRequestMessage = useCallback((sessionId: string) => {
    setContextMenu(null);
    setSelectedId(sessionId);
    setSidePanel("inspector");
    setFocusComposerToken((n) => n + 1);
  }, []);

  const handleRequestSpawnWorker = useCallback((leaderId: string) => {
    setContextMenu(null);
    setSelectedId(leaderId);
    setSidePanel("inspector");
    setOpenSpawnToken((n) => n + 1);
  }, []);

  // Clear selection / context menu if the selected session disappears.
  useEffect(() => {
    if (selectedId && !graph.allNodes.some((n) => n.id === selectedId)) {
      setSelectedId(null);
      setSidePanel((prev) => (prev === "inspector" ? "none" : prev));
    }
    if (contextMenu && !graph.allNodes.some((n) => n.id === contextMenu.sessionId)) {
      setContextMenu(null);
    }
  }, [selectedId, contextMenu, graph.allNodes]);

  // Keyboard navigation: Arrows navigate spatially, Enter opens, M opens composer, / searches, Esc closes.
  useEffect(() => {
    const ARROW_DIR: Record<string, NavDirection> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowLeft: "left",
      ArrowRight: "right",
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const dir = ARROW_DIR[e.key];
      if (dir) {
        const candidates = matchedNodeIds
          ? graph.nodes.filter((n) => matchedNodeIds.has(n.id))
          : graph.nodes;
        const pool = candidates.length > 0 ? candidates : graph.nodes;
        if (pool.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const nextId = findDirectionalNeighbor(pool, selectedId, dir);
        if (nextId) {
          setSelectedId(nextId);
          canvasRef.current?.focusNode(nextId);
        }
        return;
      }

      if (e.key === "Enter" && selectedId) {
        e.preventDefault();
        e.stopPropagation();
        handleOpenSession(selectedId);
        return;
      }

      if (e.key === "m" || e.key === "M") {
        const targetId = selectedId ?? graph.nodes[0]?.id ?? graph.allNodes[0]?.id ?? null;
        if (!targetId) return;
        e.preventDefault();
        e.stopPropagation();
        handleRequestMessage(targetId);
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        e.stopPropagation();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    onClose,
    graph.nodes,
    graph.allNodes,
    matchedNodeIds,
    selectedId,
    handleOpenSession,
    handleRequestMessage,
  ]);

  const handleFitView = useCallback(() => {
    canvasRef.current?.fitView();
  }, []);

  const handleResetFilters = useCallback(() => {
    setFilters(EMPTY_GRAPH_FILTERS);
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

  const handleToggleKeepAwake = useCallback(
    async (sessionId: string, nextKeepAwake: boolean) => {
      setKeepAwakeOverrides((prev) => ({ ...prev, [sessionId]: nextKeepAwake }));
      try {
        await veloxApi.setSessionKeepAwake(sessionId, nextKeepAwake);
        const title = titleById.get(sessionId) ?? sessionId.slice(0, 8);
        onToast(
          t(
            nextKeepAwake
              ? "graph.u.toast.keepAwakeEnabled"
              : "graph.u.toast.keepAwakeDisabled",
            { title },
          ),
          2400,
        );
      } catch (err) {
        setKeepAwakeOverrides((prev) => {
          const copy = { ...prev };
          delete copy[sessionId];
          return copy;
        });
        onToast(getErrorMessage(err, "Could not update always-awake setting"), 4000);
      }
    },
    [titleById, onToast, t],
  );

  const handleSleepSession = useCallback(
    (sessionId: string) => {
      if (!onSleepSession) return;
      onSleepSession(sessionId);
      const title = titleById.get(sessionId) ?? sessionId.slice(0, 8);
      onToast(t("graph.u.toast.slept", { title }), 2200);
    },
    [onSleepSession, titleById, onToast, t],
  );

  const handleSendMessage = useCallback(
    async ({
      toSessionId,
      text,
      fromSessionId,
    }: {
      toSessionId: string;
      text: string;
      fromSessionId: string | null;
    }): Promise<boolean> => {
      const receipt = await sendLocalSessionMessage({
        toSessionId,
        text,
        fromSessionId,
      });
      const title = receipt.toTitle || titleById.get(toSessionId) || toSessionId.slice(0, 8);
      onToast(
        t(
          receipt.status === "queued" || receipt.wokeUp
            ? "graph.u.composer.queued"
            : "graph.u.composer.sent",
          { title },
        ),
        2600,
      );
      return true;
    },
    [titleById, onToast, t],
  );

  const handleSpawnWorker = useCallback(
    async ({
      leaderSessionId,
      task,
      preset,
      branch,
    }: {
      leaderSessionId: string;
      task: string;
      preset: string | null;
      branch: string | null;
    }): Promise<boolean> => {
      const res = await spawnGraphWorker({
        leaderSessionId,
        task,
        preset,
        branch,
      });
      onToast(
        res.status === "approved"
          ? t("graph.u.spawn.approvedToast", { title: res.title })
          : t("graph.u.spawn.pendingToast", { branch: res.branch }),
        3600,
      );
      return true;
    },
    [onToast, t],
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

  const contextMenuNode = useMemo(
    () =>
      contextMenu ? (graph.allNodes.find((n) => n.id === contextMenu.sessionId) ?? null) : null,
    [contextMenu, graph.allNodes],
  );

  const hasHistory =
    (effectiveSnapshot?.links.length ?? 0) > 0 || (effectiveSnapshot?.recent.length ?? 0) > 0;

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
        feedOpen={sidePanel === "feed"}
        dockVisible={dockVisible}
        hasHistory={hasHistory}
        onFitView={handleFitView}
        onToggleMinimap={toggleMinimap}
        onToggleFeed={handleToggleFeed}
        onToggleDock={() => setDockVisible((v) => !v)}
        onClearHistory={handleClearHistory}
        onClose={onClose}
      />

      {graph.allNodes.length > 0 && (
        <GraphSearchBar
          inputRef={searchInputRef}
          filters={filters}
          allNodes={graph.allNodes}
          matchedCount={matchedNodeIds ? matchedNodeIds.size : graph.allNodes.length}
          onChange={setFilters}
          onJumpNextMatch={handleJumpNextMatch}
        />
      )}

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
                matchedNodeIds={matchedNodeIds}
                onResetFilters={handleResetFilters}
                onSelectNode={handleSelectNode}
                onOpenSession={handleOpenSession}
                onNodeContextMenu={handleOpenContextMenu}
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
                  matchedNodeIds={matchedNodeIds}
                  onToggleCollapse={() => setDockCollapsed((v) => !v)}
                  onSelectSession={handleSelectNode}
                  onOpenSession={handleOpenSession}
                  onContextMenuSession={handleOpenContextMenu}
                  onOpenLeaderPicker={onOpenLeaderPicker}
                />
              )}
            </>
          )}
        </div>

        {sidePanel === "inspector" && selectedNode && (
          <NodeInspectorPanel
            node={selectedNode}
            allNodes={graph.allNodes}
            sessions={effectiveSessions}
            presets={presets}
            recentMessages={recentMessages}
            activity={activity[selectedNode.id] ?? null}
            focusComposerToken={focusComposerToken}
            openSpawnToken={openSpawnToken}
            onSelectNode={handleSelectAndFocus}
            onOpenTerminal={handleOpenSession}
            onOpenInSplit={onOpenInSplit}
            onWakeSession={onWakeSession}
            onSleepSession={onSleepSession ? handleSleepSession : undefined}
            onToggleKeepAwake={handleToggleKeepAwake}
            onSendMessage={handleSendMessage}
            onSpawnWorker={handleSpawnWorker}
            onCloseSession={onCloseSession}
            onConfirmLeader={handleConfirmLeader}
            onStopReporting={handleStopReporting}
            onOpenLeaderPicker={onOpenLeaderPicker}
            onClose={() => {
              setSelectedId(null);
              setSidePanel("none");
            }}
          />
        )}

        {sidePanel === "feed" && (
          <ActivityFeedPanel
            messages={recentMessages}
            allNodes={graph.allNodes}
            onFocusNode={handleFocusFromFeed}
            onClose={() => setSidePanel("none")}
          />
        )}
      </div>

      {contextMenu && contextMenuNode && (
        <NodeContextMenu
          node={contextMenuNode}
          allNodes={graph.allNodes}
          position={{ x: contextMenu.x, y: contextMenu.y }}
          onOpenTerminal={handleOpenSession}
          onOpenInSplit={onOpenInSplit}
          onSendMessage={handleRequestMessage}
          onOpenLeaderPicker={onOpenLeaderPicker}
          onAssignLeader={handleConfirmLeader}
          onStopReporting={handleStopReporting}
          onToggleKeepAwake={handleToggleKeepAwake}
          onSleepSession={onSleepSession ? handleSleepSession : undefined}
          onWakeSession={onWakeSession}
          onSpawnWorker={handleRequestSpawnWorker}
          onCloseSession={onCloseSession}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
