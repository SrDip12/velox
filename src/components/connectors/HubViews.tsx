import type { ReactNode } from "react";
import { AlertTriangle, ArrowRight, Globe, Package, Plus, PlugZap, SearchX, Sparkles } from "lucide-react";
import { t } from "../../i18n";
import {
  connectedConnectors,
  featuredConnectors,
  groupByCategory,
  hubStatus,
} from "../../lib/connectors";
import type { ConnectorInfo, ConnectorPack } from "../../lib/connectorsTypes";
import { CardSkeleton, ConnectorCard, FeaturedCard, FeaturedSkeleton, type OpenConnector } from "./HubCards";
import { CATEGORY_ICONS, categoryLabel, HubEmpty } from "./hubBits";
import { PackCard } from "./HubPacks";
import { HubRow } from "./HubRow";

const GRID = "grid gap-3 grid-cols-[repeat(auto-fill,minmax(256px,1fr))]";

const smallButton =
  "h-8 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer";
const smallPrimary =
  "h-8 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] text-[length:var(--velox-text-sm)] font-medium hover:brightness-110 transition cursor-pointer";

function SectionHeader({ icon, title, count, aside }: { icon?: ReactNode; title: string; count?: number; aside?: ReactNode }) {
  return (
    <header className="flex items-center gap-2 min-w-0">
      {icon && <span className="text-[var(--velox-ink-muted)] [&>svg]:w-4 [&>svg]:h-4 shrink-0">{icon}</span>}
      <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] truncate">{title}</h3>
      {count !== undefined && (
        <span className="text-[length:var(--velox-text-sm)] tabular-nums text-[var(--velox-ink-faint)]">{count}</span>
      )}
      {aside && <div className="ml-auto shrink-0">{aside}</div>}
    </header>
  );
}

function CategoryIcon({ category }: { category: string }) {
  const Icon = CATEGORY_ICONS[category] ?? Globe;
  return <Icon />;
}

function Grid({ items, onOpen }: { items: readonly ConnectorInfo[]; onOpen: OpenConnector }) {
  return (
    <div className={GRID}>
      {items.map((c) => (
        <ConnectorCard key={c.id} connector={c} onOpen={onOpen} />
      ))}
    </div>
  );
}

/** Featured row, packs row, then every category. */
export function DiscoverView({
  connectors,
  packs,
  onOpen,
  onStartPack,
}: {
  connectors: readonly ConnectorInfo[];
  packs: readonly ConnectorPack[];
  onOpen: OpenConnector;
  onStartPack: (pack: ConnectorPack) => void;
}) {
  const featured = featuredConnectors(connectors);
  const groups = groupByCategory(connectors);
  return (
    <div className="flex flex-col gap-8">
      {featured.length > 0 && (
        <HubRow
          title={t("connectorsHub.featured.title")}
          subtitle={t("connectorsHub.featured.subtitle")}
          icon={<Sparkles />}
        >
          {featured.map((c) => (
            <FeaturedCard key={c.id} connector={c} onOpen={onOpen} />
          ))}
        </HubRow>
      )}
      {packs.length > 0 && (
        <HubRow title={t("connectorsHub.packs.title")} subtitle={t("connectorsHub.packs.subtitle")} icon={<Package />}>
          {packs.map((p) => (
            <PackCard key={p.id} pack={p} connectors={connectors} onStart={onStartPack} />
          ))}
        </HubRow>
      )}
      {groups.map((g) => (
        <section key={g.category} className="flex flex-col gap-3">
          <SectionHeader icon={<CategoryIcon category={g.category} />} title={categoryLabel(g.category)} count={g.items.length} />
          <Grid items={g.items} onOpen={onOpen} />
        </section>
      ))}
    </div>
  );
}

export function CategoryView({
  category,
  connectors,
  onOpen,
}: {
  category: string;
  connectors: readonly ConnectorInfo[];
  onOpen: OpenConnector;
}) {
  const items = connectors.filter((c) => c.category === category);
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader icon={<CategoryIcon category={category} />} title={categoryLabel(category)} count={items.length} />
      <Grid items={items} onOpen={onOpen} />
    </section>
  );
}

/** Everything connected, the ones needing attention first, with a one-line summary. */
export function ConnectedView({
  connectors,
  onOpen,
  onDiscover,
}: {
  connectors: readonly ConnectorInfo[];
  onOpen: OpenConnector;
  onDiscover: () => void;
}) {
  const items = connectedConnectors(connectors);
  if (items.length === 0) {
    return (
      <HubEmpty icon={PlugZap} title={t("connectorsHub.connected.emptyTitle")} hint={t("connectorsHub.connected.emptyHint")}>
        <button type="button" onClick={onDiscover} className={smallPrimary}>
          {t("connectorsHub.connected.goDiscover")}
        </button>
      </HubEmpty>
    );
  }
  const running = items.filter((c) => c.runtime.running).length;
  const attention = items.filter((c) => hubStatus(c) === "attention").length;
  const summary = [
    t("connectorsHub.connected.summaryRunning", { count: running }),
    ...(attention > 0
      ? [attention === 1 ? t("connectorsHub.nav.attentionOne") : t("connectorsHub.nav.attentionMany", { count: attention })]
      : []),
  ].join(" · ");
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        icon={<PlugZap />}
        title={t("connectorsHub.nav.connected")}
        count={items.length}
        aside={<span className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">{summary}</span>}
      />
      <Grid items={items} onOpen={onOpen} />
    </section>
  );
}

export interface RegistrySearchHint {
  count: number;
  hasMore: boolean;
}

function RegistrySearchBanner({
  hint,
  onOpenRegistry,
}: {
  hint: RegistrySearchHint;
  onOpenRegistry: () => void;
}) {
  const label = hint.hasMore
    ? t("connectorsHub.search.registryMorePlus", { count: hint.count })
    : hint.count === 1
      ? t("connectorsHub.search.registryMoreOne")
      : t("connectorsHub.search.registryMore", { count: hint.count });
  return (
    <button
      type="button"
      onClick={onOpenRegistry}
      className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border)] bg-[var(--velox-elevated)] hover:border-[var(--velox-accent)] hover:bg-[var(--velox-hover)] transition-colors cursor-pointer text-left"
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <Globe className="w-4 h-4 shrink-0 text-[var(--velox-accent-soft)]" />
        <span className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)] truncate">{label}</span>
      </span>
      <ArrowRight className="w-4 h-4 shrink-0 text-[var(--velox-accent-soft)]" />
    </button>
  );
}

export function SearchView({
  query,
  results,
  registryHint,
  onOpen,
  onClear,
  onCustom,
  onOpenRegistry,
}: {
  query: string;
  results: readonly ConnectorInfo[];
  registryHint: RegistrySearchHint | null;
  onOpen: OpenConnector;
  onClear: () => void;
  onCustom: () => void;
  onOpenRegistry: () => void;
}) {
  const q = query.trim();
  if (results.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <HubEmpty icon={SearchX} title={t("connectorsHub.search.empty", { query: q })} hint={t("connectorsHub.search.emptyHint")}>
          {registryHint && registryHint.count > 0 && (
            <button type="button" onClick={onOpenRegistry} className={smallPrimary}>
              <Globe className="w-3.5 h-3.5" />
              {registryHint.hasMore
                ? t("connectorsHub.search.registryMorePlus", { count: registryHint.count })
                : registryHint.count === 1
                  ? t("connectorsHub.search.registryMoreOne")
                  : t("connectorsHub.search.registryMore", { count: registryHint.count })}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onCustom}
            className={registryHint && registryHint.count > 0 ? smallButton : smallPrimary}
          >
            <Plus className="w-3.5 h-3.5" />
            {t("connectors.custom.title")}
          </button>
          <button type="button" onClick={onClear} className={smallButton}>
            {t("connectorsHub.search.clear")}
          </button>
        </HubEmpty>
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-4">
      <p role="status" className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
        {results.length === 1
          ? t("connectorsHub.search.resultsOne", { query: q })
          : t("connectorsHub.search.results", { count: results.length, query: q })}
      </p>
      <Grid items={results} onOpen={onOpen} />
      {registryHint && registryHint.count > 0 && (
        <RegistrySearchBanner hint={registryHint} onOpenRegistry={onOpenRegistry} />
      )}
    </section>
  );
}

export function LoadingView() {
  return (
    <div className="flex flex-col gap-8" aria-busy="true" aria-label={t("connectors.loading")}>
      <div className="flex flex-col gap-3">
        <div className="h-4 w-28 rounded bg-[var(--velox-tint)] animate-pulse motion-reduce:animate-none" />
        <div className="flex gap-3 overflow-hidden pt-1 pb-2">
          {Array.from({ length: 5 }, (_, i) => (
            <FeaturedSkeleton key={i} />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="h-4 w-20 rounded bg-[var(--velox-tint)] animate-pulse motion-reduce:animate-none" />
        <div className={GRID}>
          {Array.from({ length: 6 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function LoadErrorView({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <HubEmpty icon={AlertTriangle} title={t("connectors.loadError", { error })}>
      <button type="button" onClick={onRetry} className={smallButton}>
        {t("connectorsHub.retry")}
      </button>
    </HubEmpty>
  );
}
