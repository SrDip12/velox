import type { ReactNode } from "react";
import {
  AppWindow,
  BadgeCheck,
  BookOpen,
  Cloud,
  CodeXml,
  CreditCard,
  Database,
  Globe,
  KeyRound,
  ListChecks,
  MessagesSquare,
  MousePointerClick,
  Palette,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  SquareKanban,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { t, type MessageKey } from "../../i18n";
import { hubStatus, setupKind, type HubStatus, type SetupKind } from "../../lib/connectors";
import type { ConnectorInfo } from "../../lib/connectorsTypes";
import { formatMemory } from "../../lib/sharedMcp";
import { Badge, type BadgeTone } from "../ui";

/** One icon per contract category (sidebar, section headers). */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  code: CodeXml,
  projects: SquareKanban,
  docs: BookOpen,
  data: Database,
  cloud: Cloud,
  design: Palette,
  productivity: ListChecks,
  communication: MessagesSquare,
  search: ScanSearch,
  web: Globe,
  browser: AppWindow,
  ai: Sparkles,
  finance: CreditCard,
  custom: Wrench,
};

export function categoryLabel(category: string): string {
  const key = `connectors.category.${category}` as MessageKey;
  const label = t(key);
  return label === key ? category : label;
}

const STATUS: Record<Exclude<HubStatus, "off">, { tone: BadgeTone; key: MessageKey }> = {
  attention: { tone: "danger", key: "connectors.state.error" },
  degraded: { tone: "warning", key: "connectorsHub.status.degraded" },
  running: { tone: "success", key: "connectorsHub.status.running" },
  asleep: { tone: "neutral", key: "connectorsHub.status.asleep" },
};

function statusTitle(c: ConnectorInfo, status: HubStatus): string | undefined {
  if (status === "attention") return c.error ?? c.runtime.lastError ?? undefined;
  if (status === "degraded") return c.runtime.lastError ?? undefined;
  if (status === "running") return t("connectorsHub.status.runningTitle", { mb: formatMemory(c.runtime.memoryMb) });
  if (status === "asleep") return t("connectorsHub.status.asleepTitle");
  return undefined;
}

/** Live state of a connected connector; nothing for one that is not connected. */
export function StatusBadge({ connector }: { connector: ConnectorInfo }) {
  const status = hubStatus(connector);
  if (status === "off") return null;
  const { tone, key } = STATUS[status];
  return (
    <Badge
      tone={tone}
      title={statusTitle(connector, status)}
      icon={<span className="block w-1.5 h-1.5 rounded-full bg-current" />}
    >
      {t(key)}
    </Badge>
  );
}

const SETUP: Record<SetupKind, { icon: LucideIcon; label: MessageKey; title: MessageKey }> = {
  oneClick: { icon: MousePointerClick, label: "connectorsHub.setup.oneClick", title: "connectorsHub.setup.oneClickTitle" },
  token: { icon: KeyRound, label: "connectorsHub.setup.token", title: "connectorsHub.setup.tokenTitle" },
  setup: { icon: SlidersHorizontal, label: "connectorsHub.setup.setup", title: "connectorsHub.setup.setupTitle" },
  none: { icon: Zap, label: "connectorsHub.setup.none", title: "connectorsHub.setup.noneTitle" },
};

/** What connecting takes: one-click sign-in, a token, one setting, or nothing. */
export function SetupBadge({ connector }: { connector: ConnectorInfo }) {
  const s = SETUP[setupKind(connector)];
  const Icon = s.icon;
  return (
    <Badge outline title={t(s.title)} icon={<Icon />}>
      {t(s.label)}
    </Badge>
  );
}

/** Vendor line: "GitHub · Official", "Community", or just the vendor. */
export function VendorLine({ connector, className = "" }: { connector: ConnectorInfo; className?: string }) {
  const vendor =
    connector.vendor === "Community" ? t("connectorsHub.card.community") : (connector.vendor ?? null);
  if (!vendor && !connector.official) return null;
  return (
    <div className={`flex items-center gap-1.5 min-w-0 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] ${className}`}>
      {vendor && <span className="truncate">{vendor}</span>}
      {connector.official && (
        <Badge
          tone="accent"
          title={t("connectorsHub.card.officialTitle", { vendor: connector.vendor ?? connector.name })}
          icon={<BadgeCheck />}
        >
          {t("connectorsHub.card.official")}
        </Badge>
      )}
    </div>
  );
}

/** Small grey line for connected cards: "In 3 agents · 61 MB". */
export function usageLine(c: ConnectorInfo): string {
  const agents = c.installedIn.length;
  const where = agents === 1 ? t("connectors.card.agentsOne") : t("connectors.card.agentsMany", { count: agents });
  return c.runtime.running ? `${where} · ${formatMemory(c.runtime.memoryMb)}` : where;
}

/** Centered empty / error state for a hub section. */
export function HubEmpty({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: LucideIcon;
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-3 py-16 px-6 animate-velox-fade-in">
      <span className="w-12 h-12 rounded-[var(--velox-radius-lg)] flex items-center justify-center bg-[var(--velox-tint)] border border-[var(--velox-border-subtle)] text-[var(--velox-ink-muted)]">
        <Icon className="w-5 h-5" />
      </span>
      <div className="flex flex-col gap-1 max-w-[420px]">
        <p className="text-[length:var(--velox-text-md)] font-medium text-[var(--velox-ink)]">{title}</p>
        {hint && <p className="text-[length:var(--velox-text-sm)] leading-relaxed text-[var(--velox-ink-muted)]">{hint}</p>}
      </div>
      {children && <div className="flex items-center gap-2 mt-1">{children}</div>}
    </div>
  );
}
