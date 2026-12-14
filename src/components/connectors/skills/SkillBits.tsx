import {
  BadgeCheck,
  BookOpen,
  CodeXml,
  FolderGit2,
  HardDrive,
  Layout,
  ListChecks,
  Lock,
  Palette,
  ServerCog,
  Sparkles,
  TestTube2,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { t, type MessageKey } from "../../../i18n";
import { isDarkColor } from "../../../lib/connectors";
import type { SkillInfo, SkillOrigin, SkillTarget } from "../../../lib/skillsTypes";
import { Badge } from "../../ui";

export const SKILL_CATEGORY_ICONS: Record<string, LucideIcon> = {
  coding: CodeXml,
  frontend: Layout,
  testing: TestTube2,
  docs: BookOpen,
  devops: ServerCog,
  design: Palette,
  productivity: ListChecks,
  custom: Wrench,
};

export function skillCategoryLabel(category: string): string {
  const key = `skillsHub.category.${category}` as MessageKey;
  const label = t(key);
  return label === key ? category : label;
}

export function skillTargetLabel(target: SkillTarget): string {
  switch (target.kind) {
    case "claude":
      return target.profile
        ? t("connectors.dialog.target.claudeProfile", { profile: target.profile })
        : t("connectors.dialog.target.claude");
    case "antigravity":
      return t("connectors.dialog.target.antigravity");
    case "codex":
      return t("connectors.dialog.target.codex");
    case "openCode":
      return t("connectors.dialog.target.opencode");
  }
}

export function skillTileColor(skill: Pick<SkillInfo, "icon">): string {
  const color = skill.icon.color || "#6366f1";
  return isDarkColor(color) ? "var(--velox-ink)" : color;
}

/** Monogram tile styled identically to ConnectorTile, with near-black contrast protection. */
export function SkillTile({
  skill,
  size = 38,
}: {
  skill: Pick<SkillInfo, "icon">;
  size?: number;
}) {
  const color = skillTileColor(skill);
  return (
    <div
      aria-hidden="true"
      className="shrink-0 rounded-[var(--velox-radius-md)] flex items-center justify-center border select-none"
      style={{
        width: size,
        height: size,
        background: `color-mix(in srgb, ${color} 14%, transparent)`,
        borderColor: `color-mix(in srgb, ${color} 24%, transparent)`,
      }}
    >
      <span
        className="font-semibold"
        style={{ color, fontSize: Math.round(size * 0.36), letterSpacing: "-0.02em" }}
      >
        {skill.icon.letter}
      </span>
    </div>
  );
}

export function SkillStatusBadge({ skill }: { skill: SkillInfo }) {
  if (skill.origin === "discovered") {
    return (
      <Badge tone="warning" icon={<Lock />} title={t("skillsHub.status.manualTitle")}>
        {t("skillsHub.status.manual")}
      </Badge>
    );
  }
  if (skill.installed) {
    return (
      <Badge
        tone="success"
        icon={<span className="block w-1.5 h-1.5 rounded-full bg-current" />}
        title={t("skillsHub.status.installedTitle", { count: skill.installedIn.length })}
      >
        {t("skillsHub.status.installed")}
      </Badge>
    );
  }
  return null;
}

export function SkillAuthorLine({ skill, className = "" }: { skill: SkillInfo; className?: string }) {
  const author = skill.author ?? (skill.origin === "discovered" ? t("skillsHub.origin.discovered") : null);
  if (!author && !skill.official) return null;
  return (
    <div
      className={`flex items-center gap-1.5 min-w-0 text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] ${className}`}
    >
      {author && <span className="truncate">{author}</span>}
      {skill.official && (
        <Badge
          tone="accent"
          title={t("connectorsHub.card.officialTitle", { vendor: skill.author ?? skill.name })}
          icon={<BadgeCheck />}
        >
          {t("connectorsHub.card.official")}
        </Badge>
      )}
    </div>
  );
}

export function SkillOriginBadge({ origin }: { origin: SkillOrigin }) {
  if (origin === "catalog") {
    return (
      <Badge outline icon={<Sparkles />}>
        {t("skillsHub.origin.catalog")}
      </Badge>
    );
  }
  if (origin === "github") {
    return (
      <Badge outline tone="info" icon={<FolderGit2 />}>
        GitHub
      </Badge>
    );
  }
  if (origin === "local") {
    return (
      <Badge outline icon={<HardDrive />}>
        {t("skillsHub.origin.local")}
      </Badge>
    );
  }
  return (
    <Badge tone="warning" icon={<Lock />}>
      {t("skillsHub.origin.discovered")}
    </Badge>
  );
}

export function skillAgentsSummary(skill: SkillInfo): string {
  const n = skill.installedIn.length;
  if (n === 0) return t("skillsHub.card.noAgents");
  return n === 1 ? t("connectors.card.agentsOne") : t("connectors.card.agentsMany", { count: n });
}
