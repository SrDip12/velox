import assert from "node:assert/strict";
import test from "node:test";
import type { SessionGraphSnapshot, SessionRecord } from "../src/types/ipc.ts";
import { buildSessionGraph } from "../src/lib/sessionGraph.ts";
import {
  EMPTY_GRAPH_FILTERS,
  filterGraphNodeIds,
  findDirectionalNeighbor,
  getAssignableLeaders,
  hasActiveGraphFilters,
  matchGraphNode,
} from "../src/lib/sessionGraphQuery.ts";

function makeSession(
  id: string,
  title = id,
  overrides: Partial<SessionRecord> = {},
): SessionRecord {
  return {
    id,
    title,
    agentKind: "claude",
    activeAgent: "claude",
    presetId: "claude-default",
    profile: null,
    cwd: "C:\\proj\\velox",
    status: "running",
    agentSessionId: null,
    pid: 1234,
    memoryMb: 64,
    createdAt: "2026-01-01T00:00:00Z",
    lastActiveAt: "2026-01-01T00:00:00Z",
    exitCode: null,
    shared: false,
    ...overrides,
  };
}

function makeSnapshot(partial: Partial<SessionGraphSnapshot> = {}): SessionGraphSnapshot {
  return {
    nodes: [],
    links: [],
    recent: [],
    updatedAt: "2026-01-01T01:00:00Z",
    ...partial,
  };
}

test("filterGraphNodeIds filters by query, branch, workspace, agent, and visual state", () => {
  const sessions = [
    makeSession("a", "velox-ui", {
      cwd: "C:\\proj\\velox",
      agentKind: "claude",
      activeAgent: "claude",
      keepAwake: true,
      worktree: {
        repoRoot: "C:\\proj\\velox",
        path: "C:\\wt\\a",
        branch: "feat/constellation",
        baseBranch: "main",
        createdAt: "2026-01-01T00:00:00Z",
      },
    }),
    makeSession("b", "api-gateway", {
      cwd: "C:\\proj\\api",
      agentKind: "agy",
      activeAgent: "agy",
      status: "blocked",
    }),
    makeSession("c", "billing-worker", {
      cwd: "C:\\proj\\billing",
      agentKind: "codex",
      activeAgent: "codex",
      status: "sleeping",
    }),
  ];
  const graph = buildSessionGraph(sessions, makeSnapshot());
  const activity = { a: "working" as const, b: "blocked" as const, c: null };

  assert.equal(hasActiveGraphFilters(EMPTY_GRAPH_FILTERS), false);
  assert.equal(hasActiveGraphFilters({ ...EMPTY_GRAPH_FILTERS, query: "feat" }), true);

  // Branch substring match
  const byBranch = filterGraphNodeIds(
    graph.allNodes,
    { ...EMPTY_GRAPH_FILTERS, query: "constellation" },
    activity,
  );
  assert.deepEqual([...byBranch], ["a"]);

  // Agent + workspace filter
  const byAgent = filterGraphNodeIds(
    graph.allNodes,
    { ...EMPTY_GRAPH_FILTERS, agent: "agy", workspace: "api" },
    activity,
  );
  assert.deepEqual([...byAgent], ["b"]);

  // State filters
  assert.deepEqual(
    [...filterGraphNodeIds(graph.allNodes, { ...EMPTY_GRAPH_FILTERS, state: "working" }, activity)],
    ["a"],
  );
  assert.deepEqual(
    [...filterGraphNodeIds(graph.allNodes, { ...EMPTY_GRAPH_FILTERS, state: "needsYou" }, activity)],
    ["b"],
  );
  assert.deepEqual(
    [...filterGraphNodeIds(graph.allNodes, { ...EMPTY_GRAPH_FILTERS, state: "sleeping" }, activity)],
    ["c"],
  );
  assert.deepEqual(
    [
      ...filterGraphNodeIds(
        graph.allNodes,
        { ...EMPTY_GRAPH_FILTERS, state: "keepAwake" },
        activity,
      ),
    ],
    ["a"],
  );

  // matchGraphNode returns true for empty filters
  assert.equal(matchGraphNode(graph.allNodes[0], EMPTY_GRAPH_FILTERS, "working"), true);
});

test("getAssignableLeaders excludes self, current leader, exited sessions, and descendants", () => {
  const sessions = [
    makeSession("root"),
    makeSession("sub"),
    makeSession("leaf"),
    makeSession("peer"),
    makeSession("dead", "dead", { status: "exited" }),
  ];
  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "sub", leaderId: "root", leaderSource: "explicit", independent: false },
      { sessionId: "leaf", leaderId: "sub", leaderSource: "explicit", independent: false },
    ],
  });
  const graph = buildSessionGraph(sessions, snapshot);

  // Root cannot report to itself, its child (sub), its grandchild (leaf), or exited (dead).
  assert.deepEqual(
    getAssignableLeaders("root", graph.allNodes).map((n) => n.id),
    ["peer"],
  );
  // Sub already reports to root and leads leaf -> only peer is assignable.
  assert.deepEqual(
    getAssignableLeaders("sub", graph.allNodes).map((n) => n.id),
    ["peer"],
  );
  // Leaf has no vassals -> can be reassigned to root or peer (not current leader sub, not dead).
  assert.deepEqual(
    getAssignableLeaders("leaf", graph.allNodes).map((n) => n.id),
    ["root", "peer"],
  );
});

test("findDirectionalNeighbor navigates spatially with arrow keys and picks root leader initially", () => {
  const nodes = [
    { id: "vassal-top", role: "vassal" as const, position: { x: 0, y: -200 } },
    { id: "leader", role: "leader" as const, position: { x: 0, y: 0 } },
    { id: "vassal-right", role: "vassal" as const, position: { x: 240, y: 20 } },
    { id: "vassal-left", role: "vassal" as const, position: { x: -240, y: 10 } },
    { id: "vassal-bottom", role: "vassal" as const, position: { x: 10, y: 210 } },
  ];

  // With nothing selected, picks the root leader first.
  assert.equal(findDirectionalNeighbor(nodes, null, "right"), "leader");

  assert.equal(findDirectionalNeighbor(nodes, "leader", "up"), "vassal-top");
  assert.equal(findDirectionalNeighbor(nodes, "leader", "down"), "vassal-bottom");
  assert.equal(findDirectionalNeighbor(nodes, "leader", "right"), "vassal-right");
  assert.equal(findDirectionalNeighbor(nodes, "leader", "left"), "vassal-left");

  // Going further right from rightmost node stays put.
  assert.equal(findDirectionalNeighbor(nodes, "vassal-right", "right"), "vassal-right");
  // Going left from rightmost returns to leader.
  assert.equal(findDirectionalNeighbor(nodes, "vassal-right", "left"), "leader");
});

test("filterGraphNodeIds handles starting/error/exited state buckets and combined filters", () => {
  const sessions = [
    makeSession("s1", "Portal QA", {
      cwd: "C:\\proj\\portal",
      agentKind: "codex",
      activeAgent: "codex",
      status: "starting",
    }),
    makeSession("s2", "Portal Crash", {
      cwd: "C:\\proj\\portal",
      agentKind: "codex",
      activeAgent: "codex",
      status: "exited",
      exitCode: 1,
    }),
    makeSession("s3", "Portal Waiting", {
      cwd: "C:\\proj\\portal",
      agentKind: "claude",
      activeAgent: "claude",
      status: "running",
    }),
  ];
  const graph = buildSessionGraph(sessions, makeSnapshot());
  const activity = { s1: null, s2: null, s3: "idle" as const };

  // "starting" groups into "working" filter; "exited/error" groups into "sleeping" filter.
  assert.deepEqual(
    [...filterGraphNodeIds(graph.allNodes, { ...EMPTY_GRAPH_FILTERS, state: "working" }, activity)],
    ["s1"],
  );
  assert.deepEqual(
    [...filterGraphNodeIds(graph.allNodes, { ...EMPTY_GRAPH_FILTERS, state: "sleeping" }, activity)],
    ["s2"],
  );
  assert.deepEqual(
    [
      ...filterGraphNodeIds(
        graph.allNodes,
        { query: "PORTAL", workspace: "portal", agent: "claude", state: "waiting" },
        activity,
      ),
    ],
    ["s3"],
  );
});

test("findDirectionalNeighbor stays stable across a 36-node layout in all 4 directions", () => {
  const nodes = Array.from({ length: 36 }, (_, i) => ({
    id: `n-${i}`,
    role: (i % 6 === 0 ? "leader" : "vassal") as "leader" | "vassal",
    position: { x: (i % 6) * 260, y: Math.floor(i / 6) * 180 },
  }));

  let cur = findDirectionalNeighbor(nodes, null, "right");
  assert.equal(cur, "n-0");
  for (const dir of ["right", "down", "down", "left", "up", "right"] as const) {
    const next = findDirectionalNeighbor(nodes, cur, dir);
    assert.ok(next !== null && nodes.some((n) => n.id === next));
    cur = next;
  }
});
