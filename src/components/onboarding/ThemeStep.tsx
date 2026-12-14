import { useMemo } from "react";
import { Check, Moon, Sparkles, Sun } from "lucide-react";
import { useT } from "../../i18n";
import { CURATED_ONBOARDING_THEME_IDS } from "../../lib/onboardingState";
import { THEME_OPTIONS } from "../../themes/registry";
import type { AgentThemeId, ColorMode, ThemeMeta, ThemePreference } from "../../themes/types";
import { Badge } from "../ui";

export interface ThemeStepProps {
  selected: ThemePreference;
  colorMode: ColorMode;
  animatedBackgrounds: boolean;
  onSelectTheme: (pref: ThemePreference) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onToggleAnimated: () => void;
}

export function ThemeStep({
  selected,
  colorMode,
  animatedBackgrounds,
  onSelectTheme,
  onChangeColorMode,
  onToggleAnimated,
}: ThemeStepProps) {
  const t = useT();
  const isLight = colorMode === "light";

  const curatedThemes = useMemo(() => {
    const byId = new Map<ThemePreference, ThemeMeta>(THEME_OPTIONS.map((m) => [m.id, m]));
    return CURATED_ONBOARDING_THEME_IDS.map((id) => byId.get(id)).filter(
      (m): m is ThemeMeta => m !== undefined,
    );
  }, []);

  return (
    <div className="space-y-4 animate-velox-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
            {t("onboarding.theme.title")}
          </h3>
          <p className="mt-0.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)] leading-snug">
            {t("onboarding.theme.subtitle")}
          </p>
        </div>

        {/* Live Dark / Light + Animated controls */}
        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label={t("themes.colorMode")}
            className={`h-8 p-0.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border-strong)] inline-flex items-center ${
              isLight ? "bg-[var(--velox-surface)]" : "bg-[var(--velox-canvas)]"
            }`}
          >
            <button
              type="button"
              onClick={() => onChangeColorMode("dark")}
              aria-pressed={colorMode === "dark"}
              className={`h-full px-2.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                colorMode === "dark"
                  ? "bg-[var(--velox-active)] text-[var(--velox-ink)] shadow-xs"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>{t("themes.dark")}</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeColorMode("light")}
              aria-pressed={colorMode === "light"}
              className={`h-full px-2.5 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                colorMode === "light"
                  ? "bg-white text-[var(--velox-ink)] shadow-[0_1px_2px_rgba(15,23,42,0.10)]"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>{t("themes.light")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleAnimated}
            aria-pressed={animatedBackgrounds}
            title={animatedBackgrounds ? t("themes.animatedOn") : t("themes.animatedOff")}
            className={`h-8 px-2.5 rounded-[var(--velox-radius-md)] border text-[length:var(--velox-text-xs)] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              animatedBackgrounds
                ? "velox-accent-btn bg-[var(--velox-accent)]/15 border-[var(--velox-accent)]/35 text-[var(--velox-accent-text,var(--velox-accent-soft))]"
                : "bg-[var(--velox-canvas)] border-[var(--velox-border-strong)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {animatedBackgrounds ? t("themes.animatedOn") : t("themes.animatedOff")}
            </span>
          </button>
        </div>
      </div>

      {/* Curated 8-theme mini-UI preview grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {curatedThemes.map((meta) => {
          const active = selected === meta.id;
          const swatches = isLight ? meta.lightSwatches : meta.swatches;
          const [, , accent, accentSoft] = swatches;
          const previewThemeId: AgentThemeId = meta.id === "auto" ? "claude" : meta.id;
          const label =
            meta.id === "auto"
              ? t("themes.label.auto")
              : isLight
                ? (meta.lightLabel ?? meta.label)
                : meta.label;
          const hasScene = meta.hasScene !== false;

          return (
            <button
              key={meta.id}
              type="button"
              onClick={() => onSelectTheme(meta.id)}
              aria-pressed={active}
              style={{
                borderColor: active ? accent : "var(--velox-border)",
                boxShadow: active
                  ? `0 0 0 1px color-mix(in srgb, ${accent} 42%, transparent), 0 8px 20px -12px ${accent}`
                  : undefined,
              }}
              className={`group text-left p-2 rounded-[var(--velox-radius-lg)] border transition-all duration-[var(--velox-dur-fast)] active:scale-[0.985] cursor-pointer flex flex-col ${
                active
                  ? "bg-[var(--velox-active)]"
                  : "bg-[var(--velox-canvas)]/75 hover:bg-[var(--velox-elevated)] hover:border-[var(--velox-border-strong)]"
              }`}
            >
              {/* Real mini-UI preview driven by the theme's CSS tokens */}
              <div
                data-agent-theme={previewThemeId}
                data-color-mode={colorMode}
                className="relative w-full h-[64px] rounded-[var(--velox-radius-md)] border border-[var(--velox-border-strong)] bg-[var(--velox-canvas)] overflow-hidden flex flex-col select-none"
              >
                <div className="h-[13px] shrink-0 px-1.5 bg-[var(--velox-surface)] border-b border-[var(--velox-border)] flex items-center justify-between">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--velox-accent)]" />
                  <span className="h-1 w-4 rounded-full bg-[var(--velox-accent)]/40" />
                </div>
                <div className="flex-1 min-h-0 flex">
                  <div className="w-[32%] shrink-0 bg-[var(--velox-surface)] border-r border-[var(--velox-border)] p-1 flex flex-col gap-1">
                    <span className="h-2 rounded-[2px] bg-[var(--velox-active)] border-l-2 border-[var(--velox-accent)]" />
                    <span className="h-1 w-4/5 rounded-full bg-[var(--velox-ink-muted)]/55" />
                  </div>
                  <div className="relative flex-1 p-1.5 flex flex-col justify-center gap-1 overflow-hidden">
                    {hasScene && (
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute -right-2 -top-2 w-10 h-10 rounded-full ${
                          isLight ? "opacity-30" : "opacity-45"
                        }`}
                        style={{
                          background: `radial-gradient(circle, ${accent} 0%, ${accentSoft} 35%, transparent 72%)`,
                        }}
                      />
                    )}
                    <div className="relative flex items-center gap-1">
                      <span className="h-1 w-2 rounded-full bg-[var(--velox-accent)]" />
                      <span className="h-1 w-7 rounded-full bg-[var(--velox-accent-soft)]" />
                    </div>
                    <div className="relative h-1 w-4/5 rounded-full bg-[var(--velox-ink)]/65" />
                    <div className="relative h-1 w-3/5 rounded-full bg-[var(--velox-ink-muted)]/55" />
                  </div>
                </div>
                {active && (
                  <span
                    className="absolute top-1 right-1 w-4 h-4 rounded-full flex items-center justify-center shadow"
                    style={{
                      backgroundColor: accent,
                      color: isLight ? "#FFFFFF" : "#080B12",
                    }}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <div className="mt-2 flex items-center justify-between gap-1 min-w-0">
                <span
                  title={label}
                  className="text-[11.5px] font-semibold text-[var(--velox-ink)] truncate"
                >
                  {label}
                </span>
                {meta.isNew && (
                  <Badge tone="accent" size="xs">
                    {t("themes.badge.new")}
                  </Badge>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
