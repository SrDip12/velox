import { memo, useCallback, useMemo, useRef } from "react";
import { useT } from "../../i18n";
import {
  WORKSPACE_PALETTES,
  type ConstellationHalo,
  type GraphBounds,
  type GraphEdgeModel,
  type GraphNodeModel,
  type NodePosition,
  type ViewportTransform,
} from "../../lib/sessionGraph";
import {
  computeMinimapProjection,
  computeMinimapViewportRect,
  minimapToWorld,
  worldToMinimap,
} from "../../lib/sessionGraphVisual";
import type { ColorMode } from "../../themes/types";
import { AGENT_RING_COLOR } from "./ConstellationNode";

export interface ConstellationMinimapProps {
  bounds: GraphBounds;
  nodes: readonly GraphNodeModel[];
  positions: ReadonlyMap<string, NodePosition>;
  edges: readonly GraphEdgeModel[];
  halos: readonly ConstellationHalo[];
  selectedId: string | null;
  viewport: ViewportTransform;
  containerSize: { width: number; height: number };
  colorMode: ColorMode;
  onPanToWorld: (wx: number, wy: number) => void;
}

const MINIMAP_W = 184;
const MINIMAP_H = 116;

export const ConstellationMinimap = memo(function ConstellationMinimap({
  bounds,
  nodes,
  positions,
  edges,
  halos,
  selectedId,
  viewport,
  containerSize,
  colorMode,
  onPanToWorld,
}: ConstellationMinimapProps) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef<number | null>(null);
  const isLight = colorMode === "light";

  const proj = useMemo(
    () => computeMinimapProjection(bounds, MINIMAP_W, MINIMAP_H),
    [bounds],
  );

  const viewportRect = useMemo(
    () =>
      computeMinimapViewportRect(
        proj,
        viewport,
        containerSize.width,
        containerSize.height,
        MINIMAP_W,
        MINIMAP_H,
      ),
    [proj, viewport, containerSize.width, containerSize.height],
  );

  const panFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      const world = minimapToWorld(proj, mx, my);
      onPanToWorld(world.x, world.y);
    },
    [proj, onPanToWorld],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      draggingRef.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      panFromClient(e.clientX, e.clientY);
    },
    [panFromClient],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (draggingRef.current !== e.pointerId) return;
      e.stopPropagation();
      panFromClient(e.clientX, e.clientY);
    },
    [panFromClient],
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (draggingRef.current !== e.pointerId) return;
    e.stopPropagation();
    draggingRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  return (
    <div
      data-constellation-interactive="minimap"
      aria-label={t("graph.u.minimap.aria")}
      className="absolute bottom-3 right-3 rounded-xl border border-[var(--velox-border-strong)] shadow-[var(--velox-shadow-popover)] backdrop-blur-md overflow-hidden z-[var(--velox-z-raised)]"
      style={{
        width: MINIMAP_W,
        height: MINIMAP_H,
        backgroundColor: isLight
          ? "rgba(255, 255, 255, 0.86)"
          : "color-mix(in srgb, var(--velox-surface) 88%, transparent)",
      }}
    >
      <svg
        ref={svgRef}
        width={MINIMAP_W}
        height={MINIMAP_H}
        viewBox={`0 0 ${MINIMAP_W} ${MINIMAP_H}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="block cursor-crosshair select-none"
      >
        {/* Workspace halos */}
        {halos.map((halo) => {
          const pal = WORKSPACE_PALETTES[halo.colorIndex] ?? WORKSPACE_PALETTES[0];
          const center = worldToMinimap(proj, halo.cx, halo.cy);
          return (
            <ellipse
              key={halo.id}
              cx={center.x}
              cy={center.y}
              rx={Math.max(4, halo.rx * proj.scale)}
              ry={Math.max(4, halo.ry * proj.scale)}
              fill={isLight ? pal.lightHalo : pal.darkHalo}
              stroke={isLight ? pal.lightBorder : pal.darkBorder}
              strokeWidth={0.8}
              strokeOpacity={0.7}
            />
          );
        })}

        {/* Edges */}
        {edges.map((edge) => {
          const a = positions.get(edge.source);
          const b = positions.get(edge.target);
          if (!a || !b) return null;
          const p1 = worldToMinimap(proj, a.x, a.y);
          const p2 = worldToMinimap(proj, b.x, b.y);
          return (
            <line
              key={edge.id}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke={edge.kind === "hierarchy" ? "var(--velox-accent)" : "var(--velox-ink-muted)"}
              strokeOpacity={edge.kind === "hierarchy" ? 0.55 : 0.28}
              strokeWidth={edge.kind === "hierarchy" ? 1.1 : 0.8}
            />
          );
        })}

        {/* Nodes */}
        {nodes.map((node) => {
          const pos = positions.get(node.id) ?? node.position;
          const pt = worldToMinimap(proj, pos.x, pos.y);
          const kind = node.session.activeAgent ?? node.session.agentKind;
          const color = AGENT_RING_COLOR[kind] ?? "var(--velox-accent)";
          const asleep = node.session.status === "sleeping" || node.session.status === "exited";
          const isSelected = selectedId === node.id;
          const r = node.role === "leader" ? 4.2 : node.role === "subleader" ? 3.2 : 2.5;
          return (
            <g key={node.id}>
              {isSelected && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={r + 2.8}
                  fill="none"
                  stroke="var(--velox-accent)"
                  strokeWidth={1.2}
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={r}
                fill={asleep ? "var(--velox-border-strong)" : color}
                fillOpacity={asleep ? 0.65 : 0.95}
              />
            </g>
          );
        })}

        {/* Active viewport frame */}
        <rect
          x={viewportRect.x}
          y={viewportRect.y}
          width={viewportRect.width}
          height={viewportRect.height}
          rx={3}
          fill="var(--velox-accent)"
          fillOpacity={isLight ? 0.1 : 0.13}
          stroke="var(--velox-accent)"
          strokeOpacity={0.75}
          strokeWidth={1.2}
          className="pointer-events-none"
        />
      </svg>
    </div>
  );
});
