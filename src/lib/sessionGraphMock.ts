/* Dev-only browser preview data for the session graph (used by createDevMockApi in tauri.ts).
 * Simulates a small team: pinned and inferred leaders, message history, and live traffic
 * (a fake message every few seconds while something listens), so the graph view can be
 * built and checked in `pnpm dev` without the Rust backend. */
import type {
  LocalMessageEvent,
  SessionGraphLink,
  SessionGraphMessage,
  SessionGraphNode,
  SessionGraphSnapshot,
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
