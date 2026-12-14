import { memo } from "react";
import { ArrowRight, Check, Package, SkipForward, X } from "lucide-react";
import { getLocale, t, useT } from "../../i18n";
import { localized, packProgress, type PackRun } from "../../lib/connectors";
import type { ConnectorInfo, ConnectorPack } from "../../lib/connectorsTypes";
import { Badge, IconButton } from "../ui";
import { ConnectorTile } from "./ConnectorTile";

const MAX_LOGOS = 5;

/** A pack: name, description, its members' logos, progress and one button to connect the rest. */
export const PackCard = memo(function PackCard({
  pack,
  connectors,
  onStart,
}: {
  pack: ConnectorPack;
  connectors: readonly ConnectorInfo[];
  onStart: (pack: ConnectorPack) => void;
}) {
  useT();
  const locale = getLocale();
  const { members, connected, pending } = packProgress(pack, connectors);
  if (members.length === 0) return null;
  const total = members.length;
  const done = pending.length === 0;
  const shown = members.slice(0, MAX_LOGOS);
  const extra = members.length - shown.length;
  const label =
    connected === 0
      ? t("connectorsHub.pack.connectAll", { count: total })
      : pending.length === 1
        ? t("connectorsHub.pack.connectLast")
        : t("connectorsHub.pack.connectRest", { count: pending.length });
  return (
    <article className="w-[296px] h-[196px] shrink-0 snap-start p-4 flex flex-col gap-2 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] transition-[border-color,box-shadow] duration-[var(--velox-dur-base)] ease-[var(--velox-ease-out)] hover:border-[var(--velox-border-strong)] hover:shadow-[var(--velox-shadow-popover)]">
      <div className="flex items-center gap-1.5" title={members.map((m) => m.name).join(", ")}>
        {shown.map((m, i) => (
          <span
            key={m.id}
            className="rounded-[var(--velox-radius-md)] bg-[var(--velox-modal-bg)] ring-2 ring-[var(--velox-elevated)]"
            style={{ marginLeft: i === 0 ? 0 : -10 }}
          >
            <ConnectorTile connector={m} size={32} />
          </span>
        ))}
        {extra > 0 && (
          <span className="ml-1 text-[length:var(--velox-text-xs)] font-medium text-[var(--velox-ink-muted)] tabular-nums">
            +{extra}
          </span>
        )}
      </div>
      <div className="min-w-0 mt-1">
        <h4 className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)] truncate">
          {localized(pack.name, locale)}
        </h4>
        <p className="mt-0.5 text-[length:var(--velox-text-sm)] leading-[1.45] text-[var(--velox-ink-muted)] line-clamp-2">
          {localized(pack.description, locale)}
        </p>
      </div>
      <div className="mt-auto flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <div
            className="flex-1 h-1 rounded-full bg-[var(--velox-tint)] overflow-hidden"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={connected}
            aria-label={t("connectorsHub.pack.progress", { connected, total })}
          >
            <div
              className="h-full rounded-full bg-[var(--velox-success)] transition-[width] duration-[var(--velox-dur-base)]"
              style={{ width: `${(connected / total) * 100}%` }}
            />
          </div>
          <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] tabular-nums whitespace-nowrap">
            {t("connectorsHub.pack.progress", { connected, total })}
          </span>
        </div>
        {done ? (
          <Badge tone="success" size="sm" icon={<Check />} className="self-start">
            {t("connectorsHub.pack.done")}
          </Badge>
        ) : (
          <button
            type="button"
            onClick={() => onStart(pack)}
            className="self-start h-7 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] text-[length:var(--velox-text-sm)] font-medium hover:brightness-110 transition cursor-pointer"
          >
            {label}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </article>
  );
});

/**
 * Shown above the setup screen while a pack runs: which pack, where we are, the queue as dots,
 * and Skip / Next / Stop. "Next" lights up once the current connector is connected.
 */
export function PackRunBar({
  run,
  pack,
  connectors,
  onNext,
  onStop,
}: {
  run: PackRun;
  pack: ConnectorPack | undefined;
  connectors: readonly ConnectorInfo[];
  onNext: () => void;
  onStop: () => void;
}) {
  const locale = getLocale();
  const byId = new Map(connectors.map((c) => [c.id, c]));
  const current = byId.get(run.queue[run.index]);
  const currentDone = !!current && current.state !== "off";
  const last = run.index === run.queue.length - 1;
  return (
    <div
      role="region"
      aria-label={t("connectorsHub.run.aria")}
      className="shrink-0 flex items-center gap-3 px-5 py-2.5 border-b border-[var(--velox-border-subtle)] bg-[color-mix(in_srgb,var(--velox-accent)_7%,var(--velox-modal-bg))] animate-velox-fade-in"
    >
      <Package className="w-4 h-4 shrink-0 text-[var(--velox-accent-soft)]" />
      <div className="min-w-0 flex flex-col gap-1">
        <span className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)] truncate">
          {t("connectorsHub.run.title", {
            pack: pack ? localized(pack.name, locale) : run.packId,
            index: run.index + 1,
            total: run.queue.length,
          })}
        </span>
        <div className="flex items-center gap-1" aria-hidden="true">
          {run.queue.map((id, i) => {
            const c = byId.get(id);
            const ok = !!c && c.state !== "off";
            return (
              <span
                key={id}
                title={c?.name ?? id}
                className={`h-1.5 rounded-full transition-[width,background-color] duration-[var(--velox-dur-base)] ${
                  i === run.index ? "w-5" : "w-1.5"
                } ${
                  ok
                    ? "bg-[var(--velox-success)]"
                    : i === run.index
                      ? "bg-[var(--velox-accent)]"
                      : i < run.index
                        ? "bg-[var(--velox-ink-faint)]"
                        : "bg-[var(--velox-tint-strong)]"
                }`}
              />
            );
          })}
        </div>
      </div>
      <div className="flex-1" />
      {!currentDone && (
        <button
          type="button"
          onClick={onNext}
          className="h-7 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer"
        >
          <SkipForward className="w-3.5 h-3.5" />
          {t("connectorsHub.run.skip")}
        </button>
      )}
      {currentDone && (
        <button
          type="button"
          onClick={onNext}
          className="h-7 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] text-[length:var(--velox-text-sm)] font-medium hover:brightness-110 transition cursor-pointer animate-velox-pop-in"
        >
          {last ? t("connectorsHub.run.finish") : t("connectorsHub.run.next")}
          {last ? <Check className="w-3.5 h-3.5" /> : <ArrowRight className="w-3.5 h-3.5" />}
        </button>
      )}
      <IconButton label={t("connectorsHub.run.stop")} size="sm" onClick={onStop}>
        <X className="w-3.5 h-3.5" />
      </IconButton>
    </div>
  );
}
