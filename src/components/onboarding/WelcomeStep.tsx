import { Check, Columns2, Palette, Plug } from "lucide-react";
import { getLocale, setLocalePreference, useT, type Locale } from "../../i18n";
import { VeloxLogo } from "../icons/AgentIcons";

const LANGUAGES: readonly { id: Locale; nativeName: string; detail: string; code: string }[] = [
  { id: "es", nativeName: "Español", detail: "Interfaz en español", code: "ES" },
  { id: "en", nativeName: "English", detail: "Interface in English", code: "EN" },
];

export function WelcomeStep() {
  const t = useT();
  const locale = getLocale();

  return (
    <div className="space-y-6 animate-velox-fade-in">
      {/* Hero brand mark & copy */}
      <div className="flex flex-col items-center text-center pt-1">
        <div className="relative w-16 h-16 rounded-2xl bg-[var(--velox-canvas)] border border-[var(--velox-border-strong)] shadow-[var(--velox-shadow-popover)] flex items-center justify-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-3 rounded-3xl opacity-30 blur-xl"
            style={{
              background:
                "radial-gradient(circle, var(--velox-accent) 0%, transparent 70%)",
            }}
          />
          <VeloxLogo className="relative w-10 h-10" />
        </div>

        <h3 className="mt-4 text-[length:var(--velox-text-hero)] font-semibold tracking-tight text-[var(--velox-ink)] max-w-[480px] leading-snug">
          {t("onboarding.welcome.title")}
        </h3>
        <p className="mt-2 text-[length:var(--velox-text-md)] text-[var(--velox-ink-muted)] max-w-[490px] leading-relaxed">
          {t("onboarding.welcome.subtitle")}
        </p>

        {/* Three compact capability highlights */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--velox-canvas)]/80 border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-secondary)]">
            <Columns2 className="w-3.5 h-3.5 text-[var(--velox-accent-soft)] shrink-0" />
            <span>{t("onboarding.welcome.feat.parallel")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--velox-canvas)]/80 border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-secondary)]">
            <Plug className="w-3.5 h-3.5 text-[var(--velox-accent-soft)] shrink-0" />
            <span>{t("onboarding.welcome.feat.mcp")}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--velox-canvas)]/80 border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-secondary)]">
            <Palette className="w-3.5 h-3.5 text-[var(--velox-accent-soft)] shrink-0" />
            <span>{t("onboarding.welcome.feat.themes")}</span>
          </span>
        </div>
      </div>

      {/* Live language selector */}
      <div className="pt-1">
        <div className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-wider text-[var(--velox-ink-muted)] mb-2 text-center">
          {t("onboarding.welcome.langLabel")}
        </div>
        <div
          role="radiogroup"
          aria-label={t("onboarding.welcome.langLabel")}
          className="grid grid-cols-2 gap-3 max-w-[440px] mx-auto"
        >
          {LANGUAGES.map((lang) => {
            const active = locale === lang.id;
            return (
              <button
                key={lang.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setLocalePreference(lang.id)}
                className={`relative flex items-center gap-3 px-4 py-3 rounded-[var(--velox-radius-lg)] border text-left transition-all duration-[var(--velox-dur-fast)] active:scale-[0.985] cursor-pointer ${
                  active
                    ? "bg-[var(--velox-active)] border-[var(--velox-accent)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--velox-accent)_35%,transparent)]"
                    : "bg-[var(--velox-canvas)]/75 border-[var(--velox-border)] hover:bg-[var(--velox-elevated)] hover:border-[var(--velox-border-strong)]"
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-[var(--velox-radius-md)] border font-mono text-[length:var(--velox-text-xs)] font-semibold flex items-center justify-center shrink-0 ${
                    active
                      ? "bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] border-transparent"
                      : "bg-[var(--velox-surface)] text-[var(--velox-ink-secondary)] border-[var(--velox-border-strong)]"
                  }`}
                >
                  {lang.code}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)]">
                    {lang.nativeName}
                  </div>
                  <div className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] truncate">
                    {lang.detail}
                  </div>
                </div>
                {active && (
                  <span className="w-5 h-5 rounded-full bg-[var(--velox-accent)] text-[var(--velox-accent-fg)] flex items-center justify-center shrink-0">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
