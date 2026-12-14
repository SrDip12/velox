import { useEffect, useState } from "react";
import { Check, Loader2, Plug } from "lucide-react";
import { getLocale, useT } from "../../i18n";
import { isDarkColor, localized } from "../../lib/connectors";
import type { ConnectorInfo } from "../../lib/connectorsTypes";
import {
  classifyConnectorAccess,
  pickRecommendedConnectors,
  type ConnectorAccessKind,
} from "../../lib/onboardingState";
import { veloxApi } from "../../lib/tauri";
import { BRAND_ICONS } from "../connectors/brandIcons";
import { Badge, type BadgeTone } from "../ui";

export interface ConnectorsStepProps {
  openHubOnFinish: boolean;
  onToggleOpenHub: (next: boolean) => void;
}

const ACCESS_TONE: Record<ConnectorAccessKind, BadgeTone> = {
  connected: "success",
  noSetup: "info",
  oneClick: "accent",
  apiToken: "neutral",
};

function ConnectorBrandMark({ connector }: { connector: ConnectorInfo }) {
  const brand = BRAND_ICONS[connector.id];
  if (brand) {
    const darkBrand = isDarkColor(brand.hex);
    return (
      <span
        className="w-8 h-8 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-surface)] flex items-center justify-center shrink-0"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 24 24"
          className="w-4 h-4"
          fill={darkBrand ? "currentColor" : brand.hex}
          style={darkBrand ? { color: "var(--velox-ink)" } : undefined}
        >
          <path d={brand.path} />
        </svg>
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="w-8 h-8 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] flex items-center justify-center shrink-0 font-mono text-[11px] font-semibold"
      style={{
        backgroundColor: `color-mix(in srgb, ${connector.icon.color} 18%, var(--velox-surface))`,
        color: isDarkColor(connector.icon.color) ? "var(--velox-ink)" : connector.icon.color,
      }}
    >
      {connector.icon.letter}
    </span>
  );
}

export function ConnectorsStep({
  openHubOnFinish,
  onToggleOpenHub,
}: ConnectorsStepProps) {
  const t = useT();
  const locale = getLocale();
  const [connectors, setConnectors] = useState<ConnectorInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void veloxApi
      .listConnectors()
      .then((overview) => {
        if (!cancelled) {
          setConnectors(pickRecommendedConnectors(overview.connectors, 6));
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConnectors([]);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-4 animate-velox-fade-in">
      <div>
        <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
          {t("onboarding.connectors.title")}
        </h3>
        <p className="mt-0.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)] leading-snug">
          {t("onboarding.connectors.subtitle")}
        </p>
      </div>

      {loading ? (
        <div className="py-10 flex items-center justify-center gap-2 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>{t("onboarding.connectors.loading")}</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {connectors.map((c) => {
            const access = classifyConnectorAccess(c);
            const desc = localized(c.description, locale);
            return (
              <div
                key={c.id}
                className="p-3 rounded-[var(--velox-radius-lg)] bg-[var(--velox-canvas)]/75 border border-[var(--velox-border)] flex items-start gap-2.5"
              >
                <ConnectorBrandMark connector={c} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[length:var(--velox-text-md)] font-semibold text-[var(--velox-ink)] truncate">
                      {c.name}
                    </span>
                    <Badge tone={ACCESS_TONE[access]} size="xs">
                      {t(`onboarding.connectors.access.${access}`)}
                    </Badge>
                  </div>
                  <p
                    title={desc}
                    className="mt-1 text-[11.5px] leading-snug text-[var(--velox-ink-muted)] line-clamp-2"
                  >
                    {desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Optional toggle to jump straight into Connectors Hub on finish */}
      <button
        type="button"
        role="checkbox"
        aria-checked={openHubOnFinish}
        onClick={() => onToggleOpenHub(!openHubOnFinish)}
        className={`w-full px-3.5 py-2.5 rounded-[var(--velox-radius-lg)] border text-left flex items-center gap-3 transition-colors duration-[var(--velox-dur-fast)] cursor-pointer ${
          openHubOnFinish
            ? "bg-[var(--velox-active)] border-[var(--velox-accent)]/55"
            : "bg-[var(--velox-canvas)]/70 border-[var(--velox-border)] hover:bg-[var(--velox-elevated)] hover:border-[var(--velox-border-strong)]"
        }`}
      >
        <span
          className={`w-5 h-5 rounded-[var(--velox-radius-sm)] border flex items-center justify-center shrink-0 transition-colors ${
            openHubOnFinish
              ? "bg-[var(--velox-accent)] border-[var(--velox-accent)] text-[var(--velox-accent-fg)]"
              : "bg-[var(--velox-surface)] border-[var(--velox-border-strong)]"
          }`}
        >
          {openHubOnFinish && <Check className="w-3 h-3 stroke-[3]" />}
        </span>
        <Plug className="w-4 h-4 text-[var(--velox-accent-soft)] shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)]">
            {t("onboarding.openConnectorsToggle")}
          </div>
          <div className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)]">
            {t("onboarding.openConnectorsToggleHint")}
          </div>
        </div>
      </button>
    </div>
  );
}
