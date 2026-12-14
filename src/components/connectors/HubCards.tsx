import { memo, type MouseEvent } from "react";
import { getLocale, t, useT } from "../../i18n";
import { hubStatus, localized } from "../../lib/connectors";
import type { ConnectorInfo } from "../../lib/connectorsTypes";
import { BRAND_ICONS } from "./brandIcons";
import { ConnectorTile, tileColor } from "./ConnectorTile";
import { SetupBadge, StatusBadge, usageLine, VendorLine } from "./hubBits";

/** "connect" opens the setup of a connector that is off; "open" a connected one. */
export type OpenIntent = "connect" | "open";
export type OpenConnector = (id: string, intent: OpenIntent) => void;

const actionBase =
  "relative h-7 px-3 shrink-0 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] text-[length:var(--velox-text-sm)] font-medium transition-colors duration-[var(--velox-dur-fast)] cursor-pointer";

const ACTION = {
  connect:
    "border border-[color-mix(in_srgb,var(--velox-accent)_38%,transparent)] text-[var(--velox-accent-soft)] hover:bg-[color-mix(in_srgb,var(--velox-accent)_14%,transparent)]",
  connectPrimary: "bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] hover:brightness-110",
  review:
    "border border-[var(--velox-danger-border)] text-[var(--velox-danger-text)] hover:bg-[var(--velox-danger-bg)]",
  open: "border border-[var(--velox-border)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)]",
} as const;

function CardAction({
  connector,
  onOpen,
  primary,
}: {
  connector: ConnectorInfo;
  onOpen: OpenConnector;
  primary?: boolean;
}) {
  const status = hubStatus(connector);
  const intent: OpenIntent = status === "off" ? "connect" : "open";
  const look =
    status === "off" ? (primary ? ACTION.connectPrimary : ACTION.connect) : status === "attention" ? ACTION.review : ACTION.open;
  const label =
    status === "off"
      ? t("connectorsHub.card.connect")
      : status === "attention"
        ? t("connectorsHub.card.review")
        : t("connectorsHub.card.open");
  return (
    <button
      type="button"
      // The card's name button is the keyboard stop; this one is the visible shortcut for the mouse.
      tabIndex={-1}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
        onOpen(connector.id, intent);
      }}
      className={`${actionBase} ${look}`}
    >
      {label}
    </button>
  );
}

/**
 * The card's keyboard target: the connector name. Arrow keys move between `[data-hub-card]`
 * buttons (see ConnectorsHub), Enter opens. The whole card is clickable with the mouse.
 */
function NameButton({ connector, onOpen, className }: { connector: ConnectorInfo; onOpen: OpenConnector; className: string }) {
  const intent: OpenIntent = connector.state === "off" ? "connect" : "open";
  return (
    <button
      type="button"
      data-hub-card=""
      aria-label={
        intent === "connect"
          ? t("connectorsHub.card.connectAria", { name: connector.name })
          : t("connectorsHub.card.openAria", { name: connector.name })
      }
      onClick={(e) => {
        e.stopPropagation();
        onOpen(connector.id, intent);
      }}
      className={`min-w-0 text-left truncate cursor-pointer focus-visible:outline-none ${className}`}
    >
      {connector.name}
    </button>
  );
}

const cardFrame =
  "group relative flex flex-col rounded-[var(--velox-radius-lg)] border bg-[var(--velox-elevated)] cursor-pointer transition-[border-color,background-color,box-shadow,translate] duration-[var(--velox-dur-base)] ease-[var(--velox-ease-out)] hover:-translate-y-px hover:border-[var(--velox-border-strong)] hover:shadow-[var(--velox-shadow-popover)] has-[[data-hub-card]:focus-visible]:border-[var(--velox-accent)] has-[[data-hub-card]:focus-visible]:shadow-[0_0_0_1px_var(--velox-accent)] motion-reduce:hover:translate-y-0";

/** Grid card: logo, name, vendor, two lines of description, setup or usage, and one action. */
export const ConnectorCard = memo(function ConnectorCard({
  connector,
  onOpen,
}: {
  connector: ConnectorInfo;
  onOpen: OpenConnector;
}) {
  useT();
  const locale = getLocale();
  const connected = connector.state !== "off";
  const attention = hubStatus(connector) === "attention";
  return (
    <article
      onClick={() => onOpen(connector.id, connected ? "open" : "connect")}
      className={`${cardFrame} h-[150px] p-3.5 gap-2 ${
        attention ? "border-[var(--velox-danger-border)]" : "border-[var(--velox-border-subtle)]"
      } hover:bg-[var(--velox-hover)]`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <ConnectorTile connector={connector} size={38} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 h-[20px]">
            <NameButton
              connector={connector}
              onOpen={onOpen}
              className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)]"
            />
            <span className="ml-auto shrink-0">
              <StatusBadge connector={connector} />
            </span>
          </div>
          <VendorLine connector={connector} className="mt-0.5 h-[16px]" />
        </div>
      </div>
      <p className="text-[length:var(--velox-text-sm)] leading-[1.45] text-[var(--velox-ink-muted)] line-clamp-2">
        {localized(connector.description, locale)}
      </p>
      <div className="mt-auto flex items-center gap-2 min-w-0">
        <div className="min-w-0 flex-1 flex items-center">
          {connected ? (
            <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] truncate">
              {usageLine(connector)}
            </span>
          ) : (
            <SetupBadge connector={connector} />
          )}
        </div>
        <CardAction connector={connector} onOpen={onOpen} />
      </div>
    </article>
  );
});

/** Big card for the "Featured" row: brand-tinted, with a faint oversized logo behind. */
export const FeaturedCard = memo(function FeaturedCard({
  connector,
  onOpen,
}: {
  connector: ConnectorInfo;
  onOpen: OpenConnector;
}) {
  useT();
  const locale = getLocale();
  const connected = connector.state !== "off";
  const color = tileColor(connector);
  const brand = connector.custom ? undefined : BRAND_ICONS[connector.id];
  return (
    <article
      onClick={() => onOpen(connector.id, connected ? "open" : "connect")}
      className={`${cardFrame} w-[296px] h-[214px] shrink-0 snap-start p-4 gap-2 overflow-hidden border-[var(--velox-border-subtle)]`}
      style={{
        backgroundImage: `linear-gradient(145deg, color-mix(in srgb, ${color} 17%, transparent) 0%, color-mix(in srgb, ${color} 4%, transparent) 55%, transparent 100%)`,
      }}
    >
      {brand && (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute -right-5 -top-5 w-[112px] h-[112px] opacity-[0.07] transition-transform duration-[var(--velox-dur-base)] ease-[var(--velox-ease-out)] group-hover:scale-105 group-hover:-rotate-3 motion-reduce:transition-none"
          fill={color}
        >
          <path d={brand.path} />
        </svg>
      )}
      <div className="flex items-start justify-between gap-2">
        <ConnectorTile connector={connector} size={44} />
        <StatusBadge connector={connector} />
      </div>
      <div className="min-w-0 mt-0.5">
        <NameButton
          connector={connector}
          onOpen={onOpen}
          className="block max-w-full text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] leading-tight"
        />
        <VendorLine connector={connector} className="mt-0.5 h-[16px]" />
      </div>
      <p className="text-[length:var(--velox-text-sm)] leading-[1.45] text-[var(--velox-ink-muted)] line-clamp-2">
        {localized(connector.description, locale)}
      </p>
      <div className="mt-auto flex items-center gap-2 min-w-0">
        <div className="min-w-0 flex-1 flex items-center">
          {connected ? (
            <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] truncate">
              {usageLine(connector)}
            </span>
          ) : (
            <SetupBadge connector={connector} />
          )}
        </div>
        <CardAction connector={connector} onOpen={onOpen} primary />
      </div>
    </article>
  );
});

const pulse = "animate-pulse motion-reduce:animate-none rounded bg-[var(--velox-tint)]";

/** Same box as ConnectorCard, so the grid does not jump when data arrives. */
export function CardSkeleton() {
  return (
    <div aria-hidden="true" className="h-[150px] p-3.5 flex flex-col gap-2.5 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)]">
      <div className="flex items-start gap-2.5">
        <div className={`${pulse} w-[38px] h-[38px] rounded-[var(--velox-radius-md)]`} />
        <div className="flex-1 flex flex-col gap-1.5 pt-1">
          <div className={`${pulse} h-3 w-1/2`} />
          <div className={`${pulse} h-2.5 w-1/3`} />
        </div>
      </div>
      <div className={`${pulse} h-2.5 w-full`} />
      <div className={`${pulse} h-2.5 w-4/5`} />
      <div className="mt-auto flex items-center justify-between">
        <div className={`${pulse} h-4 w-24`} />
        <div className={`${pulse} h-7 w-20 rounded-[var(--velox-radius-md)]`} />
      </div>
    </div>
  );
}

export function FeaturedSkeleton() {
  return (
    <div aria-hidden="true" className="w-[296px] h-[214px] shrink-0 p-4 flex flex-col gap-2.5 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)]">
      <div className={`${pulse} w-11 h-11 rounded-[var(--velox-radius-md)]`} />
      <div className={`${pulse} h-3.5 w-2/5 mt-0.5`} />
      <div className={`${pulse} h-2.5 w-1/4`} />
      <div className={`${pulse} h-2.5 w-full`} />
      <div className={`${pulse} h-2.5 w-3/4`} />
      <div className="mt-auto flex items-center justify-between">
        <div className={`${pulse} h-4 w-24`} />
        <div className={`${pulse} h-7 w-24 rounded-[var(--velox-radius-md)]`} />
      </div>
    </div>
  );
}
