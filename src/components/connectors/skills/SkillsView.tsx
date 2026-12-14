import { memo, useMemo, useState, type MouseEvent } from "react";
import {
  AlertTriangle,
  FolderGit2,
  FolderOpen,
  Globe,
  Loader2,
  SearchX,
  Sparkles,
} from "lucide-react";
import { getLocale, t, useT } from "../../../i18n";
import { localized } from "../../../lib/connectors";
import { errorText } from "../../../lib/sharedMcp";
import { getSkillsApi } from "../../../lib/skillsApi";
import type { SkillInfo, SkillsOverview } from "../../../lib/skillsTypes";
import { Badge } from "../../ui";
import { HubEmpty } from "../hubBits";
import { HubRow } from "../HubRow";
import { primaryButton, secondaryButton } from "../styles";
import type { InstallSkillMode } from "./InstallSkillDialog";
import {
  SKILL_CATEGORY_ICONS,
  SkillAuthorLine,
  SkillStatusBadge,
  SkillTile,
  skillAgentsSummary,
  skillCategoryLabel,
  skillTileColor,
} from "./SkillBits";
import {
  applySkillFilters,
  featuredSkills,
  skillCategoryCounts,
  skillCounts,
  type SkillStatusFilter,
} from "./skillsHelpers";

const SKILL_GRID = "grid gap-3 grid-cols-[repeat(auto-fill,minmax(268px,1fr))]";

const cardFrame =
  "group relative flex flex-col rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] cursor-pointer transition-[border-color,background-color,box-shadow,translate] duration-[var(--velox-dur-base)] ease-[var(--velox-ease-out)] hover:-translate-y-px hover:border-[var(--velox-border-strong)] hover:shadow-[var(--velox-shadow-popover)] has-[[data-hub-card]:focus-visible]:border-[var(--velox-accent)] has-[[data-hub-card]:focus-visible]:shadow-[0_0_0_1px_var(--velox-accent)] motion-reduce:hover:translate-y-0";

const actionBase =
  "relative h-7 px-3 shrink-0 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-md)] text-[length:var(--velox-text-sm)] font-medium transition-colors duration-[var(--velox-dur-fast)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

const ACTION = {
  install:
    "border border-[color-mix(in_srgb,var(--velox-accent)_38%,transparent)] text-[var(--velox-accent-soft)] hover:bg-[color-mix(in_srgb,var(--velox-accent)_14%,transparent)]",
  installPrimary: "bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] hover:brightness-110",
  open: "border border-[var(--velox-border)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)]",
} as const;

const SkillCard = memo(function SkillCard({
  skill,
  installing,
  onOpen,
  onQuickInstall,
}: {
  skill: SkillInfo;
  installing: boolean;
  onOpen: (id: string) => void;
  onQuickInstall: (skill: SkillInfo) => void;
}) {
  useT();
  const locale = getLocale();
  const onAction = (e: MouseEvent) => {
    e.stopPropagation();
    if (skill.installed) onOpen(skill.id);
    else onQuickInstall(skill);
  };

  return (
    <article
      onClick={() => onOpen(skill.id)}
      className={`${cardFrame} h-[156px] p-3.5 gap-2 hover:bg-[var(--velox-hover)]`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <SkillTile skill={skill} size={38} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0 h-[20px]">
            <button
              type="button"
              data-hub-card=""
              onClick={(e) => {
                e.stopPropagation();
                onOpen(skill.id);
              }}
              className="min-w-0 text-left truncate cursor-pointer focus-visible:outline-none text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)]"
            >
              {skill.name}
            </button>
            <span className="ml-auto shrink-0">
              <SkillStatusBadge skill={skill} />
            </span>
          </div>
          <SkillAuthorLine skill={skill} className="mt-0.5 h-[16px]" />
        </div>
      </div>

      <p className="text-[length:var(--velox-text-sm)] leading-[1.45] text-[var(--velox-ink-muted)] line-clamp-2">
        {localized(skill.description, locale)}
      </p>

      <div className="mt-auto flex items-center gap-2 min-w-0">
        <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
          {skill.installed ? (
            <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] truncate">
              {skillAgentsSummary(skill)}
            </span>
          ) : (
            <Badge outline>{skillCategoryLabel(skill.category)}</Badge>
          )}
        </div>
        <button
          type="button"
          tabIndex={-1}
          disabled={installing}
          onClick={onAction}
          className={`${actionBase} ${skill.installed ? ACTION.open : ACTION.install}`}
        >
          {installing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {skill.installed
            ? t("connectorsHub.card.open")
            : installing
              ? t("skillsHub.installingShort")
              : t("skillsHub.card.install")}
        </button>
      </div>
    </article>
  );
});

const FeaturedSkillCard = memo(function FeaturedSkillCard({
  skill,
  installing,
  onOpen,
  onQuickInstall,
}: {
  skill: SkillInfo;
  installing: boolean;
  onOpen: (id: string) => void;
  onQuickInstall: (skill: SkillInfo) => void;
}) {
  useT();
  const locale = getLocale();
  const color = skillTileColor(skill);
  const onAction = (e: MouseEvent) => {
    e.stopPropagation();
    if (skill.installed) onOpen(skill.id);
    else onQuickInstall(skill);
  };

  return (
    <article
      onClick={() => onOpen(skill.id)}
      className={`${cardFrame} w-[296px] h-[214px] shrink-0 snap-start p-4 gap-2 overflow-hidden`}
      style={{
        backgroundImage: `linear-gradient(145deg, color-mix(in srgb, ${color} 17%, transparent) 0%, color-mix(in srgb, ${color} 4%, transparent) 55%, transparent 100%)`,
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <SkillTile skill={skill} size={44} />
        <SkillStatusBadge skill={skill} />
      </div>

      <div className="min-w-0 mt-0.5">
        <button
          type="button"
          data-hub-card=""
          onClick={(e) => {
            e.stopPropagation();
            onOpen(skill.id);
          }}
          className="block max-w-full text-left truncate cursor-pointer focus-visible:outline-none text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] leading-tight"
        >
          {skill.name}
        </button>
        <SkillAuthorLine skill={skill} className="mt-0.5 h-[16px]" />
      </div>

      <p className="text-[length:var(--velox-text-sm)] leading-[1.45] text-[var(--velox-ink-muted)] line-clamp-2">
        {localized(skill.description, locale)}
      </p>

      <div className="mt-auto flex items-center gap-2 min-w-0">
        <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
          {skill.installed ? (
            <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] truncate">
              {skillAgentsSummary(skill)}
            </span>
          ) : (
            <Badge outline>{skillCategoryLabel(skill.category)}</Badge>
          )}
        </div>
        <button
          type="button"
          tabIndex={-1}
          disabled={installing}
          onClick={onAction}
          className={`${actionBase} ${skill.installed ? ACTION.open : ACTION.installPrimary}`}
        >
          {installing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {skill.installed
            ? t("connectorsHub.card.open")
            : installing
              ? t("skillsHub.installingShort")
              : t("skillsHub.card.install")}
        </button>
      </div>
    </article>
  );
});

const pulse = "animate-pulse motion-reduce:animate-none rounded bg-[var(--velox-tint)]";

function SkillsSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className="flex gap-3 overflow-hidden pt-1 pb-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            className="w-[296px] h-[214px] shrink-0 p-4 flex flex-col gap-2.5 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)]"
          >
            <div className={`${pulse} w-11 h-11 rounded-[var(--velox-radius-md)]`} />
            <div className={`${pulse} h-3.5 w-2/5`} />
            <div className={`${pulse} h-2.5 w-1/4`} />
            <div className={`${pulse} h-2.5 w-full`} />
            <div className={`${pulse} h-2.5 w-3/4`} />
            <div className="mt-auto flex items-center justify-between">
              <div className={`${pulse} h-4 w-20`} />
              <div className={`${pulse} h-7 w-20 rounded-[var(--velox-radius-md)]`} />
            </div>
          </div>
        ))}
      </div>
      <div className={SKILL_GRID}>
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className="h-[156px] p-3.5 flex flex-col gap-2.5 rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)]"
          >
            <div className="flex items-start gap-2.5">
              <div className={`${pulse} w-[38px] h-[38px] rounded-[var(--velox-radius-md)]`} />
              <div className="flex-1 flex flex-col gap-1.5 pt-1">
                <div className={`${pulse} h-3 w-1/2`} />
                <div className={`${pulse} h-2.5 w-1/3`} />
              </div>
            </div>
            <div className={`${pulse} h-2.5 w-full`} />
            <div className={`${pulse} h-2.5 w-4/5`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * First-class Skills catalog inside the Hub: Featured row, status tabs (All / Installed / Discovered),
 * category chips, search integration, 1-click install, and GitHub / local folder import actions.
 */
export function SkillsView({
  overview,
  loadError,
  query,
  onRetry,
  onOverview,
  onOpenSkill,
  onInstallMode,
  onClearSearch,
}: {
  overview: SkillsOverview | null;
  loadError: string | null;
  query: string;
  onRetry: () => void;
  onOverview: (next: SkillsOverview) => void;
  onOpenSkill: (id: string) => void;
  onInstallMode: (mode: InstallSkillMode) => void;
  onClearSearch: () => void;
}) {
  useT();
  const locale = getLocale();
  const [status, setStatus] = useState<SkillStatusFilter>("all");
  const [category, setCategory] = useState<string>("all");
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const skills = overview?.skills ?? null;
  const counts = useMemo(() => (skills ? skillCounts(skills) : null), [skills]);
  const categories = useMemo(() => (skills ? skillCategoryCounts(skills) : []), [skills]);
  const featured = useMemo(() => (skills ? featuredSkills(skills) : []), [skills]);
  const filtered = useMemo(
    () =>
      skills
        ? applySkillFilters(skills, {
            query,
            status,
            category,
            lang: locale,
            categoryLabel: skillCategoryLabel,
          })
        : [],
    [skills, query, status, category, locale],
  );

  const quickInstall = async (skill: SkillInfo) => {
    if (!overview) return;
    if (overview.targets.length === 0) {
      onOpenSkill(skill.id);
      return;
    }
    setInstallingId(skill.id);
    setActionError(null);
    try {
      const res = await getSkillsApi().installCatalogSkill(
        skill.id,
        overview.targets.map((tg) => tg.id),
      );
      onOverview(res.overview);
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setInstallingId(null);
    }
  };

  if (loadError) {
    return (
      <HubEmpty icon={AlertTriangle} title={t("skillsHub.loadError", { error: loadError })}>
        <button type="button" onClick={onRetry} className={secondaryButton}>
          {t("connectorsHub.retry")}
        </button>
      </HubEmpty>
    );
  }

  const isDefaultBrowse = !query.trim() && status === "all" && category === "all";

  return (
    <div className="flex flex-col gap-5">
      {/* Section header + Add own actions */}
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
            <Sparkles className="w-4 h-4 text-[var(--velox-accent-soft)] shrink-0" />
            {t("skillsHub.title")}
          </h3>
          <p className="mt-0.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
            {t("skillsHub.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button type="button" onClick={() => onInstallMode("github")} className={secondaryButton}>
            <FolderGit2 className="w-3.5 h-3.5" />
            {t("skillsHub.install.fromGithub")}
          </button>
          <button type="button" onClick={() => onInstallMode("folder")} className={secondaryButton}>
            <FolderOpen className="w-3.5 h-3.5" />
            {t("skillsHub.install.fromFolder")}
          </button>
        </div>
      </header>

      {!skills || !counts ? (
        <SkillsSkeleton />
      ) : (
        <>
          {/* Status filter pills + Category filter chips */}
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <div
                role="tablist"
                aria-label={t("skillsHub.filter.statusAria")}
                className="inline-flex rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] p-0.5"
              >
                {(
                  [
                    { id: "all", label: t("skillsHub.filter.all"), count: counts.total },
                    { id: "installed", label: t("skillsHub.filter.installed"), count: counts.installed },
                    { id: "discovered", label: t("skillsHub.filter.discovered"), count: counts.discovered },
                  ] as const
                ).map((item) => {
                  const active = status === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setStatus(item.id)}
                      className={`h-7 px-3 inline-flex items-center gap-1.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-sm)] transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                          : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
                      }`}
                    >
                      <span>{item.label}</span>
                      <span className="text-[length:var(--velox-text-xs)] tabular-nums text-[var(--velox-ink-faint)]">
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label={t("skillsHub.filter.categoryAria")}>
              <button
                type="button"
                onClick={() => setCategory("all")}
                aria-pressed={category === "all"}
                className={`h-7 px-2.5 rounded-full border text-[length:var(--velox-text-xs)] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  category === "all"
                    ? "border-[var(--velox-accent)] bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                    : "border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:border-[var(--velox-border)]"
                }`}
              >
                {t("skillsHub.filter.allCategories")}
              </button>
              {categories.map(({ category: cat, count }) => {
                const Icon = SKILL_CATEGORY_ICONS[cat] ?? Globe;
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(active ? "all" : cat)}
                    aria-pressed={active}
                    className={`h-7 px-2.5 rounded-full border text-[length:var(--velox-text-xs)] inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? "border-[var(--velox-accent)] bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                        : "border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:border-[var(--velox-border)]"
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span>{skillCategoryLabel(cat)}</span>
                    <span className="tabular-nums text-[var(--velox-ink-faint)]">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--velox-radius-md)] border border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] px-3.5 py-2.5 text-[length:var(--velox-text-sm)] text-[var(--velox-danger-text)]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{actionError}</span>
            </div>
          )}

          {/* Featured row in default browse */}
          {isDefaultBrowse && featured.length > 0 && (
            <HubRow
              title={t("skillsHub.featured.title")}
              subtitle={t("skillsHub.featured.subtitle")}
              icon={<Sparkles />}
            >
              {featured.map((skill) => (
                <FeaturedSkillCard
                  key={skill.id}
                  skill={skill}
                  installing={installingId === skill.id}
                  onOpen={onOpenSkill}
                  onQuickInstall={(s) => void quickInstall(s)}
                />
              ))}
            </HubRow>
          )}

          {/* Main grid or empty state */}
          {filtered.length === 0 ? (
            <HubEmpty
              icon={SearchX}
              title={
                query.trim()
                  ? t("skillsHub.empty.search", { query: query.trim() })
                  : status === "discovered"
                    ? t("skillsHub.empty.discovered")
                    : t("skillsHub.empty.filtered")
              }
              hint={t("skillsHub.empty.hint")}
            >
              <button
                type="button"
                onClick={() => {
                  setStatus("all");
                  setCategory("all");
                  if (query.trim()) onClearSearch();
                }}
                className={secondaryButton}
              >
                {t("skillsHub.empty.reset")}
              </button>
              <button type="button" onClick={() => onInstallMode("github")} className={primaryButton}>
                <FolderGit2 className="w-3.5 h-3.5" />
                {t("skillsHub.install.fromGithub")}
              </button>
            </HubEmpty>
          ) : (
            <section className="flex flex-col gap-3">
              <header className="flex items-center gap-2">
                <h4 className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)]">
                  {query.trim()
                    ? filtered.length === 1
                      ? t("connectorsHub.search.resultsOne", { query: query.trim() })
                      : t("connectorsHub.search.results", { count: filtered.length, query: query.trim() })
                    : category !== "all"
                      ? skillCategoryLabel(category)
                      : status === "installed"
                        ? t("skillsHub.filter.installed")
                        : status === "discovered"
                          ? t("skillsHub.filter.discovered")
                          : t("skillsHub.catalogHeading")}
                </h4>
                {!query.trim() && (
                  <span className="text-[length:var(--velox-text-sm)] tabular-nums text-[var(--velox-ink-faint)]">
                    {filtered.length}
                  </span>
                )}
              </header>
              <div className={SKILL_GRID}>
                {filtered.map((skill) => (
                  <SkillCard
                    key={skill.id}
                    skill={skill}
                    installing={installingId === skill.id}
                    onOpen={onOpenSkill}
                    onQuickInstall={(s) => void quickInstall(s)}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
