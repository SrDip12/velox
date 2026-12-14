import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Info,
  LayoutDashboard,
  Loader2,
  PowerOff,
  RotateCw,
  ScrollText,
  SlidersHorizontal,
  Wrench,
  X,
} from "lucide-react";
import { t, useT } from "../../i18n";
import { initialDetailTab, type DetailTab } from "../../lib/connectors";
import type {
  ConnectorInfo,
  ConnectorTarget,
  ConnectorsOverview,
} from "../../lib/connectorsTypes";
import { Badge, IconButton } from "../ui";
import { ConnectorTile } from "./ConnectorTile";
import { DetailLogsTab } from "./DetailLogsTab";
import { DetailOverviewTab } from "./DetailOverviewTab";
import { DetailSettingsTab } from "./DetailSettingsTab";
import { DetailToolsTab } from "./DetailToolsTab";
import { categoryLabel, StatusBadge, VendorLine } from "./hubBits";
import type { OpenIntent } from "./HubCards";
import { primaryButton, secondaryButton } from "./styles";
import { useConnectorForm } from "./useConnectorForm";

const TABS: { id: DetailTab; icon: ReactNode; labelKey: "overview" | "tools" | "logs" | "settings" }[] = [
  { id: "overview", icon: <LayoutDashboard className="w-3.5 h-3.5" />, labelKey: "overview" },
  { id: "tools", icon: <Wrench className="w-3.5 h-3.5" />, labelKey: "tools" },
  { id: "logs", icon: <ScrollText className="w-3.5 h-3.5" />, labelKey: "logs" },
  { id: "settings", icon: <SlidersHorizontal className="w-3.5 h-3.5" />, labelKey: "settings" },
];

/**
 * In-hub detail page for one connector (replaces the old ConnectorDialog overlay):
 * header with brand logo, metadata and lifecycle actions + four tabs (Overview, Tools, Logs, Settings).
 */
export function ConnectorDetail({
  connector,
  targets,
  intent,
  initialTab,
  onClose,
  onOverview,
  onRemoved,
}: {
  connector: ConnectorInfo;
  targets: ConnectorTarget[];
  intent: OpenIntent;
  /** Optional explicit starting tab (e.g. "settings" right after adding from the MCP Registry). */
  initialTab?: DetailTab;
  onClose: () => void;
  onOverview: (next: ConnectorsOverview) => void;
  onRemoved: () => void;
}) {
  useT();
  const [tab, setTab] = useState<DetailTab>(() => initialTab ?? initialDetailTab(connector, intent));
  const [toolsCount, setToolsCount] = useState<number | null>(null);
  const form = useConnectorForm({ connector, targets, onOverview, onRemoved });

  const tabLabel = (key: "overview" | "tools" | "logs" | "settings") => {
    if (key === "overview") return t("connectorsHub.detail.tabOverview");
    if (key === "tools") return t("connectorsHub.detail.tabTools");
    if (key === "logs") return t("connectorsHub.detail.tabLogs");
    return t("connectorsHub.detail.tabSettings");
  };

  const settingsNeedsAttention = form.missing.length > 0 || connector.state === "error";

  const onPrimaryHeaderAction = () => {
    if (!form.canConnect && form.missing.length > 0) {
      setTab("settings");
      return;
    }
    void form.connect();
  };

  return (
    <div className="absolute inset-0 z-[var(--velox-z-raised)] bg-[var(--velox-modal-bg)] flex flex-col animate-velox-fade-in">
      {/* Detail header */}
      <header className="shrink-0 px-6 pt-4 pb-3 border-b border-[var(--velox-border-subtle)] flex items-center gap-3.5 flex-wrap">
        <IconButton label={t("connectorsHub.detail.back")} onClick={onClose} className="-ml-1.5">
          <ArrowLeft className="w-4 h-4" />
        </IconButton>

        <ConnectorTile connector={connector} size={48} />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)] truncate">
              {connector.name}
            </h3>
            <StatusBadge connector={connector} />
            <Badge outline>{categoryLabel(connector.category)}</Badge>
          </div>
          <VendorLine connector={connector} className="mt-1" />
        </div>

        {/* Header lifecycle actions */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {!form.connected ? (
            <>
              <button
                type="button"
                onClick={() => void form.testNow()}
                disabled={form.busy !== null || form.missing.length > 0}
                className={secondaryButton}
              >
                {form.busy === "test" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {form.busy === "test" ? t("connectors.dialog.testing") : t("connectors.dialog.test")}
              </button>
              <button
                type="button"
                onClick={onPrimaryHeaderAction}
                disabled={form.busy !== null || (form.missing.length === 0 && form.chosen.length === 0)}
                className={primaryButton}
              >
                {form.busy === "connect" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {form.busy === "connect" ? t("connectors.dialog.connecting") : t("connectors.dialog.connect")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void form.connect()}
                disabled={!form.canConnect}
                className={form.dirty || connector.state === "error" ? primaryButton : secondaryButton}
              >
                {form.busy === "connect" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {form.busy === "connect" ? t("connectors.dialog.connecting") : t("connectors.dialog.update")}
              </button>
              <button
                type="button"
                onClick={() => void form.restart()}
                disabled={form.busy !== null}
                className={secondaryButton}
              >
                {form.busy === "restart" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCw className="w-3.5 h-3.5" />
                )}
                {form.busy === "restart" ? t("connectorsHub.detail.restarting") : t("connectorsHub.detail.restart")}
              </button>
              <button
                type="button"
                onClick={() => void form.disconnect()}
                disabled={form.busy !== null}
                className={`${secondaryButton} hover:text-[var(--velox-danger-text)] hover:border-[var(--velox-danger-border)]`}
              >
                {form.busy === "disconnect" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PowerOff className="w-3.5 h-3.5" />
                )}
                {form.busy === "disconnect" ? t("connectors.dialog.disconnecting") : t("connectors.dialog.disconnect")}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Tab navigation */}
      <div
        role="tablist"
        aria-label={t("connectorsHub.detail.tabsAria")}
        className="shrink-0 px-6 flex items-center gap-1 border-b border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)]"
      >
        {TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`relative h-10 px-3 inline-flex items-center gap-1.5 text-[length:var(--velox-text-sm)] transition-colors cursor-pointer ${
                active
                  ? "text-[var(--velox-ink)] font-medium"
                  : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
              }`}
            >
              <span className={active ? "text-[var(--velox-accent-soft)]" : "text-[var(--velox-ink-faint)]"}>
                {item.icon}
              </span>
              <span>{tabLabel(item.labelKey)}</span>
              {item.id === "tools" && toolsCount !== null && (
                <span className="ml-0.5 text-[length:var(--velox-text-xs)] tabular-nums text-[var(--velox-ink-faint)]">
                  {toolsCount}
                </span>
              )}
              {item.id === "settings" && settingsNeedsAttention && (
                <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[var(--velox-danger)]" />
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-2 right-2 bottom-0 h-[2px] rounded-full bg-[var(--velox-accent)]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Inline action notice */}
      {form.notice && (
        <div
          role="status"
          className={`shrink-0 mx-6 mt-4 flex items-start gap-2.5 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border px-3.5 py-2.5 animate-velox-fade-in ${
            form.notice.tone === "ok"
              ? "border-[var(--velox-success-border)] bg-[var(--velox-success-bg)] text-[var(--velox-success-text)]"
              : form.notice.tone === "error"
                ? "border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] text-[var(--velox-danger-text)]"
                : "border-[var(--velox-border)] bg-[var(--velox-elevated)] text-[var(--velox-ink-secondary)]"
          }`}
        >
          {form.notice.tone === "ok" ? (
            <Check className="w-4 h-4 shrink-0 mt-0.5" />
          ) : form.notice.tone === "error" ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div className="flex-1 flex flex-col gap-0.5 min-w-0 break-words">
            {form.notice.lines.map((line, i) => (
              <span key={i}>{line}</span>
            ))}
          </div>
          <IconButton label={t("common.close")} size="sm" onClick={form.clearNotice} className="-mr-1 -mt-0.5">
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}

      {/* Active tab body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5">
        {tab === "overview" && (
          <DetailOverviewTab
            connector={connector}
            targets={targets}
            form={form}
            onOpenSettings={() => setTab("settings")}
          />
        )}
        {tab === "tools" && (
          <DetailToolsTab
            connector={connector}
            connected={form.connected}
            onCountLoaded={setToolsCount}
            onGoConnect={() => setTab(connector.fields.length > 0 ? "settings" : "overview")}
          />
        )}
        {tab === "logs" && <DetailLogsTab connector={connector} />}
        {tab === "settings" && <DetailSettingsTab connector={connector} targets={targets} form={form} />}
      </div>
    </div>
  );
}
