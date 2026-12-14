import { memo, useMemo, type RefObject } from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { useT } from "../../i18n";
import type { GraphNodeModel } from "../../lib/sessionGraph";
import {
  EMPTY_GRAPH_FILTERS,
  hasActiveGraphFilters,
  type GraphFilters,
  type GraphStateFilter,
} from "../../lib/sessionGraphQuery";
import { AGENT_DISPLAY_NAMES } from "../../lib/sessionTitles";
import type { AgentKind } from "../../types/ipc";

export interface GraphSearchBarProps {
  inputRef: RefObject<HTMLInputElement | null>;
  filters: GraphFilters;
  allNodes: readonly GraphNodeModel[];
  matchedCount: number;
  onChange: (next: GraphFilters) => void;
  onJumpNextMatch: () => void;
}

export const GraphSearchBar = memo(function GraphSearchBar({
  inputRef,
  filters,
  allNodes,
  matchedCount,
  onChange,
  onJumpNextMatch,
}: GraphSearchBarProps) {
  const t = useT();
  const active = hasActiveGraphFilters(filters);

  const workspaces = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const n of allNodes) {
      if (!seen.has(n.workspaceName)) {
        seen.add(n.workspaceName);
        list.push(n.workspaceName);
      }
    }
    return list;
  }, [allNodes]);

  const agents = useMemo(() => {
    const seen = new Set<AgentKind>();
    const list: AgentKind[] = [];
    for (const n of allNodes) {
      const kind = n.session.activeAgent ?? n.session.agentKind;
      if (!seen.has(kind)) {
        seen.add(kind);
        list.push(kind);
      }
    }
    return list;
  }, [allNodes]);

  const selectCls =
    "h-7 px-2 rounded-md bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[11.5px] text-[var(--velox-ink-secondary)] focus:outline-none focus:border-[var(--velox-accent)] cursor-pointer max-w-[168px] truncate";

  return (
    <div className="shrink-0 min-h-9 px-4 py-1 bg-[var(--velox-surface)]/80 border-b border-[var(--velox-border-subtle)] flex flex-wrap items-center gap-2 select-none z-20">
      {/* Search box */}
      <div className="relative flex items-center flex-1 min-w-[180px] max-w-[300px]">
        <Search className="pointer-events-none absolute left-2.5 w-3.5 h-3.5 text-[var(--velox-ink-muted)]" />
        <input
          ref={inputRef}
          type="text"
          value={filters.query}
          onChange={(e) => onChange({ ...filters, query: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onJumpNextMatch();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              if (filters.query) onChange({ ...filters, query: "" });
              else e.currentTarget.blur();
            }
          }}
          placeholder={t("graph.u.search.placeholder")}
          className="w-full h-7 pl-8 pr-7 rounded-md bg-[var(--velox-canvas)]/70 border border-[var(--velox-border)] focus:border-[var(--velox-accent)] text-[12px] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)] focus:outline-none"
        />
        {filters.query && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, query: "" })}
            aria-label={t("graph.u.search.clear")}
            className="absolute right-1.5 h-5 w-5 flex items-center justify-center rounded text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {workspaces.length > 1 && (
          <select
            aria-label={t("graph.u.filter.allWorkspaces")}
            value={filters.workspace}
            onChange={(e) => onChange({ ...filters, workspace: e.target.value })}
            className={selectCls}
          >
            <option value="">{t("graph.u.filter.allWorkspaces")}</option>
            {workspaces.map((ws) => (
              <option key={ws} value={ws}>
                {ws}
              </option>
            ))}
          </select>
        )}

        {agents.length > 1 && (
          <select
            aria-label={t("graph.u.filter.allAgents")}
            value={filters.agent}
            onChange={(e) => onChange({ ...filters, agent: e.target.value as AgentKind | "" })}
            className={selectCls}
          >
            <option value="">{t("graph.u.filter.allAgents")}</option>
            {agents.map((kind) => (
              <option key={kind} value={kind}>
                {AGENT_DISPLAY_NAMES[kind]}
              </option>
            ))}
          </select>
        )}

        <select
          aria-label={t("graph.u.filter.allStates")}
          value={filters.state}
          onChange={(e) => onChange({ ...filters, state: e.target.value as GraphStateFilter })}
          className={selectCls}
        >
          <option value="all">{t("graph.u.filter.allStates")}</option>
          <option value="working">{t("graph.u.state.working")}</option>
          <option value="waiting">{t("graph.u.state.waiting")}</option>
          <option value="needsYou">{t("graph.u.state.needsYou")}</option>
          <option value="sleeping">{t("graph.u.state.sleeping")}</option>
          <option value="keepAwake">{t("graph.u.keepAwake")}</option>
        </select>

        {active && (
          <>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums ${
                matchedCount === 0
                  ? "bg-[var(--velox-danger-bg)] text-[var(--velox-danger-text)]"
                  : "bg-[var(--velox-active)] text-[var(--velox-ink)]"
              }`}
            >
              {matchedCount === 0
                ? t("graph.u.search.noMatches")
                : t("graph.u.search.matches", { matched: matchedCount, total: allNodes.length })}
            </span>

            <button
              type="button"
              onClick={() => onChange(EMPTY_GRAPH_FILTERS)}
              title={t("graph.u.filter.reset")}
              className="h-7 px-2 rounded-md bg-[var(--velox-pill-bg)] hover:bg-[var(--velox-hover)] border border-[var(--velox-pill-border)] text-[11px] font-medium text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden md:inline">{t("graph.u.filter.reset")}</span>
            </button>
          </>
        )}
      </div>

      {/* Subtle keyboard shortcuts hint on wide screens */}
      <span className="hidden xl:inline ml-auto text-[10.5px] text-[var(--velox-ink-faint)] truncate">
        {t("graph.u.shortcuts.hint")}
      </span>
    </div>
  );
});
