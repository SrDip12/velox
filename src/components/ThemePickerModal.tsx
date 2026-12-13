import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Moon, Palette, Sparkles, Star, Sun } from "lucide-react";
import { THEME_OPTIONS } from "../themes/registry";
import { SCENE_INTENSITY_OPTIONS, type SceneIntensity } from "../themes/sceneIntensity";
import { useT, type MessageKey } from "../i18n";
import type { AgentThemeId, ColorMode, ThemeMeta, ThemePreference } from "../themes/types";
import {
  countThemesByFilter,
  filterThemeOptions,
  loadFavoriteThemes,
  resolveFilterPreviewMode,
  saveFavoriteThemes,
  toggleFavoriteTheme,
  type ThemeFilter,
} from "../lib/themePickerState";
import { createThemePreviewController } from "../lib/themePreview";
import { Badge, ModalShell } from "./ui";

export interface ThemePickerModalProps {
  open: boolean;
  onClose: () => void;
  selected: ThemePreference;
  colorMode: ColorMode;
  animatedBackgrounds: boolean;
  onSelectTheme: (pref: ThemePreference) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onToggleAnimated: () => void;
  sceneIntensity: SceneIntensity;
  onChangeSceneIntensity: (value: SceneIntensity) => void;
}

const VALID_THEME_IDS = new Set<string>(THEME_OPTIONS.map((opt) => opt.id));

const FILTER_TABS: readonly { id: ThemeFilter; labelKey: MessageKey }[] = [
  { id: "all", labelKey: "themes.filter.all" },
  { id: "dark", labelKey: "themes.filter.dark" },
  { id: "light", labelKey: "themes.filter.light" },
  { id: "animated", labelKey: "themes.filter.animated" },
  { id: "favorites", labelKey: "themes.filter.favorites" },
];

function getThemeDisplayLabel(
  meta: ThemeMeta,
  mode: ColorMode,
  t: ReturnType<typeof useT>,
): string {
  if (meta.id === "auto") return t("themes.label.auto");
  return mode === "light" ? (meta.lightLabel ?? meta.label) : meta.label;
}

function getThemeDescription(
  meta: ThemeMeta,
  mode: ColorMode,
  t: ReturnType<typeof useT>,
): string {
  return mode === "light" && meta.lightDescription
    ? t(`themes.descLight.${meta.id}` as MessageKey)
    : t(`themes.desc.${meta.id}` as MessageKey);
}

interface ThemeCardProps {
  meta: ThemeMeta;
  displayMode: ColorMode;
  active: boolean;
  isFavorite: boolean;
  previewThemeId: AgentThemeId;
  onSelect: () => void;
  onToggleFavorite: () => void;
  onPreviewStart: () => void;
}

function ThemeCard({
  meta,
  displayMode,
  active,
  isFavorite,
  previewThemeId,
  onSelect,
  onToggleFavorite,
  onPreviewStart,
}: ThemeCardProps) {
  const t = useT();
  const isLight = displayMode === "light";
  const swatches = isLight ? meta.lightSwatches : meta.swatches;
  const [, , accent, accentSoft] = swatches;
  const label = getThemeDisplayLabel(meta, displayMode, t);
  const description = getThemeDescription(meta, displayMode, t);
  const hasScene = meta.hasScene !== false;

  return (
    <div
      className="group relative"
      onMouseEnter={onPreviewStart}
    >
      <button
        type="button"
        onClick={onSelect}
        onFocus={onPreviewStart}
        aria-pressed={active}
        style={{
          borderColor: active ? accent : "var(--velox-border)",
          boxShadow: active
            ? `0 0 0 1px color-mix(in srgb, ${accent} 42%, transparent), 0 10px 24px -14px ${accent}`
            : undefined,
        }}
        className={`w-full h-full flex flex-col text-left p-2.5 rounded-[var(--velox-radius-lg)] border transition-all duration-[var(--velox-dur-fast)] active:scale-[0.985] cursor-pointer ${
          active
            ? "bg-[var(--velox-active)]"
            : "bg-[var(--velox-canvas)]/75 hover:bg-[var(--velox-elevated)] hover:border-[var(--velox-border-strong)]"
        }`}
      >
        {/* Live mini-UI preview driven by the theme's actual CSS tokens */}
        <div
          data-agent-theme={previewThemeId}
          data-color-mode={displayMode}
          className="relative w-full h-[76px] rounded-[var(--velox-radius-md)] border border-[var(--velox-border-strong)] bg-[var(--velox-canvas)] overflow-hidden flex flex-col select-none"
        >
          {/* Mini titlebar */}
          <div className="h-[15px] shrink-0 px-1.5 bg-[var(--velox-surface)] border-b border-[var(--velox-border)] flex items-center justify-between gap-1">
            <div className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--velox-accent)]" />
              <span className="h-1 w-7 rounded-full bg-[var(--velox-ink)]/55" />
            </div>
            <div className="flex items-center gap-1">
              <span className="h-1.5 w-4 rounded-full bg-[var(--velox-accent)]/30 border border-[var(--velox-accent)]/50" />
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--velox-ink-muted)]/45" />
            </div>
          </div>

          {/* Mini body: sidebar + terminal */}
          <div className="flex-1 min-h-0 flex">
            {/* Mini sidebar */}
            <div className="w-[30%] shrink-0 bg-[var(--velox-surface)] border-r border-[var(--velox-border)] p-1 flex flex-col gap-1">
              <div className="relative h-2.5 rounded-[3px] bg-[var(--velox-active)] border border-[var(--velox-border)] flex items-center pl-1.5 pr-1">
                <span className="absolute left-0 top-0.5 bottom-0.5 w-[2px] rounded-r-full bg-[var(--velox-accent)]" />
                <span className="h-1 w-full rounded-full bg-[var(--velox-ink)]/85" />
              </div>
              <div className="px-1 flex flex-col gap-1">
                <span className="h-1 w-4/5 rounded-full bg-[var(--velox-ink-muted)]/60" />
                <span className="h-1 w-3/5 rounded-full bg-[var(--velox-ink-muted)]/40" />
              </div>
            </div>

            {/* Mini terminal pane */}
            <div className="relative flex-1 p-1.5 flex flex-col justify-center gap-1.5 overflow-hidden">
              {hasScene && (
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute -right-3 -top-3 w-14 h-14 rounded-full ${
                    isLight ? "opacity-30" : "opacity-45"
                  }`}
                  style={{
                    background: `radial-gradient(circle, ${accent} 0%, ${accentSoft} 35%, transparent 72%)`,
                  }}
                />
              )}
              <div className="relative flex items-center gap-1">
                <span
                  aria-hidden="true"
                  className="text-[8px] leading-none font-mono font-bold text-[var(--velox-accent-soft)]"
                >
                  ❯
                </span>
                <span className="h-1 w-10 rounded-full bg-[var(--velox-accent)]" />
                <span className="h-1 w-5 rounded-full bg-[var(--velox-accent-soft)]/80" />
              </div>
              <div className="relative h-1 w-4/5 rounded-full bg-[var(--velox-ink)]/65" />
              <div className="relative h-1 w-3/5 rounded-full bg-[var(--velox-ink-muted)]/55" />
            </div>
          </div>

          {active && (
            <span
              className="absolute top-1 left-1 w-4 h-4 rounded-full flex items-center justify-center shadow"
              style={{
                backgroundColor: accent,
                color: isLight ? "#FFFFFF" : "#080B12",
              }}
            >
              <Check className="w-2.5 h-2.5 stroke-[3]" />
            </span>
          )}
        </div>

        {/* Title, metadata badges, and 4 palette swatches */}
        <div className="mt-2 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 min-w-0">
            <span
              title={label}
              className="text-[length:var(--velox-text-sm)] font-semibold text-[var(--velox-ink)] truncate"
            >
              {label}
            </span>
            {meta.isNew && (
              <Badge tone="accent" size="xs">
                {t("themes.badge.new")}
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {hasScene && (
              <span
                title={t("themes.badge.animated")}
                className="text-[var(--velox-ink-muted)] flex items-center"
              >
                <Sparkles className="w-2.5 h-2.5" />
              </span>
            )}
            {swatches.map((hex, idx) => (
              <span
                key={`${meta.id}-${idx}`}
                className={`w-2 h-2 rounded-full border ${
                  isLight ? "border-black/20" : "border-white/20"
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
        </div>

        <p
          title={description}
          className="mt-1 text-[11px] leading-snug text-[var(--velox-ink-muted)] line-clamp-2"
        >
          {description}
        </p>
      </button>

      {/* Sibling favorite star button (never nested inside the card <button>) */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite();
        }}
        aria-pressed={isFavorite}
        aria-label={
          isFavorite
            ? t("themes.favorite.remove", { name: label })
            : t("themes.favorite.add", { name: label })
        }
        title={
          isFavorite
            ? t("themes.favorite.remove", { name: label })
            : t("themes.favorite.add", { name: label })
        }
        className={`absolute top-4 right-4 h-6 w-6 flex items-center justify-center rounded-[var(--velox-radius-sm)] border transition-all duration-[var(--velox-dur-fast)] cursor-pointer ${
          isFavorite
            ? "bg-[var(--velox-modal-bg)]/90 border-[var(--velox-warning-border)] text-[var(--velox-warning)] opacity-100 shadow-xs"
            : "bg-[var(--velox-modal-bg)]/80 border-[var(--velox-border)] text-[var(--velox-ink-muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--velox-ink)]"
        }`}
      >
        <Star className={`w-3 h-3 ${isFavorite ? "fill-current" : ""}`} />
      </button>
    </div>
  );
}

export interface ThemeGalleryContentProps {
  selected: ThemePreference;
  colorMode: ColorMode;
  animatedBackgrounds: boolean;
  onSelectTheme: (pref: ThemePreference) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onToggleAnimated: () => void;
  sceneIntensity: SceneIntensity;
  onChangeSceneIntensity: (value: SceneIntensity) => void;
  /** When true, renders color mode & animation controls inline at the top (for embedded Settings tab). */
  showHeaderControls?: boolean;
  /** Optional callback to report the currently hovered theme label to the modal footer. */
  onPreviewLabelChange?: (label: string | null) => void;
}

export function ThemeGalleryContent({
  selected,
  colorMode,
  animatedBackgrounds,
  onSelectTheme,
  onChangeColorMode,
  onToggleAnimated,
  sceneIntensity,
  onChangeSceneIntensity,
  showHeaderControls = false,
  onPreviewLabelChange,
}: ThemeGalleryContentProps) {
  const t = useT();
  const [filter, setFilter] = useState<ThemeFilter>("all");
  const [favorites, setFavorites] = useState<ThemePreference[]>(() =>
    loadFavoriteThemes(VALID_THEME_IDS),
  );
  const previewCtrlRef = useRef(createThemePreviewController());

  // Always roll back any live hover preview if the gallery unmounts.
  useEffect(() => {
    const ctrl = previewCtrlRef.current;
    return () => {
      ctrl.restore();
    };
  }, []);

  const displayMode = resolveFilterPreviewMode(filter, colorMode);
  const favoriteSet = useMemo(() => new Set<ThemePreference>(favorites), [favorites]);
  const counts = useMemo(() => countThemesByFilter(THEME_OPTIONS, favorites), [favorites]);
  const visibleThemes = useMemo(
    () => filterThemeOptions(THEME_OPTIONS, filter, favorites),
    [filter, favorites],
  );

  const resolvePreviewId = useCallback((id: ThemePreference): AgentThemeId => {
    if (id !== "auto") return id;
    const baseline = previewCtrlRef.current.readBaselineTheme();
    return baseline || "claude";
  }, []);

  const handleToggleFavorite = useCallback((id: ThemePreference) => {
    setFavorites((prev) => {
      const next = toggleFavoriteTheme(prev, id);
      saveFavoriteThemes(next);
      return next;
    });
  }, []);

  const handlePreviewStart = useCallback(
    (meta: ThemeMeta) => {
      const resolvedId = resolvePreviewId(meta.id);
      previewCtrlRef.current.preview(resolvedId, displayMode);
      onPreviewLabelChange?.(getThemeDisplayLabel(meta, displayMode, t));
    },
    [displayMode, onPreviewLabelChange, resolvePreviewId, t],
  );

  const handlePreviewEnd = useCallback(() => {
    previewCtrlRef.current.restore();
    onPreviewLabelChange?.(null);
  }, [onPreviewLabelChange]);

  const handleSelectCard = useCallback(
    (meta: ThemeMeta) => {
      const resolvedId = resolvePreviewId(meta.id);
      previewCtrlRef.current.commit(resolvedId, displayMode);
      onPreviewLabelChange?.(null);
      if (displayMode !== colorMode) {
        onChangeColorMode(displayMode);
      }
      onSelectTheme(meta.id);
    },
    [colorMode, displayMode, onChangeColorMode, onPreviewLabelChange, onSelectTheme, resolvePreviewId],
  );

  const autoOpt = visibleThemes.find((opt) => opt.category === "auto");
  const customOpts = visibleThemes.filter((opt) => opt.category === "custom");
  const agentOpts = visibleThemes.filter((opt) => opt.category === "agent");
  const favoriteOpts =
    filter === "all" && favorites.length > 0
      ? THEME_OPTIONS.filter((opt) => favoriteSet.has(opt.id))
      : [];

  const renderCard = (meta: ThemeMeta, keyPrefix: string = filter) => (
    <ThemeCard
      key={`${keyPrefix}-${meta.id}`}
      meta={meta}
      displayMode={displayMode}
      active={selected === meta.id && displayMode === colorMode}
      isFavorite={favoriteSet.has(meta.id)}
      previewThemeId={resolvePreviewId(meta.id)}
      onSelect={() => handleSelectCard(meta)}
      onToggleFavorite={() => handleToggleFavorite(meta.id)}
      onPreviewStart={() => handlePreviewStart(meta)}
    />
  );

  return (
    <div className="space-y-4">
      {showHeaderControls && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-canvas)]/80 border border-[var(--velox-border-subtle)]">
          <div
            role="group"
            aria-label={t("themes.colorMode")}
            className={`h-7 p-0.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] inline-flex items-center ${
              colorMode === "light" ? "bg-[var(--velox-surface)]" : "bg-[var(--velox-canvas)]"
            }`}
          >
            <button
              type="button"
              onClick={() => onChangeColorMode("dark")}
              aria-pressed={colorMode === "dark"}
              className={`h-full px-2.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1 transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
                colorMode === "dark"
                  ? "bg-[var(--velox-active)] text-[var(--velox-ink)]"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Moon className="w-3 h-3" />
              <span>{t("themes.dark")}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeColorMode("light")}
              aria-pressed={colorMode === "light"}
              className={`h-full px-2.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1 transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
                colorMode === "light"
                  ? "bg-white text-[var(--velox-ink)] shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Sun className="w-3 h-3" />
              <span>{t("themes.light")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleAnimated}
            aria-pressed={animatedBackgrounds}
            className={`h-7 px-2.5 rounded-[var(--velox-radius-md)] border text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1.5 transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
              animatedBackgrounds
                ? "velox-accent-btn bg-[var(--velox-accent)]/15 border-[var(--velox-accent)]/35 text-[var(--velox-accent-text,var(--velox-accent-soft))]"
                : "bg-[var(--velox-canvas)] border-[var(--velox-border)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
            }`}
          >
            <Sparkles className="w-3 h-3" />
            <span>{animatedBackgrounds ? t("themes.animatedOn") : t("themes.animatedOff")}</span>
          </button>
        </div>
      )}

      {/* Filter pills + scene intensity row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label={t("themes.filter.aria")}
          className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-canvas)]/80 border border-[var(--velox-border)]"
        >
          {FILTER_TABS.map((tab) => {
            const isSelected = filter === tab.id;
            const count = counts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => {
                  handlePreviewEnd();
                  setFilter(tab.id);
                }}
                className={`h-7 px-2.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1.5 transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
                  isSelected
                    ? "bg-[var(--velox-active)] text-[var(--velox-ink)] shadow-xs"
                    : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)]/60"
                }`}
              >
                {tab.id === "favorites" && (
                  <Star
                    className={`w-3 h-3 ${
                      count > 0 ? "text-[var(--velox-warning)] fill-current" : ""
                    }`}
                  />
                )}
                {tab.id === "animated" && <Sparkles className="w-3 h-3" />}
                {tab.id === "dark" && <Moon className="w-3 h-3" />}
                {tab.id === "light" && <Sun className="w-3 h-3" />}
                <span>{t(tab.labelKey)}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </div>

        {animatedBackgrounds && (
          <div
            role="group"
            aria-label={t("themes.intensity.title")}
            title={t("themes.intensity.hint")}
            className="h-7 p-0.5 shrink-0 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)]/80 inline-flex items-center"
          >
            {SCENE_INTENSITY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeSceneIntensity(opt.id)}
                aria-pressed={sceneIntensity === opt.id}
                className={`h-full px-2 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
                  sceneIntensity === opt.id
                    ? "bg-[var(--velox-active)] text-[var(--velox-ink)]"
                    : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
                }`}
              >
                {t(`themes.intensity.${opt.id}`)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Cards container: leaving the grid cleanly rolls back any hover preview */}
      <div className="space-y-5" onMouseLeave={handlePreviewEnd}>
        {filter === "favorites" ? (
          visibleThemes.length === 0 ? (
            <div className="py-12 px-6 text-center rounded-[var(--velox-radius-lg)] bg-[var(--velox-canvas)]/60 border border-dashed border-[var(--velox-border-strong)]">
              <Star className="w-6 h-6 mx-auto text-[var(--velox-ink-muted)]" />
              <p className="mt-2.5 text-[length:var(--velox-text-md)] font-medium text-[var(--velox-ink)]">
                {t("themes.favorites.emptyTitle")}
              </p>
              <p className="mt-1 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
                {t("themes.favorites.emptyHint")}
              </p>
              <button
                type="button"
                onClick={() => setFilter("all")}
                className="mt-3.5 h-8 px-3.5 rounded-[var(--velox-radius-md)] bg-[var(--velox-elevated)] hover:bg-[var(--velox-hover)] border border-[var(--velox-border-strong)] text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)] transition-colors cursor-pointer"
              >
                {t("themes.favorites.browseAll")}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {visibleThemes.map((meta) => renderCard(meta, "favorites"))}
            </div>
          )
        ) : (
          <>
            {favoriteOpts.length > 0 && (
              <section>
                <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)] mb-2 flex items-center gap-1.5">
                  <Star className="w-3 h-3 text-[var(--velox-warning)] fill-current" />
                  <span>{t("themes.section.favorites")}</span>
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {favoriteOpts.map((meta) => renderCard(meta, "fav-pinned"))}
                </div>
              </section>
            )}

            {autoOpt && (
              <section>
                <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)] mb-2">
                  {t("themes.section.dynamic")}
                </h3>
                <div className="grid grid-cols-1">{renderCard(autoOpt)}</div>
              </section>
            )}

            {customOpts.length > 0 && (
              <section>
                <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)] mb-2">
                  {t("themes.section.custom")}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {customOpts.map((meta) => renderCard(meta))}
                </div>
              </section>
            )}

            {agentOpts.length > 0 && (
              <section>
                <h3 className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)] mb-2">
                  {t("themes.section.agents")}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {agentOpts.map((meta) => renderCard(meta))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function ThemePickerModal({
  open,
  onClose,
  selected,
  colorMode,
  animatedBackgrounds,
  onSelectTheme,
  onChangeColorMode,
  onToggleAnimated,
  sceneIntensity,
  onChangeSceneIntensity,
}: ThemePickerModalProps) {
  const t = useT();
  const [previewLabel, setPreviewLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!open) setPreviewLabel(null);
  }, [open]);

  const activeMeta = useMemo(
    () => THEME_OPTIONS.find((opt) => opt.id === selected) ?? THEME_OPTIONS[0],
    [selected],
  );
  const activeLabel = getThemeDisplayLabel(activeMeta, colorMode, t);

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={t("themes.title")}
      subtitle={t("themes.subtitle")}
      subtitleTitle={t("themes.subtitle")}
      icon={<Palette />}
      width="xl"
      titleId="velox-themes-title"
      className="velox-chrome-transition"
      headerActions={
        <>
          {/* Dark / Light mode segmented switch */}
          <div
            role="group"
            aria-label={t("themes.colorMode")}
            className={`h-7 p-0.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] inline-flex items-center ${
              colorMode === "light" ? "bg-[var(--velox-surface)]" : "bg-[var(--velox-canvas)]"
            }`}
          >
            <button
              type="button"
              onClick={() => onChangeColorMode("dark")}
              aria-pressed={colorMode === "dark"}
              className={`h-full px-2 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1 transition-all cursor-pointer ${
                colorMode === "dark"
                  ? "bg-[var(--velox-active)] text-[var(--velox-ink)] shadow-xs"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Moon className="w-3 h-3" />
              <span>{t("themes.dark")}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeColorMode("light")}
              aria-pressed={colorMode === "light"}
              className={`h-full px-2 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1 transition-all cursor-pointer ${
                colorMode === "light"
                  ? "bg-white text-[var(--velox-ink)] shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Sun className="w-3 h-3" />
              <span>{t("themes.light")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleAnimated}
            aria-pressed={animatedBackgrounds}
            className={`h-7 px-2.5 rounded-[var(--velox-radius-md)] border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              animatedBackgrounds
                ? "velox-accent-btn bg-[var(--velox-accent)]/15 border-[var(--velox-accent)]/35 text-[var(--velox-accent-text,var(--velox-accent-soft))]"
                : "bg-[var(--velox-canvas)] border-[var(--velox-border)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
            }`}
          >
            <Sparkles className="w-3 h-3" />
            <span>{animatedBackgrounds ? t("themes.animatedOn") : t("themes.animatedOff")}</span>
          </button>
        </>
      }
      footer={
        <div className="w-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${
                previewLabel ? "bg-[var(--velox-accent)]" : "bg-[var(--velox-success)]"
              }`}
            />
            <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] truncate">
              {previewLabel
                ? t("themes.previewing", { name: previewLabel })
                : t("themes.activeHint", { name: activeLabel })}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-[var(--velox-radius-md)] text-[length:var(--velox-text-sm)] text-[var(--velox-ink-secondary)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] cursor-pointer shrink-0"
          >
            {t("common.close")}
          </button>
        </div>
      }
    >
      <ThemeGalleryContent
        selected={selected}
        colorMode={colorMode}
        animatedBackgrounds={animatedBackgrounds}
        onSelectTheme={onSelectTheme}
        onChangeColorMode={onChangeColorMode}
        onToggleAnimated={onToggleAnimated}
        sceneIntensity={sceneIntensity}
        onChangeSceneIntensity={onChangeSceneIntensity}
        onPreviewLabelChange={setPreviewLabel}
      />
    </ModalShell>
  );
}
