/**
 * Pure helpers behind the "card-planet" constellation visuals: node state, unread badges,
 * recent message volume per edge, latest messages per pair and layout interpolation.
 * Kept free of React so `node --test` can cover them.
 */
import type { SessionGraphMessage, SessionStatus } from "../types/ipc";
import type { AgentActivity } from "./agentActivity";
import type {
  ConstellationHalo,
  ConstellationOrbitRing,
  GraphBounds,
  GraphEdgeKind,
  NodePosition,
  ViewportTransform,
} from "./sessionGraph";

/** What a node's status ring shows. */
export type NodeVisualState =
  | "working"
  | "waiting"
  | "needsYou"
  | "starting"
  | "sleeping"
  | "exited"
  | "error";

export function resolveNodeVisualState(input: {
  status: SessionStatus;
  exitCode: number | null;
  activity: AgentActivity | null;
}): NodeVisualState {
  const { status, exitCode, activity } = input;
  if (status === "sleeping") return "sleeping";
  if (status === "exited") return exitCode !== null && exitCode !== 0 ? "error" : "exited";
  if (status === "blocked" || activity === "blocked") return "needsYou";
  if (activity === "working") return "working";
  if (status === "starting") return "starting";
  return "waiting";
}

/** Unordered key for a pair of sessions. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

/**
 * Messages each session received after its "seen" watermark (epoch ms), or after `sinceMs`
 * when it was never seen. Timestamps are parsed, never compared as text (Rust and JS format
 * RFC 3339 differently). Failed deliveries never count: the agent did not get them.
 */
export function countUnreadByNode(
  recent: readonly SessionGraphMessage[],
  seenAt: Readonly<Record<string, number>>,
  sinceMs: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const msg of recent) {
    if (msg.status !== "delivered") continue;
    const at = Date.parse(msg.at);
    if (!Number.isFinite(at)) continue;
    const watermark = seenAt[msg.toSessionId] ?? sinceMs;
    if (at > watermark) out.set(msg.toSessionId, (out.get(msg.toSessionId) ?? 0) + 1);
  }
  return out;
}

/**
 * Recent message volume per session pair: each message inside `windowMs` weighs 1 when it
 * just happened and fades linearly to 0 at the window's edge. Used for beam thickness.
 */
export function computeRecentVolumeByPair(
  recent: readonly SessionGraphMessage[],
  nowMs: number,
  windowMs = 30 * 60_000,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const msg of recent) {
    const at = Date.parse(msg.at);
    if (!Number.isFinite(at)) continue;
    const age = Math.max(0, nowMs - at);
    if (age >= windowMs) continue;
    const key = pairKey(msg.fromSessionId, msg.toSessionId);
    out.set(key, (out.get(key) ?? 0) + (1 - age / windowMs));
  }
  return out;
}

/** Beam thickness from recent volume: thin when quiet, up to ~5.5px when busy. */
export function recentStrokeWidth(kind: GraphEdgeKind, recentVolume: number): number {
  const v = Math.max(0, Number.isFinite(recentVolume) ? recentVolume : 0);
  const base = kind === "hierarchy" ? 1.6 : 1.2;
  const max = kind === "hierarchy" ? 5.5 : 4;
  const width = Math.min(max, base + Math.log2(1 + v) * 0.95);
  return Math.round(width * 100) / 100;
}

/** Newest messages between two sessions (both directions), newest first. */
export function lastMessagesForPair(
  recent: readonly SessionGraphMessage[],
  a: string,
  b: string,
  limit = 4,
): SessionGraphMessage[] {
  const out: SessionGraphMessage[] = [];
  for (const msg of recent) {
    if (
      (msg.fromSessionId === a && msg.toSessionId === b) ||
      (msg.fromSessionId === b && msg.toSessionId === a)
    ) {
      out.push(msg);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export interface NodeLastMessage {
  direction: "in" | "out";
  otherId: string;
  preview: string;
  at: string;
}

/** Latest message each session sent or received (`recent` is newest first). */
export function lastMessageByNode(
  recent: readonly SessionGraphMessage[],
): Map<string, NodeLastMessage> {
  const out = new Map<string, NodeLastMessage>();
  for (const msg of recent) {
    if (!out.has(msg.fromSessionId)) {
      out.set(msg.fromSessionId, {
        direction: "out",
        otherId: msg.toSessionId,
        preview: msg.preview,
        at: msg.at,
      });
    }
    if (!out.has(msg.toSessionId)) {
      out.set(msg.toSessionId, {
        direction: "in",
        otherId: msg.fromSessionId,
        preview: msg.preview,
        at: msg.at,
      });
    }
  }
  return out;
}

/** Collapses whitespace so a multi-line message fits one card row. */
export function oneLine(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/* ---- Layout interpolation (smooth re-layout instead of jumps) ---------------------------- */

export interface LayoutFrame {
  positions: ReadonlyMap<string, NodePosition>;
  halos: readonly ConstellationHalo[];
  orbits: readonly ConstellationOrbitRing[];
}

export function easeOutCubic(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return 1 - (1 - c) ** 3;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** True when two frames place every shared node, halo and orbit at the same spot. */
export function sameLayout(a: LayoutFrame, b: LayoutFrame): boolean {
  if (a.positions.size !== b.positions.size) return false;
  for (const [id, p] of b.positions) {
    const q = a.positions.get(id);
    if (!q || q.x !== p.x || q.y !== p.y) return false;
  }
  if (a.halos.length !== b.halos.length || a.orbits.length !== b.orbits.length) return false;
  for (let i = 0; i < b.halos.length; i++) {
    const h = a.halos[i];
    const k = b.halos[i];
    if (h.id !== k.id || h.cx !== k.cx || h.cy !== k.cy || h.rx !== k.rx || h.ry !== k.ry) return false;
  }
  for (let i = 0; i < b.orbits.length; i++) {
    const o = a.orbits[i];
    const p = b.orbits[i];
    if (o.centerId !== p.centerId || o.cx !== p.cx || o.cy !== p.cy || o.rx !== p.rx || o.ry !== p.ry) {
      return false;
    }
  }
  return true;
}

/**
 * Frame `t` (0..1, already eased) between two layouts. Nodes, halos and orbits present in both
 * glide; new ones appear in place at their target; removed ones are dropped.
 */
export function interpolateLayout(from: LayoutFrame, to: LayoutFrame, t: number): LayoutFrame {
  if (t >= 1) return to;
  const positions = new Map<string, NodePosition>();
  for (const [id, target] of to.positions) {
    const start = from.positions.get(id);
    positions.set(
      id,
      start ? { x: lerp(start.x, target.x, t), y: lerp(start.y, target.y, t) } : target,
    );
  }
  const haloById = new Map(from.halos.map((h) => [h.id, h]));
  const halos = to.halos.map((h) => {
    const s = haloById.get(h.id);
    if (!s) return h;
    return {
      ...h,
      cx: lerp(s.cx, h.cx, t),
      cy: lerp(s.cy, h.cy, t),
      rx: lerp(s.rx, h.rx, t),
      ry: lerp(s.ry, h.ry, t),
      labelX: lerp(s.labelX, h.labelX, t),
      labelY: lerp(s.labelY, h.labelY, t),
    };
  });
  const orbitByCenter = new Map(from.orbits.map((o) => [o.centerId, o]));
  const orbits = to.orbits.map((o) => {
    const s = orbitByCenter.get(o.centerId);
    if (!s) return o;
    return {
      ...o,
      cx: lerp(s.cx, o.cx, t),
      cy: lerp(s.cy, o.cy, t),
      rx: lerp(s.rx, o.rx, t),
      ry: lerp(s.ry, o.ry, t),
    };
  });
  return { positions, halos, orbits };
}

/** Semantic zoom: below this scale the cards show only the name and status. */
export const COMPACT_ZOOM_THRESHOLD = 0.62;

/* ---- Minimap projection (pure math so click/drag navigation is exact and testable) -------- */

export interface MinimapProjection {
  scale: number;
  originX: number;
  originY: number;
  worldMinX: number;
  worldMinY: number;
  worldWidth: number;
  worldHeight: number;
}

export interface MinimapRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Fits `bounds` (with extra breathing margin) inside a minimap box of `width × height`.
 */
export function computeMinimapProjection(
  bounds: GraphBounds,
  width: number,
  height: number,
  pad = 10,
  worldMargin = 48,
): MinimapProjection {
  const worldMinX = bounds.minX - worldMargin;
  const worldMinY = bounds.minY - worldMargin;
  const worldWidth = Math.max(1, bounds.width + worldMargin * 2);
  const worldHeight = Math.max(1, bounds.height + worldMargin * 2);
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const scale = Math.min(innerW / worldWidth, innerH / worldHeight);
  const usedW = worldWidth * scale;
  const usedH = worldHeight * scale;
  return {
    scale,
    originX: pad + (innerW - usedW) / 2,
    originY: pad + (innerH - usedH) / 2,
    worldMinX,
    worldMinY,
    worldWidth,
    worldHeight,
  };
}

export function worldToMinimap(proj: MinimapProjection, wx: number, wy: number): NodePosition {
  return {
    x: proj.originX + (wx - proj.worldMinX) * proj.scale,
    y: proj.originY + (wy - proj.worldMinY) * proj.scale,
  };
}

export function minimapToWorld(proj: MinimapProjection, mx: number, my: number): NodePosition {
  return {
    x: proj.worldMinX + (mx - proj.originX) / proj.scale,
    y: proj.worldMinY + (my - proj.originY) / proj.scale,
  };
}

/** Projects the visible canvas viewport into minimap coordinates, clamped to the minimap box. */
export function computeMinimapViewportRect(
  proj: MinimapProjection,
  viewport: ViewportTransform,
  containerWidth: number,
  containerHeight: number,
  minimapWidth: number,
  minimapHeight: number,
): MinimapRect {
  const safeScale = Math.max(0.05, viewport.scale);
  const visMinX = -viewport.x / safeScale;
  const visMinY = -viewport.y / safeScale;
  const visMaxX = (containerWidth - viewport.x) / safeScale;
  const visMaxY = (containerHeight - viewport.y) / safeScale;

  const tl = worldToMinimap(proj, visMinX, visMinY);
  const br = worldToMinimap(proj, visMaxX, visMaxY);

  const x1 = Math.max(2, Math.min(minimapWidth - 2, tl.x));
  const y1 = Math.max(2, Math.min(minimapHeight - 2, tl.y));
  const x2 = Math.max(2, Math.min(minimapWidth - 2, br.x));
  const y2 = Math.max(2, Math.min(minimapHeight - 2, br.y));

  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.max(8, Math.abs(x2 - x1)),
    height: Math.max(8, Math.abs(y2 - y1)),
  };
}
