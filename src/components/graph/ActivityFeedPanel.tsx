import { memo, useMemo } from "react";
import { Activity, AlertCircle, ArrowRight, CheckCircle2, X } from "lucide-react";
import { useT } from "../../i18n";
import type { GraphNodeModel } from "../../lib/sessionGraph";
import type { SessionGraphMessage } from "../../types/ipc";
import { AgentIcon } from "../icons/AgentIcons";
import { formatRelativeTime } from "./relativeTime";

export interface ActivityFeedPanelProps {
  messages: readonly SessionGraphMessage[];
  allNodes: readonly GraphNodeModel[];
  onFocusNode: (sessionId: string) => void;
  onClose: () => void;
}

const MAX_FEED_ITEMS = 60;

export const ActivityFeedPanel = memo(function ActivityFeedPanel({
  messages,
  allNodes,
  onFocusNode,
  onClose,
}: ActivityFeedPanelProps) {
  const t = useT();
  const nodeById = useMemo(() => new Map(allNodes.map((n) => [n.id, n])), [allNodes]);
  const items = useMemo(() => messages.slice(0, MAX_FEED_ITEMS), [messages]);

  return (
    <aside
      aria-label={t("graph.u.feed.title")}
      className="w-[308px] shrink-0 h-full bg-[var(--velox-surface)] border-l border-[var(--velox-border)] flex flex-col overflow-hidden animate-velox-slide-in z-[var(--velox-z-raised)]"
    >
      <div className="px-4 py-3 border-b border-[var(--velox-border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-4 h-4 text-[var(--velox-accent-soft)] shrink-0" />
          <h3 className="text-[13px] font-semibold text-[var(--velox-ink)] truncate">
            {t("graph.u.feed.title")}
          </h3>
          {items.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[var(--velox-pill-bg)] border border-[var(--velox-pill-border)] text-[10px] font-mono tabular-nums text-[var(--velox-ink-muted)] shrink-0">
              {items.length}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label={t("graph.u.feed.close")}
          title={t("graph.u.feed.close")}
          className="h-7 w-7 flex items-center justify-center rounded-md text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 text-[12px] text-[var(--velox-ink-muted)]">
            <Activity className="w-6 h-6 text-[var(--velox-ink-faint)] mb-2 opacity-60" />
            <span>{t("graph.u.feed.empty")}</span>
          </div>
        ) : (
          items.map((msg) => {
            const fromNode = nodeById.get(msg.fromSessionId);
            const toNode = nodeById.get(msg.toSessionId);
            const fromTitle = fromNode?.session.title ?? msg.fromSessionId.slice(0, 8);
            const toTitle = toNode?.session.title ?? msg.toSessionId.slice(0, 8);
            const failed = msg.status === "failed";
            const jumpTargetId = toNode ? toNode.id : fromNode ? fromNode.id : null;

            return (
              <div
                key={msg.id}
                onClick={() => {
                  if (jumpTargetId) onFocusNode(jumpTargetId);
                }}
                className={`rounded-xl bg-[var(--velox-card-bg)] border border-[var(--velox-border-subtle)] hover:border-[var(--velox-border-strong)] p-2.5 space-y-1.5 transition-colors ${
                  jumpTargetId ? "cursor-pointer" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex items-center gap-1 min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={!fromNode}
                      title={t("graph.u.feed.jumpTo", { title: fromTitle })}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (fromNode) onFocusNode(fromNode.id);
                      }}
                      className="inline-flex items-center gap-1 min-w-0 font-medium text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] truncate cursor-pointer disabled:cursor-default"
                    >
                      {fromNode && (
                        <AgentIcon
                          kind={fromNode.session.activeAgent ?? fromNode.session.agentKind}
                          className="w-3 h-3 shrink-0"
                          active={fromNode.session.status !== "sleeping"}
                        />
                      )}
                      <span className="truncate">{fromTitle}</span>
                    </button>

                    <ArrowRight className="w-3 h-3 text-[var(--velox-ink-faint)] shrink-0" />

                    <button
                      type="button"
                      disabled={!toNode}
                      title={t("graph.u.feed.jumpTo", { title: toTitle })}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (toNode) onFocusNode(toNode.id);
                      }}
                      className="inline-flex items-center gap-1 min-w-0 font-medium text-[var(--velox-ink)] hover:text-[var(--velox-accent-soft)] truncate cursor-pointer disabled:cursor-default"
                    >
                      {toNode && (
                        <AgentIcon
                          kind={toNode.session.activeAgent ?? toNode.session.agentKind}
                          className="w-3 h-3 shrink-0"
                          active={toNode.session.status !== "sleeping"}
                        />
                      )}
                      <span className="truncate">{toTitle}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 text-[10px] text-[var(--velox-ink-muted)] tabular-nums">
                    {failed ? (
                      <span
                        title={t("graph.panel.msgStatusFailed")}
                        className="text-[var(--velox-danger-text)]"
                      >
                        <AlertCircle className="w-3 h-3" />
                      </span>
                    ) : (
                      <span
                        title={t("graph.panel.msgStatusDelivered")}
                        className="text-[var(--velox-success-text)]"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                      </span>
                    )}
                    <span>{formatRelativeTime(t, msg.at)}</span>
                  </div>
                </div>

                {msg.preview && (
                  <p className="text-[11.5px] text-[var(--velox-ink-secondary)] leading-snug line-clamp-2 break-words">
                    {msg.preview}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
});
