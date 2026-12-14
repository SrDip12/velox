import assert from "node:assert/strict";
import test from "node:test";
import type { SessionGraphSnapshot, SessionRecord } from "../src/types/ipc.ts";
import { isVeloxGlobalShortcut, TOGGLE_GRAPH_SHORTCUT } from "../src/lib/shortcuts.ts";
import {
  buildSessionGraph,
  computeClippedEdgePath,
  computeEdgeStrokeWidth,
  computeFitViewport,
  computeNodeEdgePath,
  getNodeCardGeometry,
  getRelativeTimeParts,
  getWorkspaceColorIndex,
  LEADER_RADIUS,
  matchEdgeForMessage,
  shapeExitDistance,
  SUBLEADER_RADIUS,
  VASSAL_RADIUS,
  WORKSPACE_PALETTES,
  type GraphNodeModel,
} from "../src/lib/sessionGraph.ts";

function makeSession(id: string, title = id, overrides: Partial<SessionRecord> = {}): SessionRecord {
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

function assertNoCardOverlaps(nodes: readonly GraphNodeModel[], minMargin = 4) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const aMinX = a.position.x - a.card.width / 2;
      const aMaxX = a.position.x + a.card.width / 2;
      const aMinY = a.position.y + a.card.top;
      const aMaxY = a.position.y + a.card.bottom;
      const bMinX = b.position.x - b.card.width / 2;
      const bMaxX = b.position.x + b.card.width / 2;
      const bMinY = b.position.y + b.card.top;
      const bMaxY = b.position.y + b.card.bottom;
      const collides =
        aMinX < bMaxX + minMargin &&
        bMinX < aMaxX + minMargin &&
        aMinY < bMaxY + minMargin &&
        bMinY < aMaxY + minMargin;
      assert.ok(
        !collides,
        `Card footprints "${a.id}" and "${b.id}" overlap or crowd`,
      );
    }
  }
}

function assertNoCircleOverlaps(
  nodes: readonly { id: string; radius: number; position: { x: number; y: number } }[],
  minMargin = 8,
) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const dist = Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y);
      const minDist = a.radius + b.radius + minMargin;
      assert.ok(
        dist >= minDist,
        `Nodes "${a.id}" and "${b.id}" overlap or crowd (dist=${dist.toFixed(1)}, min=${minDist})`,
      );
    }
  }
}

function assertNoHaloOverlaps(
  halos: readonly { id: string; cx: number; cy: number; rx: number; ry: number }[],
) {
  for (let i = 0; i < halos.length; i++) {
    for (let j = i + 1; j < halos.length; j++) {
      const a = halos[i];
      const b = halos[j];
      const overlapX = Math.min(a.cx + a.rx, b.cx + b.rx) - Math.max(a.cx - a.rx, b.cx - b.rx);
      const overlapY = Math.min(a.cy + a.ry, b.cy + b.ry) - Math.max(a.cy - a.ry, b.cy - b.ry);
      assert.ok(
        overlapX <= 0 || overlapY <= 0,
        `Halos "${a.id}" and "${b.id}" overlap (${overlapX}x${overlapY})`,
      );
    }
  }
}

test("buildSessionGraph separates teams onto canvas and unaffiliated sessions into workspace-grouped dock", () => {
  const sessions = [
    makeSession("a", "Leader", { cwd: "C:\\work\\velox" }),
    makeSession("b", "Vassal", { cwd: "C:\\work\\velox" }),
    makeSession("c", "Solo 1", { cwd: "C:\\work\\portfolio" }),
    makeSession("d", "Solo 2", { cwd: "C:\\work\\portfolio" }),
    makeSession("e", "Solo 3", { cwd: "C:\\work\\billing" }),
  ];
  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "a", leaderId: null, leaderSource: null, independent: false },
      { sessionId: "b", leaderId: "a", leaderSource: "explicit", independent: false },
      { sessionId: "ghost", leaderId: "a", leaderSource: "inferred", independent: false },
    ],
  });

  const graph = buildSessionGraph(sessions, snapshot);
  // Only the team lives on the constellation canvas; orphan snapshot node is ignored.
  assert.deepEqual(
    graph.nodes.map((n) => n.id),
    ["a", "b"],
  );
  assert.deepEqual(
    graph.dockNodes.map((n) => n.id),
    ["c", "d", "e"],
  );
  assert.equal(graph.dockGroups.length, 2);
  assert.equal(graph.dockGroups[0].workspaceName, "portfolio");
  assert.deepEqual(
    graph.dockGroups[0].nodes.map((n) => n.id),
    ["c", "d"],
  );
  assert.equal(graph.dockGroups[1].workspaceName, "billing");
  assert.equal(graph.teamCount, 1);
  assert.equal(graph.unaffiliatedCount, 3);
  assert.equal(graph.halos.length, 1);
  assert.equal(graph.halos[0].workspaceName, "velox");
});

test("buildSessionGraph assigns celestial radii, roles, and concentric orbit rings", () => {
  const sessions = [
    makeSession("root"),
    makeSession("sub"),
    makeSession("leaf1"),
    makeSession("leaf2"),
    makeSession("vassal"),
  ];
  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "root", leaderId: null, leaderSource: null, independent: false },
      { sessionId: "sub", leaderId: "root", leaderSource: "explicit", independent: false },
      { sessionId: "vassal", leaderId: "root", leaderSource: "inferred", independent: false },
      { sessionId: "leaf1", leaderId: "sub", leaderSource: "inferred", independent: false },
      { sessionId: "leaf2", leaderId: "sub", leaderSource: "inferred", independent: false },
    ],
  });

  const graph = buildSessionGraph(sessions, snapshot);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));

  assert.equal(byId.get("root")?.role, "leader");
  assert.equal(byId.get("root")?.radius, LEADER_RADIUS);
  assert.equal(byId.get("sub")?.role, "subleader");
  assert.equal(byId.get("sub")?.radius, SUBLEADER_RADIUS);
  assert.equal(byId.get("leaf1")?.role, "vassal");
  assert.equal(byId.get("leaf1")?.radius, VASSAL_RADIUS);

  // Two orbit rings: one primary around root, one sub-orbit around sub.
  assert.equal(graph.orbits.length, 2);
  const primaryOrbit = graph.orbits.find((o) => o.centerId === "root");
  const subOrbit = graph.orbits.find((o) => o.centerId === "sub");
  assert.ok(primaryOrbit && !primaryOrbit.isSubOrbit);
  assert.ok(subOrbit && subOrbit.isSubOrbit);

  // Direct children sit on the primary elliptical orbit (within rounding).
  const rootPos = byId.get("root")!.position;
  for (const cid of ["sub", "vassal"]) {
    const pos = byId.get(cid)!.position;
    const norm =
      ((pos.x - rootPos.x) / primaryOrbit.rx) ** 2 +
      ((pos.y - rootPos.y) / primaryOrbit.ry) ** 2;
    assert.ok(Math.abs(norm - 1) <= 0.03, `Expected "${cid}" on primary ellipse, got norm=${norm}`);
  }

  // Grandchildren fan outward beyond the sub-leader on its elliptical mini-orbit.
  const subPos = byId.get("sub")!.position;
  for (const gid of ["leaf1", "leaf2"]) {
    const pos = byId.get(gid)!.position;
    const norm =
      ((pos.x - subPos.x) / subOrbit.rx) ** 2 +
      ((pos.y - subPos.y) / subOrbit.ry) ** 2;
    assert.ok(Math.abs(norm - 1) <= 0.03, `Expected "${gid}" on sub-orbit ellipse, got norm=${norm}`);
  }

  assertNoCircleOverlaps(graph.nodes);
  assertNoCardOverlaps(graph.nodes);
});

test("buildSessionGraph packs multiple constellations and large crowded orbits deterministically without overlaps", () => {
  const sessions = [
    // Team 1: root with 7 vassals, two of them sub-leaders
    makeSession("t1", "Team 1", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v1", "V1", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v2", "V2", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v2-a", "V2a", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v2-b", "V2b", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v3", "V3", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v4", "V4", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v5", "V5", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v5-a", "V5a", { cwd: "C:\\p\\alpha" }),
    makeSession("t1-v6", "V6", { cwd: "C:\\p\\alpha" }),
    // Team 2: 3 vassals
    makeSession("t2", "Team 2", { cwd: "C:\\p\\beta" }),
    makeSession("t2-a", "T2a", { cwd: "C:\\p\\beta" }),
    makeSession("t2-b", "T2b", { cwd: "C:\\p\\beta" }),
    makeSession("t2-c", "T2c", { cwd: "C:\\p\\beta" }),
    // Team 3: 1 vassal
    makeSession("t3", "Team 3", { cwd: "C:\\p\\gamma" }),
    makeSession("t3-a", "T3a", { cwd: "C:\\p\\gamma" }),
    // Team 4: wraps onto row 2
    makeSession("t4", "Team 4", { cwd: "C:\\p\\delta" }),
    makeSession("t4-a", "T4a", { cwd: "C:\\p\\delta" }),
    makeSession("t4-b", "T4b", { cwd: "C:\\p\\delta" }),
  ];

  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "t1-v1", leaderId: "t1", leaderSource: "explicit", independent: false },
      { sessionId: "t1-v2", leaderId: "t1", leaderSource: "explicit", independent: false },
      { sessionId: "t1-v2-a", leaderId: "t1-v2", leaderSource: "explicit", independent: false },
      { sessionId: "t1-v2-b", leaderId: "t1-v2", leaderSource: "inferred", independent: false },
      { sessionId: "t1-v3", leaderId: "t1", leaderSource: "inferred", independent: false },
      { sessionId: "t1-v4", leaderId: "t1", leaderSource: "inferred", independent: false },
      { sessionId: "t1-v5", leaderId: "t1", leaderSource: "explicit", independent: false },
      { sessionId: "t1-v5-a", leaderId: "t1-v5", leaderSource: "inferred", independent: false },
      { sessionId: "t1-v6", leaderId: "t1", leaderSource: "inferred", independent: false },
      { sessionId: "t2-a", leaderId: "t2", leaderSource: "explicit", independent: false },
      { sessionId: "t2-b", leaderId: "t2", leaderSource: "explicit", independent: false },
      { sessionId: "t2-c", leaderId: "t2", leaderSource: "inferred", independent: false },
      { sessionId: "t3-a", leaderId: "t3", leaderSource: "explicit", independent: false },
      { sessionId: "t4-a", leaderId: "t4", leaderSource: "explicit", independent: false },
      { sessionId: "t4-b", leaderId: "t4", leaderSource: "inferred", independent: false },
    ],
  });

  const g1 = buildSessionGraph(sessions, snapshot);
  const g2 = buildSessionGraph(sessions, snapshot);

  assert.deepEqual(
    g1.nodes.map((n) => ({ id: n.id, pos: n.position })),
    g2.nodes.map((n) => ({ id: n.id, pos: n.position })),
  );
  assert.equal(g1.teamCount, 4);
  assert.equal(g1.halos.length, 4);
  assertNoCircleOverlaps(g1.nodes);
  assertNoCardOverlaps(g1.nodes);
  assertNoHaloOverlaps(g1.halos);
  assert.ok(g1.bounds && g1.bounds.width > 0 && g1.bounds.height > 0);
});

test("buildSessionGraph breaks defensive cycles and ignores self-leaders without infinite loops", () => {
  const sessions = [makeSession("a"), makeSession("b"), makeSession("c")];
  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "a", leaderId: "b", leaderSource: "inferred", independent: false },
      { sessionId: "b", leaderId: "a", leaderSource: "explicit", independent: false },
      { sessionId: "c", leaderId: "c", leaderSource: "explicit", independent: false },
    ],
  });

  const graph = buildSessionGraph(sessions, snapshot);
  const byId = new Map(graph.allNodes.map((n) => [n.id, n]));
  assert.equal(byId.get("b")?.leaderId, "a");
  assert.equal(byId.get("a")?.leaderId, null);
  assert.equal(byId.get("c")?.leaderId, null);
  assert.equal(graph.dockNodes.length, 1);
  assert.equal(graph.dockNodes[0].id, "c");
  assertNoCircleOverlaps(graph.nodes);
});

test("buildSessionGraph aggregates bidirectional traffic on hierarchy and traffic-only edges", () => {
  const sessions = [makeSession("a"), makeSession("b"), makeSession("c")];
  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "a", leaderId: null, leaderSource: null, independent: false },
      { sessionId: "b", leaderId: "a", leaderSource: "explicit", independent: false },
      { sessionId: "c", leaderId: null, leaderSource: null, independent: true },
    ],
    links: [
      {
        fromSessionId: "a",
        toSessionId: "b",
        delivered: 6,
        failed: 1,
        firstAt: "2026-01-01T00:00:00Z",
        lastAt: "2026-01-01T00:10:00Z",
        lastPreview: "from a",
      },
      {
        fromSessionId: "b",
        toSessionId: "a",
        delivered: 4,
        failed: 0,
        firstAt: "2026-01-01T00:02:00Z",
        lastAt: "2026-01-01T00:12:00Z",
        lastPreview: "reply from b",
      },
      {
        fromSessionId: "c",
        toSessionId: "b",
        delivered: 2,
        failed: 0,
        firstAt: "2026-01-01T00:05:00Z",
        lastAt: "2026-01-01T00:06:00Z",
        lastPreview: "peer ping",
      },
    ],
  });

  const graph = buildSessionGraph(sessions, snapshot);
  assert.equal(graph.edges.length, 2);

  const hierarchyEdge = graph.edges.find((e) => e.kind === "hierarchy");
  assert.ok(hierarchyEdge);
  assert.equal(hierarchyEdge.totalDelivered, 10);
  assert.equal(hierarchyEdge.totalFailed, 1);
  assert.equal(hierarchyEdge.lastPreview, "reply from b");
  assert.equal(hierarchyEdge.lastDirection, "reverse");

  // Node c has traffic, so it stays on canvas rather than going to the dock.
  assert.equal(graph.nodes.length, 3);
  assert.equal(graph.dockNodes.length, 0);
  assertNoCircleOverlaps(graph.nodes);
});

test("empty state puts all sessions in the dock and reports hasTeams=false", () => {
  const graph = buildSessionGraph([makeSession("a"), makeSession("b")], makeSnapshot());
  assert.equal(graph.hasTeams, false);
  assert.equal(graph.nodes.length, 0);
  assert.equal(graph.dockNodes.length, 2);
  assert.equal(graph.unaffiliatedCount, 2);
  assert.equal(graph.bounds, null);
});

test("getWorkspaceColorIndex is deterministic and stays within palette bounds", () => {
  const i1 = getWorkspaceColorIndex("Velox");
  const i2 = getWorkspaceColorIndex("  velox  ");
  assert.equal(i1, i2);
  assert.ok(i1 >= 0 && i1 < WORKSPACE_PALETTES.length);
});

test("computeClippedEdgePath clips straight and curved beams cleanly at circle boundaries", () => {
  const straight = computeClippedEdgePath(
    { x: 0, y: 0, radius: 38 },
    { x: 200, y: 0, radius: 24 },
    false,
  );
  assert.equal(straight.startX, 44);
  assert.equal(straight.endX, 167);
  assert.equal(straight.startY, 0);
  assert.equal(straight.endY, 0);
  assert.ok(straight.pathD.startsWith("M 44 0 L 167 0"));

  const curved = computeClippedEdgePath(
    { x: 0, y: 0, radius: 26 },
    { x: 200, y: 0, radius: 26 },
    true,
  );
  assert.ok(curved.pathD.includes(" Q "));
  assert.notEqual(curved.midY, 0);
});

test("computeFitViewport centers and scales bounds inside container with bottom dock inset", () => {
  const vp = computeFitViewport(
    { minX: -250, maxX: 250, minY: -200, maxY: 200, width: 500, height: 400 },
    1000,
    700,
    { bottomInset: 100 },
  );
  assert.ok(vp.scale > 0.5 && vp.scale <= 1.1);
  assert.equal(vp.x, 500);
  assert.equal(vp.y, 300);
});

test("computeEdgeStrokeWidth scales monotonically on a log curve within bounds", () => {
  const w0 = computeEdgeStrokeWidth(0, "hierarchy");
  const w5 = computeEdgeStrokeWidth(5, "hierarchy");
  const w500 = computeEdgeStrokeWidth(500, "hierarchy");
  assert.ok(w0 < w5 && w5 < w500);
  assert.ok(w500 <= 3.6);
});

test("matchEdgeForMessage identifies forward and reverse pulses across undirected pairs", () => {
  const edges = [{ id: "hierarchy:a->b", source: "a", target: "b" }];
  assert.deepEqual(matchEdgeForMessage(edges, "a", "b"), {
    edgeId: "hierarchy:a->b",
    direction: "forward",
  });
  assert.deepEqual(matchEdgeForMessage(edges, "b", "a"), {
    edgeId: "hierarchy:a->b",
    direction: "reverse",
  });
  assert.equal(matchEdgeForMessage(edges, "a", "c"), null);
});

test("getRelativeTimeParts buckets elapsed times accurately", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  assert.deepEqual(getRelativeTimeParts("2026-01-01T11:59:55Z", now), { unit: "now", value: 0 });
  assert.deepEqual(getRelativeTimeParts("2026-01-01T11:59:30Z", now), { unit: "seconds", value: 30 });
  assert.deepEqual(getRelativeTimeParts("2026-01-01T11:45:00Z", now), { unit: "minutes", value: 15 });
  assert.deepEqual(getRelativeTimeParts("2026-01-01T09:00:00Z", now), { unit: "hours", value: 3 });
  assert.deepEqual(getRelativeTimeParts("2025-12-30T12:00:00Z", now), { unit: "days", value: 2 });
});

test("computeNodeEdgePath clips cleanly outside card-planet silhouettes", () => {
  const leaderCard = getNodeCardGeometry("leader");
  const vassalCard = getNodeCardGeometry("vassal");
  const src = { x: 0, y: 0, radius: LEADER_RADIUS, card: leaderCard };
  const tgt = { x: 0, y: 320, radius: VASSAL_RADIUS, card: vassalCard };

  // Downward ray exits through bottom of leader's card, enters top of vassal's orb.
  assert.equal(shapeExitDistance(src, 0, 1), leaderCard.bottom);
  assert.equal(shapeExitDistance(tgt, 0, -1), VASSAL_RADIUS);

  const straight = computeNodeEdgePath(src, tgt, false);
  assert.equal(straight.startY, leaderCard.bottom + 6);
  assert.equal(straight.endY, 320 - VASSAL_RADIUS - 9);
  assert.ok(straight.pathD.startsWith("M "));

  const curved = computeNodeEdgePath(
    { x: 0, y: 0, radius: VASSAL_RADIUS, card: vassalCard },
    { x: 400, y: 0, radius: VASSAL_RADIUS, card: vassalCard },
    true,
  );
  assert.ok(curved.pathD.includes(" Q "));
  assert.ok(curved.startX >= vassalCard.width / 2 + 6);
  assert.ok(curved.endX <= 400 - vassalCard.width / 2 - 9);
});

test("buildSessionGraph preserves team order when a team grows or shrinks", () => {
  const baseSessions = [
    makeSession("alpha", "Alpha"),
    makeSession("a1", "A1"),
    makeSession("beta", "Beta"),
    makeSession("b1", "B1"),
    makeSession("b2", "B2"),
    makeSession("b3", "B3"),
  ];
  const snapSmall = makeSnapshot({
    nodes: [
      { sessionId: "a1", leaderId: "alpha", leaderSource: "explicit", independent: false },
      { sessionId: "b1", leaderId: "beta", leaderSource: "explicit", independent: false },
    ],
  });
  const snapGrown = makeSnapshot({
    nodes: [
      { sessionId: "a1", leaderId: "alpha", leaderSource: "explicit", independent: false },
      { sessionId: "b1", leaderId: "beta", leaderSource: "explicit", independent: false },
      { sessionId: "b2", leaderId: "beta", leaderSource: "explicit", independent: false },
      { sessionId: "b3", leaderId: "beta", leaderSource: "explicit", independent: false },
    ],
  });
  const g1 = buildSessionGraph(baseSessions, snapSmall);
  const g2 = buildSessionGraph(baseSessions, snapGrown);
  const alphaX1 = g1.nodes.find((n) => n.id === "alpha")!.position.x;
  const betaX1 = g1.nodes.find((n) => n.id === "beta")!.position.x;
  const alphaX2 = g2.nodes.find((n) => n.id === "alpha")!.position.x;
  const betaX2 = g2.nodes.find((n) => n.id === "beta")!.position.x;
  assert.ok(alphaX1 < betaX1);
  assert.ok(alphaX2 < betaX2, "Alpha must stay to the left of Beta even when Beta grows larger");
});

test("buildSessionGraph lays out 36 sessions across 5 multi-level teams quickly and without card or halo overlaps", () => {
  const sessions: SessionRecord[] = [];
  const snapNodes: SessionGraphSnapshot["nodes"] = [];
  const links: SessionGraphSnapshot["links"] = [];
  const workspaces = ["velox", "api", "mobile", "billing", "docs"];

  // 5 teams × 6-7 sessions (32 on canvas) + 4 unaffiliated in dock = 36 sessions.
  for (let t = 0; t < 5; t++) {
    const ws = workspaces[t];
    const teamSize = t < 2 ? 7 : 6;
    const leaderId = `t${t}-root`;
    sessions.push(makeSession(leaderId, `${ws} leader`, { cwd: `C:\\p\\${ws}` }));
    snapNodes.push({ sessionId: leaderId, leaderId: null, leaderSource: null, independent: false });

    const subId = `t${t}-m1`;
    for (let m = 1; m < teamSize; m++) {
      const id = `t${t}-m${m}`;
      const parent = m >= teamSize - 2 ? subId : leaderId;
      sessions.push(makeSession(id, `${ws} #${m}`, { cwd: `C:\\p\\${ws}` }));
      snapNodes.push({
        sessionId: id,
        leaderId: parent,
        leaderSource: m % 2 === 0 ? "inferred" : "explicit",
        independent: false,
      });
      links.push({
        fromSessionId: parent,
        toSessionId: id,
        delivered: m + 2,
        failed: m === 4 ? 1 : 0,
        firstAt: "2026-01-01T00:00:00Z",
        lastAt: "2026-01-01T00:15:00Z",
        lastPreview: `task ${m}`,
      });
    }
  }
  for (let d = 0; d < 4; d++) {
    sessions.push(makeSession(`dock-${d}`, `solo ${d}`, { cwd: `C:\\p\\solo-${d}` }));
  }

  assert.equal(sessions.length, 36);
  const snapshot = makeSnapshot({ nodes: snapNodes, links });

  const t0 = performance.now();
  const g1 = buildSessionGraph(sessions, snapshot);
  const elapsedMs = performance.now() - t0;
  const g2 = buildSessionGraph(sessions, snapshot);

  assert.equal(g1.teamCount, 5);
  assert.equal(g1.nodes.length, 32);
  assert.equal(g1.dockNodes.length, 4);
  assert.equal(g1.halos.length, 5);
  assertNoCircleOverlaps(g1.nodes);
  assertNoCardOverlaps(g1.nodes);
  assertNoHaloOverlaps(g1.halos);
  assert.deepEqual(
    g1.nodes.map((n) => ({ id: n.id, pos: n.position })),
    g2.nodes.map((n) => ({ id: n.id, pos: n.position })),
  );
  assert.ok(elapsedMs < 150, `Expected 36-session layout < 150ms, took ${elapsedMs.toFixed(1)}ms`);
});

test("buildSessionGraph handles a large single-leader orbit of 14 vassals without card overlaps", () => {
  const sessions = [makeSession("boss", "Boss")];
  const snapNodes: SessionGraphSnapshot["nodes"] = [
    { sessionId: "boss", leaderId: null, leaderSource: null, independent: false },
  ];
  for (let i = 1; i <= 14; i++) {
    const id = `w-${i}`;
    sessions.push(makeSession(id, `Worker ${i}`));
    snapNodes.push({ sessionId: id, leaderId: "boss", leaderSource: "explicit", independent: false });
  }
  const graph = buildSessionGraph(sessions, makeSnapshot({ nodes: snapNodes }));
  assert.equal(graph.nodes.length, 15);
  assertNoCircleOverlaps(graph.nodes);
  assertNoCardOverlaps(graph.nodes);
});

test("buildSessionGraph merges duplicate directed links and ignores self, orphan, and zero-count links", () => {
  const sessions = [makeSession("a"), makeSession("b")];
  const snapshot = makeSnapshot({
    nodes: [
      { sessionId: "a", leaderId: null, leaderSource: null, independent: false },
      { sessionId: "b", leaderId: "a", leaderSource: "explicit", independent: false },
    ],
    links: [
      {
        fromSessionId: "a",
        toSessionId: "b",
        delivered: 3,
        failed: 0,
        firstAt: "2026-01-01T00:05:00Z",
        lastAt: "2026-01-01T00:08:00Z",
        lastPreview: "older",
      },
      {
        fromSessionId: "a",
        toSessionId: "b",
        delivered: 2,
        failed: 1,
        firstAt: "2026-01-01T00:01:00Z",
        lastAt: "2026-01-01T00:12:00Z",
        lastPreview: "newer",
      },
      {
        fromSessionId: "a",
        toSessionId: "a",
        delivered: 5,
        failed: 0,
        firstAt: "2026-01-01T00:00:00Z",
        lastAt: "2026-01-01T00:00:00Z",
        lastPreview: "self",
      },
      {
        fromSessionId: "a",
        toSessionId: "ghost",
        delivered: 5,
        failed: 0,
        firstAt: "2026-01-01T00:00:00Z",
        lastAt: "2026-01-01T00:00:00Z",
        lastPreview: "orphan",
      },
      {
        fromSessionId: "b",
        toSessionId: "a",
        delivered: 0,
        failed: 0,
        firstAt: "2026-01-01T00:00:00Z",
        lastAt: "2026-01-01T00:00:00Z",
        lastPreview: "zero",
      },
    ],
  });

  const graph = buildSessionGraph(sessions, snapshot);
  assert.equal(graph.edges.length, 1);
  const edge = graph.edges[0];
  assert.equal(edge.forward.delivered, 5);
  assert.equal(edge.forward.failed, 1);
  assert.equal(edge.forward.firstAt, "2026-01-01T00:01:00Z");
  assert.equal(edge.lastPreview, "newer");
  assert.equal(edge.totalMessages, 6);
});

test("Ctrl+Shift+G is treated as a Velox global shortcut while plain Ctrl+G stays with the terminal", () => {
  assert.equal(TOGGLE_GRAPH_SHORTCUT, "Ctrl+Shift+G");
  const makeKey = (opts: Partial<KeyboardEvent>) =>
    ({ ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, key: "", ...opts }) as KeyboardEvent;
  assert.equal(isVeloxGlobalShortcut(makeKey({ ctrlKey: true, shiftKey: true, key: "G" })), true);
  assert.equal(isVeloxGlobalShortcut(makeKey({ ctrlKey: true, shiftKey: false, key: "g" })), false);
});
