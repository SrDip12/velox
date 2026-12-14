import type { ReactNode } from "react";
import { Compass, Download, Globe, PlugZap, Plus, Sparkles, type LucideIcon } from "lucide-react";
import { t } from "../../i18n";
import { categoryCounts, connectedCount, needsAttention } from "../../lib/connectors";
import type { ConnectorInfo } from "../../lib/connectorsTypes";
import { CATEGORY_ICONS, categoryLabel } from "./hubBits";

export type HubSection =
  | { kind: "discover" }
  | { kind: "connected" }
  | { kind: "skills" }
  | { kind: "category"; category: string }
  | { kind: "registry" };

export function sameSection(a: HubSection, b: HubSection): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== "category" || a.category === (b as { category: string }).category;
}

function NavItem({
  icon: Icon,
  label,
  active,
  onClick,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`relative w-full h-8 px-2.5 flex items-center gap-2.5 rounded-[var(--velox-radius-md)] text-left text-[length:var(--velox-text-md)] transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
        active
          ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
          : "text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)]"
      }`}
    >
      {active && (
        <span aria-hidden="true" className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[var(--velox-accent)]" />
      )}
      <Icon className={`w-4 h-4 shrink-0 ${active ? "text-[var(--velox-accent-soft)]" : "text-[var(--velox-ink-muted)]"}`} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}

function Count({ n }: { n: number }) {
  return <span className="text-[length:var(--velox-text-xs)] tabular-nums text-[var(--velox-ink-faint)]">{n}</span>;
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <p className="px-2.5 pt-4 pb-1.5 text-[length:var(--velox-text-xs)] font-medium uppercase tracking-[0.06em] text-[var(--velox-ink-faint)]">
      {children}
    </p>
  );
}

const skeletonRow = "h-8 mx-1 rounded-[var(--velox-radius-md)] bg-[var(--velox-tint)] animate-pulse motion-reduce:animate-none";

/** Left navigation of the hub: Discover, Connected (count), categories, MCP Registry, add your own. */
export function HubNav({
  connectors,
  skillsInstalledCount,
  section,
  searching,
  onSection,
  onCustom,
  onImport,
}: {
  connectors: readonly ConnectorInfo[] | null;
  skillsInstalledCount: number | null;
  section: HubSection;
  /** While a global connector search is shown, no connector section is highlighted. */
  searching: boolean;
  onSection: (s: HubSection) => void;
  onCustom: () => void;
  onImport: () => void;
}) {
  const is = (s: HubSection) => !searching && sameSection(section, s);
  const connected = connectors ? connectedCount(connectors) : 0;
  const attention = connectors ? connectors.filter(needsAttention).length : 0;
  return (
    <nav
      aria-label={t("connectorsHub.nav.aria")}
      className="w-[224px] shrink-0 flex flex-col border-r border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)]"
    >
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3 flex flex-col gap-0.5">
        <NavItem
          icon={Compass}
          label={t("connectorsHub.nav.discover")}
          active={is({ kind: "discover" })}
          onClick={() => onSection({ kind: "discover" })}
        />
        <NavItem
          icon={PlugZap}
          label={t("connectorsHub.nav.connected")}
          active={is({ kind: "connected" })}
          onClick={() => onSection({ kind: "connected" })}
          trailing={
            <span className="flex items-center gap-1.5">
              {attention > 0 && (
                <span
                  title={
                    attention === 1
                      ? t("connectorsHub.nav.attentionOne")
                      : t("connectorsHub.nav.attentionMany", { count: attention })
                  }
                  className="w-1.5 h-1.5 rounded-full bg-[var(--velox-danger)]"
                />
              )}
              {connectors && <Count n={connected} />}
            </span>
          }
        />
        <NavItem
          icon={Sparkles}
          label={t("skillsHub.nav.skills")}
          active={is({ kind: "skills" })}
          onClick={() => onSection({ kind: "skills" })}
          trailing={skillsInstalledCount !== null ? <Count n={skillsInstalledCount} /> : undefined}
        />
        <Heading>{t("connectorsHub.nav.categories")}</Heading>
        {connectors
          ? categoryCounts(connectors).map(({ category, count }) => (
              <NavItem
                key={category}
                icon={CATEGORY_ICONS[category] ?? Globe}
                label={categoryLabel(category)}
                active={is({ kind: "category", category })}
                onClick={() => onSection({ kind: "category", category })}
                trailing={<Count n={count} />}
              />
            ))
          : Array.from({ length: 9 }, (_, i) => <div key={i} aria-hidden="true" className={skeletonRow} />)}
        <Heading>{t("connectorsHub.nav.sources")}</Heading>
        <NavItem
          icon={Globe}
          label={t("connectorsHub.nav.registry")}
          active={is({ kind: "registry" })}
          onClick={() => onSection({ kind: "registry" })}
        />
      </div>
      <div className="shrink-0 px-2.5 py-2.5 border-t border-[var(--velox-border-subtle)] flex flex-col gap-0.5">
        <p className="px-2.5 pb-1 text-[length:var(--velox-text-xs)] font-medium uppercase tracking-[0.06em] text-[var(--velox-ink-faint)]">
          {t("connectorsHub.nav.addOwn")}
        </p>
        <NavItem icon={Plus} label={t("connectors.custom.add")} active={false} onClick={onCustom} />
        <NavItem icon={Download} label={t("connectors.import.button")} active={false} onClick={onImport} />
      </div>
    </nav>
  );
}
