/**
 * Pure helpers for Hito 2 graph orchestration: node search/filtering,
 * cycle-safe leader assignment candidates, and directional keyboard navigation.
 * Kept free of React so `node --test` covers every branch.
 */
import type { AgentKind } from "../types/ipc";
import type { AgentActivity } from "./agentActivity";
import type { GraphNodeModel } from "./sessionGraph";
import { resolveNodeVisualState } from "./sessionGraphVisual.ts";

export type GraphStateFilter =
  | "all"
  | "working"
  | "waiting"
  | "needsYou"
  | "sleeping"
  | "keepAwake";

export interface GraphFilters {
  query: string;
  workspace: string;
  agent: AgentKind | "";
  state: GraphStateFilter;
}

export const EMPTY_GRAPH_FILTERS: GraphFilters = {
  query: "",
  workspace: "",
  agent: "",
  state: "all",
};

export function hasActiveGraphFilters(filters: GraphFilters): boolean {
  return (
    filters.query.trim().length > 0 ||
    filters.workspace.length > 0 ||
    filters.agent.length > 0 ||
    filters.state !== "all"
  );
}

/** True when a node satisfies the search query and active workspace/agent/state filters. */
export function matchGraphNode(
  node: GraphNodeModel,
  filters: GraphFilters,
  activity: AgentActivity | null,
): boolean {
  const { session } = node;
  const kind = session.activeAgent ?? session.agentKind;

  if (filters.workspace && node.workspaceName !== filters.workspace) {
    return false;
  }
  if (filters.agent && kind !== filters.agent) {
    return false;
  }
  if (filters.state !== "all") {
    const visual = resolveNodeVisualState({
      status: session.status,
      exitCode: session.exitCode,
      activity,
    });
    switch (filters.state) {
      case "working":
        if (visual !== "working" && visual !== "starting") return false;
        break;
      case "waiting":
        if (visual !== "waiting") return false;
        break;
      case "needsYou":
        if (visual !== "needsYou") return false;
        break;
      case "sleeping":
        if (visual !== "sleeping" && visual !== "exited" && visual !== "error") return false;
        break;
      case "keepAwake":
        if (!session.keepAwake) return false;
        break;
    }
  }

  const q = filters.query.trim().toLowerCase();
  if (q.length > 0) {
    const branch = session.worktree?.branch ?? "";
    const haystack = `${session.title}\0${node.workspaceName}\0${branch}\0${kind}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  return true;
}

/** Returns the set of node ids matching `filters`. */
export function filterGraphNodeIds(
  nodes: readonly GraphNodeModel[],
  filters: GraphFilters,
  activityById: Readonly<Record<string, AgentActivity | null>>,
): Set<string> {
  const matched = new Set<string>();
  for (const node of nodes) {
    if (matchGraphNode(node, filters, activityById[node.id] ?? null)) {
      matched.add(node.id);
    }
  }
  return matched;
}

/**
 * Returns sessions that `sessionId` can safely report to (excludes itself, exited sessions,
 * its current leader, and any descendant that would introduce a cycle).
 */
export function getAssignableLeaders(
  sessionId: string,
  allNodes: readonly GraphNodeModel[],
): GraphNodeModel[] {
  const byId = new Map(allNodes.map((n) => [n.id, n]));
  const currentLeaderId = byId.get(sessionId)?.leaderId ?? null;

  // Collect all descendants of `sessionId` so assigning to one cannot create a cycle.
  const descendants = new Set<string>();
  const stack = [...(byId.get(sessionId)?.vassalIds ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (descendants.has(id)) continue;
    descendants.add(id);
    const child = byId.get(id);
    if (child) {
      for (const vid of child.vassalIds) stack.push(vid);
    }
  }

  return allNodes.filter(
    (n) =>
      n.id !== sessionId &&
      n.id !== currentLeaderId &&
      n.session.status !== "exited" &&
      !descendants.has(n.id),
  );
}

export type NavDirection = "up" | "down" | "left" | "right";

const DIR_VECTOR: Record<NavDirection, { x: number; y: number }> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * Spatial keyboard navigation between graph nodes.
 * Picks the closest neighbor in the requested direction, preferring nodes aligned along the
 * directional axis (within ~60°) before falling back to the wider forward half-plane.
 */
export function findDirectionalNeighbor(
  nodes: readonly Pick<GraphNodeModel, "id" | "role" | "position">[],
  currentId: string | null,
  direction: NavDirection,
): string | null {
  if (nodes.length === 0) return null;
  if (!currentId) {
    const leader = nodes.find((n) => n.role === "leader");
    return (leader ?? nodes[0]).id;
  }

  const origin = nodes.find((n) => n.id === currentId);
  if (!origin) {
    const leader = nodes.find((n) => n.role === "leader");
    return (leader ?? nodes[0]).id;
  }

  const dir = DIR_VECTOR[direction];
  let bestAlignedId: string | null = null;
  let bestAlignedScore = Number.POSITIVE_INFINITY;
  let bestFallbackId: string | null = null;
  let bestFallbackScore = Number.POSITIVE_INFINITY;

  for (const node of nodes) {
    if (node.id === currentId) continue;
    const dx = node.position.x - origin.position.x;
    const dy = node.position.y - origin.position.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) continue;

    const along = dx * dir.x + dy * dir.y;
    if (along <= 1) continue; // strictly behind or orthogonal

    const perp = Math.abs(dx * -dir.y + dy * dir.x);
    const cosAngle = along / dist;
    const score = along + perp * 2.1;

    if (cosAngle >= 0.5) {
      if (score < bestAlignedScore) {
        bestAlignedScore = score;
        bestAlignedId = node.id;
      }
    } else if (score < bestFallbackScore) {
      bestFallbackScore = score;
      bestFallbackId = node.id;
    }
  }

  return bestAlignedId ?? bestFallbackId ?? currentId;
}
