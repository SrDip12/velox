/* Dev-only browser preview data for the session graph (used by createDevMockApi in tauri.ts).
 * Simulates a small team: pinned and inferred leaders, message history, and live traffic
 * (a fake message every few seconds while something listens), so the graph view can be
 * built and checked in `pnpm dev` without the Rust backend. */
import type {
  AgentKind,
  LocalMessageEvent,
  SessionGraphLink,
  SessionGraphMessage,
  SessionGraphNode,
  SessionGraphSnapshot,
  SessionRecord,
  SessionStatus,
} from "../types/ipc";
import {
  registerGraphMockOrchestration,
  type LocalMessageReceipt,
  type SpawnGraphWorkerResult,
} from "./sessionGraphApi.ts";

interface MockSessionRef {
  id: string;
  title: string;
}

type Unlisten = () => void;

const TRAFFIC_INTERVAL_MS = 3500;
const DELIVERY_DELAY_MS = 700;
const MAX_RECENT = 100;

const SAMPLE_TEXTS = [
  "Lee tu brief y arranca con la rama nueva",
  "Listo: build verde, 3 commits, reporte escrito",
  "¿Puedes revisar el diff de hub.rs?",
  "Tests de layout pasando (12/12)",
  "Bloqueado: necesito decidir el nombre del comando",
  "Mergeado en integrate, sigue con la parte 2",
];

function minutesAgo(min: number): string {
  return new Date(Date.now() - min * 60_000).toISOString();
}

export function createMockSessionGraph(getSessions: () => MockSessionRef[]) {
  // Pinned choices: sessionId -> leaderId (null = pinned "no leader").
  const explicit = new Map<string, string | null>([
    ["demo-agy", "demo-claude"],
    // Extra stress-mode teams (filtered out automatically unless `?stress=1` is active).
    ["stress-1", "stress-0"],
    ["stress-2", "stress-0"],
    ["stress-3", "stress-0"],
    ["stress-5", "stress-4"],
    ["stress-6", "stress-4"],
  ]);
  // What the backend would infer from traffic in this demo.
  const inferred: Record<string, string> = {
    "demo-codex": "demo-claude",
    "demo-opencode": "demo-agy",
    "stress-7": "stress-4",
  };

  let links: SessionGraphLink[] = [
    link("demo-claude", "demo-agy", 6, 0, 95, 4, "Integra la rama de UI cuando pase el build"),
    link("demo-agy", "demo-claude", 4, 0, 90, 6, "Listo: build verde, reporte en REPORTE-F.md"),
    link("demo-claude", "demo-codex", 3, 1, 80, 12, "Revisa el clippy de pty/manager.rs"),
    link("demo-codex", "demo-claude", 2, 0, 75, 15, "Clippy limpio, sin warnings nuevos"),
    link("demo-agy", "demo-opencode", 5, 0, 60, 2, "Ajusta los tokens del badge de líder"),
    link("demo-opencode", "demo-agy", 3, 0, 58, 3, "Tokens listos, mira el screenshot"),
    link("stress-0", "stress-1", 8, 0, 40, 1, "Resume el capítulo 3 y valida referencias APA"),
    link("stress-1", "stress-0", 5, 0, 38, 2, "Resumen listo, faltan 2 citas de 2025"),
    link("stress-0", "stress-2", 4, 1, 35, 3, "Corrige las citas APA en sección 3.2"),
    link("stress-4", "stress-5", 7, 0, 50, 2, "Expone endpoint de pagos con idempotency-key"),
    link("stress-5", "stress-4", 6, 0, 48, 3, "Listo en staging, tests e2e pasando"),
    link("stress-4", "stress-6", 2, 0, 25, 5, "Corre suite e2e del formulario de patentes"),
  ];
  let recent: SessionGraphMessage[] = [
    ...links.map((l, i) => ({
      id: `mock-recent-${i}`,
      fromSessionId: l.fromSessionId,
      toSessionId: l.toSessionId,
      status: l.failed > 0 && i % 2 === 0 ? ("failed" as const) : ("delivered" as const),
      preview: l.lastPreview,
      at: l.lastAt,
    })),
    {
      id: "mock-recent-extra-1",
      fromSessionId: "demo-claude",
      toSessionId: "demo-agy",
      status: "delivered" as const,
      preview: "Confirma que los anillos de estado y keepAwake se ven bien en modo claro",
      at: minutesAgo(9),
    },
    {
      id: "mock-recent-extra-2",
      fromSessionId: "demo-agy",
      toSessionId: "demo-claude",
      status: "delivered" as const,
      preview: "Verificado en oscuro y claro, cero warnings en tsc",
      at: minutesAgo(14),
    },
  ].sort((a, b) => b.at.localeCompare(a.at));

  const graphListeners = new Set<(s: SessionGraphSnapshot) => void>();
  const messageListeners = new Set<(e: LocalMessageEvent) => void>();
  let trafficTimer: ReturnType<typeof setInterval> | undefined;

  function link(
    from: string,
    to: string,
    delivered: number,
    failed: number,
    firstMin: number,
    lastMin: number,
    lastPreview: string,
  ): SessionGraphLink {
    return {
      fromSessionId: from,
      toSessionId: to,
      delivered,
      failed,
      firstAt: minutesAgo(firstMin),
      lastAt: minutesAgo(lastMin),
      lastPreview,
    };
  }

  function sessionIds(): Set<string> {
    return new Set(getSessions().map((s) => s.id));
  }

  function effectiveLeaders(): Map<string, { leaderId: string; source: "explicit" | "inferred" }> {
    const ids = sessionIds();
    const out = new Map<string, { leaderId: string; source: "explicit" | "inferred" }>();
    for (const [id, leader] of explicit) {
      if (leader && ids.has(id) && ids.has(leader)) out.set(id, { leaderId: leader, source: "explicit" });
    }
    for (const [id, leader] of Object.entries(inferred)) {
      if (explicit.has(id) || !ids.has(id) || !ids.has(leader)) continue;
      if (wouldCycle(out, id, leader)) continue;
      out.set(id, { leaderId: leader, source: "inferred" });
    }
    return out;
  }

  function wouldCycle(
    parents: Map<string, { leaderId: string }>,
    sessionId: string,
    leaderId: string,
  ): boolean {
    let cur: string | undefined = leaderId;
    const seen = new Set<string>();
    while (cur && !seen.has(cur)) {
      if (cur === sessionId) return true;
      seen.add(cur);
      cur = parents.get(cur)?.leaderId;
    }
    return false;
  }

  function snapshot(): SessionGraphSnapshot {
    const ids = sessionIds();
    const leaders = effectiveLeaders();
    const nodes: SessionGraphNode[] = getSessions().map((s) => {
      const eff = leaders.get(s.id);
      return {
        sessionId: s.id,
        leaderId: eff?.leaderId ?? null,
        leaderSource: eff?.source ?? null,
        independent: explicit.has(s.id) && explicit.get(s.id) === null,
      };
    });
    return {
      nodes,
      links: links.filter((l) => ids.has(l.fromSessionId) && ids.has(l.toSessionId)),
      recent: recent.filter((m) => ids.has(m.fromSessionId) && ids.has(m.toSessionId)),
      updatedAt: new Date().toISOString(),
    };
  }

  function emitGraph(): void {
    const snap = snapshot();
    for (const cb of graphListeners) cb(snap);
  }

  function titleOf(id: string): string {
    return getSessions().find((s) => s.id === id)?.title ?? id.slice(0, 8);
  }

  function simulateMessage(): void {
    const ids = sessionIds();
    const candidates = links.filter((l) => ids.has(l.fromSessionId) && ids.has(l.toSessionId));
    if (candidates.length === 0) return;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    const id = `mock-msg-${Date.now()}`;
    const preview = SAMPLE_TEXTS[Math.floor(Math.random() * SAMPLE_TEXTS.length)];
    const failed = Math.random() < 0.08;
    const base: LocalMessageEvent = {
      id,
      fromSessionId: pick.fromSessionId,
      fromTitle: titleOf(pick.fromSessionId),
      toSessionId: pick.toSessionId,
      toTitle: titleOf(pick.toSessionId),
      status: "queued",
      wokeUp: false,
      preview,
      timestamp: new Date().toISOString(),
    };
    for (const cb of messageListeners) cb(base);
    setTimeout(() => {
      const at = new Date().toISOString();
      const status: SessionGraphMessage["status"] = failed ? "failed" : "delivered";
      for (const cb of messageListeners) cb({ ...base, status, timestamp: at });
      links = links.map((l) =>
        l === pick
          ? {
              ...l,
              delivered: l.delivered + (failed ? 0 : 1),
              failed: l.failed + (failed ? 1 : 0),
              lastAt: at,
              lastPreview: preview,
            }
          : l,
      );
      recent = [
        { id, fromSessionId: pick.fromSessionId, toSessionId: pick.toSessionId, status, preview, at },
        ...recent,
      ].slice(0, MAX_RECENT);
      emitGraph();
    }, DELIVERY_DELAY_MS);
  }

  // Fake traffic only while the graph view listens, so the rest of the dev UI stays quiet.
  function syncTrafficTimer(): void {
    const listening = graphListeners.size > 0;
    if (listening && trafficTimer === undefined) {
      trafficTimer = setInterval(simulateMessage, TRAFFIC_INTERVAL_MS);
    } else if (!listening && trafficTimer !== undefined) {
      clearInterval(trafficTimer);
      trafficTimer = undefined;
    }
  }

  // Register live dev-mode handlers for graph message composer & worker spawn.
  registerGraphMockOrchestration({
    sendLocalSessionMessage: async ({
      toSessionId,
      text,
      fromSessionId,
    }): Promise<LocalMessageReceipt> => {
      const trimmed = text.trim();
      if (!trimmed) throw new Error("Message cannot be empty");
      const ids = sessionIds();
      if (!ids.has(toSessionId)) throw new Error(`Unknown session: ${toSessionId}`);
      if (fromSessionId && fromSessionId === toSessionId) {
        throw new Error("Cannot send a message to the same session");
      }
      const messageId = `mock-ui-${Date.now()}`;
      const fromId = fromSessionId && ids.has(fromSessionId) ? fromSessionId : "";
      const fromTitle = fromId ? titleOf(fromId) : "You";
      const toTitle = titleOf(toSessionId);
      const preview = trimmed.slice(0, 140);
      const nowIso = new Date().toISOString();

      const queuedEvent: LocalMessageEvent = {
        id: messageId,
        fromSessionId: fromId,
        fromTitle,
        toSessionId,
        toTitle,
        status: "queued",
        wokeUp: false,
        preview,
        timestamp: nowIso,
      };
      for (const cb of messageListeners) cb(queuedEvent);

      setTimeout(() => {
        const at = new Date().toISOString();
        for (const cb of messageListeners) {
          cb({ ...queuedEvent, status: "delivered", timestamp: at });
        }
        if (fromId) {
          const existing = links.find(
            (l) => l.fromSessionId === fromId && l.toSessionId === toSessionId,
          );
          if (existing) {
            links = links.map((l) =>
              l === existing
                ? { ...l, delivered: l.delivered + 1, lastAt: at, lastPreview: preview }
                : l,
            );
          } else {
            links = [
              ...links,
              {
                fromSessionId: fromId,
                toSessionId,
                delivered: 1,
                failed: 0,
                firstAt: at,
                lastAt: at,
                lastPreview: preview,
              },
            ];
          }
          recent = [
            {
              id: messageId,
              fromSessionId: fromId,
              toSessionId,
              status: "delivered" as const,
              preview,
              at,
            },
            ...recent,
          ].slice(0, MAX_RECENT);
          emitGraph();
        }
      }, 280);

      return {
        messageId,
        fromSessionId: fromId || null,
        fromTitle,
        toSessionId,
        toTitle,
        status: "delivered",
        wokeUp: false,
        detail: null,
      };
    },
    spawnGraphWorker: async ({
      leaderSessionId,
      task,
      branch,
      title,
    }): Promise<SpawnGraphWorkerResult> => {
      const trimmed = task.trim();
      if (!trimmed) throw new Error("Task cannot be empty");
      if (!sessionIds().has(leaderSessionId)) {
        throw new Error(`Unknown leader session: ${leaderSessionId}`);
      }
      const slug =
        branch?.trim() ||
        `velox/${
          trimmed
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
            .slice(0, 28) || "worker"
        }`;
      return {
        requestId: `mock-spawn-${Date.now()}`,
        status: "pending",
        sessionId: null,
        title: title?.trim() || slug.replace(/^velox\//, ""),
        branch: slug,
        worktreePath: null,
      };
    },
  });

  return {
    getSessionGraph: async (): Promise<SessionGraphSnapshot> => snapshot(),
    setSessionLeader: async (
      sessionId: string,
      leaderId: string | null,
    ): Promise<SessionGraphSnapshot> => {
      const ids = sessionIds();
      if (!ids.has(sessionId)) throw new Error(`Unknown session: ${sessionId}`);
      if (leaderId !== null) {
        if (!ids.has(leaderId)) throw new Error(`Unknown session: ${leaderId}`);
        if (leaderId === sessionId) throw new Error("A session cannot lead itself");
        const pinned = new Map<string, { leaderId: string }>();
        for (const [id, l] of explicit) if (l) pinned.set(id, { leaderId: l });
        pinned.delete(sessionId);
        if (wouldCycle(pinned, sessionId, leaderId)) {
          throw new Error(`"${titleOf(leaderId)}" already reports to "${titleOf(sessionId)}"`);
        }
      }
      explicit.set(sessionId, leaderId);
      emitGraph();
      return snapshot();
    },
    resetSessionLeader: async (sessionId: string): Promise<SessionGraphSnapshot> => {
      explicit.delete(sessionId);
      emitGraph();
      return snapshot();
    },
    clearSessionGraphHistory: async (): Promise<SessionGraphSnapshot> => {
      links = [];
      recent = [];
      emitGraph();
      return snapshot();
    },
    onSessionGraphUpdated: async (cb: (s: SessionGraphSnapshot) => void): Promise<Unlisten> => {
      graphListeners.add(cb);
      syncTrafficTimer();
      return () => {
        graphListeners.delete(cb);
        syncTrafficTimer();
      };
    },
    onTeamLocalMessage: async (cb: (e: LocalMessageEvent) => void): Promise<Unlisten> => {
      messageListeners.add(cb);
      syncTrafficTimer();
      return () => {
        messageListeners.delete(cb);
        syncTrafficTimer();
      };
    },
  };
}

/**
 * Dev-only preview generator for `?graphStress=36` and `?graphEmpty=1` URL modes.
 * Lets us verify 30+ session layout, rendering perf, and empty state directly in `pnpm dev`
 * without touching shared mock files. Tree-shaken from production builds.
 */
export function buildDevGraphPreviewOverride(): {
  mode: "stress" | "empty";
  sessions: SessionRecord[];
  snapshot: SessionGraphSnapshot;
} | null {
  if (typeof window === "undefined") return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    return null;
  }

  if (params.has("graphEmpty")) {
    const now = new Date().toISOString();
    const soloSessions: SessionRecord[] = [
      {
        id: "empty-1",
        title: "velox-ui",
        agentKind: "claude",
        activeAgent: "claude",
        presetId: "claude-default",
        profile: "personal",
        cwd: "C:\\Users\\dev\\Projects\\velox",
        status: "running",
        agentSessionId: null,
        pid: 1001,
        memoryMb: 120,
        createdAt: now,
        lastActiveAt: now,
        exitCode: null,
        shared: false,
      },
      {
        id: "empty-2",
        title: "api-gateway",
        agentKind: "agy",
        activeAgent: "agy",
        presetId: "agy-default",
        profile: "trabajo",
        cwd: "C:\\Users\\dev\\Projects\\api-gateway",
        status: "running",
        agentSessionId: null,
        pid: 1002,
        memoryMb: 96,
        createdAt: now,
        lastActiveAt: now,
        exitCode: null,
        shared: false,
      },
      {
        id: "empty-3",
        title: "billing-refactor",
        agentKind: "codex",
        activeAgent: "codex",
        presetId: "codex-default",
        profile: null,
        cwd: "C:\\Users\\dev\\Projects\\billing",
        status: "sleeping",
        agentSessionId: null,
        pid: null,
        memoryMb: 0,
        createdAt: now,
        lastActiveAt: now,
        exitCode: null,
        shared: false,
      },
    ];
    return {
      mode: "empty",
      sessions: soloSessions,
      snapshot: { nodes: [], links: [], recent: [], updatedAt: now },
    };
  }

  const rawStress = params.get("graphStress");
  if (rawStress === null) return null;
  const parsed = Number.parseInt(rawStress, 10);
  const totalSessions = Number.isFinite(parsed) && parsed >= 10 ? Math.min(60, parsed) : 36;

  const now = new Date().toISOString();
  const agents: AgentKind[] = ["claude", "agy", "codex", "opencode"];
  const workspaces = ["velox-core", "api-gateway", "mobile-pwa", "billing-engine", "design-system"];
  const statuses: SessionStatus[] = ["running", "running", "running", "idle", "blocked", "starting", "sleeping"];

  const sessions: SessionRecord[] = [];
  const nodes: SessionGraphNode[] = [];
  const links: SessionGraphLink[] = [];
  const recent: SessionGraphMessage[] = [];

  const dockCount = 4;
  const teamSessionsCount = Math.max(6, totalSessions - dockCount);
  const teamCount = 5;
  const perTeam = Math.floor(teamSessionsCount / teamCount);

  let seq = 0;
  for (let tIdx = 0; tIdx < teamCount; tIdx++) {
    const ws = workspaces[tIdx % workspaces.length];
    const teamSize = tIdx === teamCount - 1 ? teamSessionsCount - seq : perTeam;
    const leaderId = `gs-${tIdx}-leader`;
    seq += 1;
    sessions.push({
      id: leaderId,
      title: `${ws} líder`,
      agentKind: agents[tIdx % agents.length],
      activeAgent: agents[tIdx % agents.length],
      presetId: `${agents[tIdx % agents.length]}-default`,
      profile: "trabajo",
      cwd: `C:\\Users\\dev\\Projects\\${ws}`,
      status: "running",
      agentSessionId: null,
      pid: 40000 + seq,
      memoryMb: 140,
      createdAt: now,
      lastActiveAt: now,
      exitCode: null,
      shared: false,
      keepAwake: tIdx % 2 === 0,
      worktree: {
        repoRoot: `C:\\Users\\dev\\Projects\\${ws}`,
        path: `C:\\Users\\dev\\wt\\${ws}-main`,
        branch: `feat/ronda5-${ws}`,
        baseBranch: "main",
      },
    });
    nodes.push({ sessionId: leaderId, leaderId: null, leaderSource: null, independent: false });

    let subLeaderId: string | null = null;
    for (let m = 1; m < teamSize; m++) {
      seq += 1;
      const id = `gs-${tIdx}-w${m}`;
      const kind = agents[(tIdx + m) % agents.length];
      const st = statuses[(tIdx * 3 + m) % statuses.length];
      const parentId = subLeaderId && m >= teamSize - 2 && teamSize >= 6 ? subLeaderId : leaderId;
      if (m === 1 && teamSize >= 6) subLeaderId = id;

      sessions.push({
        id,
        title: `${ws} #${m}`,
        agentKind: kind,
        activeAgent: kind,
        presetId: `${kind}-default`,
        profile: null,
        cwd: `C:\\Users\\dev\\Projects\\${ws}`,
        status: st,
        agentSessionId: null,
        pid: st === "sleeping" ? null : 40000 + seq,
        memoryMb: st === "sleeping" ? 0 : 72 + ((seq * 19) % 110),
        createdAt: now,
        lastActiveAt: now,
        exitCode: null,
        shared: false,
        keepAwake: m === 1 && tIdx < 3,
        worktree:
          m % 2 === 1
            ? {
                repoRoot: `C:\\Users\\dev\\Projects\\${ws}`,
                path: `C:\\Users\\dev\\wt\\${id}`,
                branch: `feat/${ws}-task-${m}`,
                baseBranch: "main",
              }
            : null,
      });
      nodes.push({
        sessionId: id,
        leaderId: parentId,
        leaderSource: m % 3 === 0 ? "inferred" : "explicit",
        independent: false,
      });

      const delivered = 2 + ((tIdx + m) % 7);
      const preview = SAMPLE_TEXTS[(tIdx + m) % SAMPLE_TEXTS.length];
      const at = minutesAgo(1 + ((tIdx * 5 + m * 2) % 24));
      links.push({
        fromSessionId: parentId,
        toSessionId: id,
        delivered,
        failed: m === 4 ? 1 : 0,
        firstAt: minutesAgo(45),
        lastAt: at,
        lastPreview: preview,
      });
      recent.push({
        id: `gs-msg-${tIdx}-${m}`,
        fromSessionId: parentId,
        toSessionId: id,
        status: m === 4 ? "failed" : "delivered",
        preview,
        at,
      });
    }
  }

  for (let d = 0; d < dockCount; d++) {
    const kind = agents[d % agents.length];
    const ws = workspaces[(d + 2) % workspaces.length];
    sessions.push({
      id: `gs-dock-${d}`,
      title: `solo-${ws}-${d + 1}`,
      agentKind: kind,
      activeAgent: kind,
      presetId: `${kind}-default`,
      profile: null,
      cwd: `C:\\Users\\dev\\Projects\\${ws}`,
      status: d % 2 === 0 ? "sleeping" : "idle",
      agentSessionId: null,
      pid: d % 2 === 0 ? null : 49000 + d,
      memoryMb: d % 2 === 0 ? 0 : 64,
      createdAt: now,
      lastActiveAt: now,
      exitCode: null,
      shared: false,
    });
  }

  recent.sort((a, b) => b.at.localeCompare(a.at));
  return {
    mode: "stress",
    sessions,
    snapshot: { nodes, links, recent, updatedAt: now },
  };
}
