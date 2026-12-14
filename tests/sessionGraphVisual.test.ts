import assert from "node:assert/strict";
import test from "node:test";
import type { SessionGraphMessage } from "../src/types/ipc.ts";
import {
  computeMinimapProjection,
  computeMinimapViewportRect,
  computeRecentVolumeByPair,
  countUnreadByNode,
  easeOutCubic,
  interpolateLayout,
  lastMessageByNode,
  lastMessagesForPair,
  minimapToWorld,
  oneLine,
  pairKey,
  recentStrokeWidth,
  resolveNodeVisualState,
  sameLayout,
  worldToMinimap,
  type LayoutFrame,
} from "../src/lib/sessionGraphVisual.ts";

function makeMsg(
  id: string,
  from: string,
  to: string,
  at: string,
  overrides: Partial<SessionGraphMessage> = {},
): SessionGraphMessage {
  return {
    id,
    fromSessionId: from,
    toSessionId: to,
    status: "delivered",
    preview: `msg ${id}`,
    at,
    ...overrides,
  };
}

test("resolveNodeVisualState maps session status, exit code, and activity consistently", () => {
  assert.equal(resolveNodeVisualState({ status: "sleeping", exitCode: null, activity: "working" }), "sleeping");
  assert.equal(resolveNodeVisualState({ status: "exited", exitCode: 0, activity: null }), "exited");
  assert.equal(resolveNodeVisualState({ status: "exited", exitCode: 1, activity: null }), "error");
  assert.equal(resolveNodeVisualState({ status: "blocked", exitCode: null, activity: "working" }), "needsYou");
  assert.equal(resolveNodeVisualState({ status: "running", exitCode: null, activity: "blocked" }), "needsYou");
  assert.equal(resolveNodeVisualState({ status: "running", exitCode: null, activity: "working" }), "working");
  assert.equal(resolveNodeVisualState({ status: "starting", exitCode: null, activity: null }), "starting");
  assert.equal(resolveNodeVisualState({ status: "running", exitCode: null, activity: "idle" }), "waiting");
});

test("countUnreadByNode respects seenAt watermarks, sinceMs, and ignores failed deliveries", () => {
  const sinceMs = Date.parse("2026-01-01T12:00:00Z");
  const recent: SessionGraphMessage[] = [
    makeMsg("1", "a", "b", "2026-01-01T11:59:00Z"), // before sinceMs -> ignored
    makeMsg("2", "a", "b", "2026-01-01T12:01:00Z"), // unread for b
    makeMsg("3", "a", "b", "2026-01-01T12:02:00Z", { status: "failed" }), // failed -> ignored
    makeMsg("4", "a", "b", "2026-01-01T12:05:00Z"), // unread for b
    makeMsg("5", "b", "a", "2026-01-01T12:03:00Z"), // before a's seenAt -> ignored
    makeMsg("6", "b", "a", "2026-01-01T12:06:00Z"), // unread for a
  ];
  const seenAt = { a: Date.parse("2026-01-01T12:04:00Z") };
  const unread = countUnreadByNode(recent, seenAt, sinceMs);
  assert.equal(unread.get("b"), 2);
  assert.equal(unread.get("a"), 1);
  assert.equal(unread.get("c"), undefined);
});

test("computeRecentVolumeByPair weights recent messages linearly and recentStrokeWidth scales monotonically", () => {
  const now = Date.parse("2026-01-01T12:30:00Z");
  const recent: SessionGraphMessage[] = [
    makeMsg("1", "a", "b", "2026-01-01T12:30:00Z"), // age 0m -> weight 1.0
    makeMsg("2", "b", "a", "2026-01-01T12:15:00Z"), // age 15m -> weight 0.5
    makeMsg("3", "a", "b", "2026-01-01T11:50:00Z"), // age 40m -> outside 30m window -> 0
  ];
  const vol = computeRecentVolumeByPair(recent, now, 30 * 60_000);
  assert.ok(Math.abs((vol.get(pairKey("a", "b")) ?? 0) - 1.5) < 1e-6);

  const w0 = recentStrokeWidth("hierarchy", 0);
  const w2 = recentStrokeWidth("hierarchy", 1.5);
  const w50 = recentStrokeWidth("hierarchy", 50);
  assert.ok(w0 < w2 && w2 < w50);
  assert.ok(w50 <= 5.5);

  const tw0 = recentStrokeWidth("traffic", 0);
  const tw50 = recentStrokeWidth("traffic", 50);
  assert.ok(tw0 < tw50 && tw50 <= 4);
});

test("lastMessagesForPair and lastMessageByNode preserve newest-first ordering and oneLine flattens text", () => {
  const recent: SessionGraphMessage[] = [
    makeMsg("4", "b", "a", "2026-01-01T12:04:00Z", { preview: "newest\nreply" }),
    makeMsg("3", "c", "a", "2026-01-01T12:03:00Z", { preview: "from c" }),
    makeMsg("2", "a", "b", "2026-01-01T12:02:00Z", { preview: "from a" }),
    makeMsg("1", "b", "a", "2026-01-01T12:01:00Z", { preview: "older" }),
  ];

  const pairMsgs = lastMessagesForPair(recent, "a", "b", 2);
  assert.deepEqual(
    pairMsgs.map((m) => m.id),
    ["4", "2"],
  );

  const byNode = lastMessageByNode(recent);
  assert.equal(byNode.get("b")?.direction, "out");
  assert.equal(byNode.get("b")?.otherId, "a");
  assert.equal(byNode.get("a")?.direction, "in");
  assert.equal(byNode.get("a")?.otherId, "b");
  assert.equal(byNode.get("c")?.direction, "out");

  assert.equal(oneLine("  hello   \n  world  "), "hello world");
  assert.equal(oneLine("abcdefghij", 6), "abcde…");
});

test("sameLayout and interpolateLayout glide shared elements and snap at t=1", () => {
  const from: LayoutFrame = {
    positions: new Map([
      ["a", { x: 0, y: 0 }],
      ["b", { x: 100, y: 0 }],
    ]),
    halos: [
      { id: "h1", rootId: "a", workspaceName: "w", colorIndex: 0, cx: 0, cy: 0, rx: 100, ry: 80, labelX: 0, labelY: -60 },
    ],
    orbits: [{ centerId: "a", cx: 0, cy: 0, rx: 120, ry: 80, isSubOrbit: false }],
  };
  const to: LayoutFrame = {
    positions: new Map([
      ["a", { x: 100, y: 200 }],
      ["b", { x: 200, y: 100 }],
      ["c", { x: 300, y: 300 }],
    ]),
    halos: [
      { id: "h1", rootId: "a", workspaceName: "w", colorIndex: 0, cx: 100, cy: 100, rx: 140, ry: 120, labelX: 100, labelY: 0 },
    ],
    orbits: [{ centerId: "a", cx: 100, cy: 200, rx: 160, ry: 100, isSubOrbit: false }],
  };

  assert.equal(sameLayout(from, from), true);
  assert.equal(sameLayout(from, to), false);

  const mid = interpolateLayout(from, to, 0.5);
  assert.deepEqual(mid.positions.get("a"), { x: 50, y: 100 });
  assert.deepEqual(mid.positions.get("c"), { x: 300, y: 300 });
  assert.equal(mid.halos[0].cx, 50);
  assert.equal(mid.orbits[0].rx, 140);

  assert.equal(interpolateLayout(from, to, 1), to);
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.5);
});

test("minimap projection round-trips world coordinates and clamps viewport rect inside frame", () => {
  const bounds = { minX: -400, minY: -250, maxX: 400, maxY: 250, width: 800, height: 500 };
  const proj = computeMinimapProjection(bounds, 184, 116);
  const pt = worldToMinimap(proj, 120, -80);
  const back = minimapToWorld(proj, pt.x, pt.y);
  assert.ok(Math.abs(back.x - 120) < 1e-6);
  assert.ok(Math.abs(back.y - -80) < 1e-6);

  const rect = computeMinimapViewportRect(
    proj,
    { x: 640, y: 360, scale: 1 },
    1280,
    720,
    184,
    116,
  );
  assert.ok(rect.x >= 2 && rect.y >= 2);
  assert.ok(rect.x + rect.width <= 184);
  assert.ok(rect.y + rect.height <= 116);
  assert.ok(rect.width >= 8 && rect.height >= 8);
});

test("countUnreadByNode and computeRecentVolumeByPair handle invalid, boundary, and future timestamps safely", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const recent: SessionGraphMessage[] = [
    makeMsg("bad-date", "a", "b", "not-a-date"),
    makeMsg("exact-boundary", "a", "b", "2026-01-01T12:00:00Z"), // equal to watermark -> read
    makeMsg("future", "a", "b", "2026-01-01T12:05:00Z"), // future -> unread & weight clamped to 1
    makeMsg("other-pair", "c", "d", "2026-01-01T11:45:00Z"), // 15m old -> weight 0.5
  ];

  const unread = countUnreadByNode(recent, { b: now }, now - 60_000);
  assert.equal(unread.get("b"), 1);
  assert.equal(unread.get("d"), undefined);

  const vol = computeRecentVolumeByPair(recent, now, 30 * 60_000);
  assert.ok(Math.abs((vol.get(pairKey("a", "b")) ?? 0) - 2) < 1e-6);
  assert.ok(Math.abs((vol.get(pairKey("c", "d")) ?? 0) - 0.5) < 1e-6);
});
