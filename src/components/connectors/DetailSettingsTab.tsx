import { useState } from "react";
import { AlertTriangle, Eye, EyeOff, ExternalLink, FolderOpen, Globe, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import { getLocale, t, useT } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import { localized } from "../../lib/connectors";
import type { ConnectorInfo, ConnectorTarget } from "../../lib/connectorsTypes";
import { TargetsFieldset } from "./DetailOverviewTab";
import { dangerButton, inputClass, primaryButton, secondaryButton } from "./styles";
import type { ConnectorFormState } from "./useConnectorForm";

/** Settings tab: secret & text fields, agent targets, test/save actions, and disconnect/remove zone. */
export function DetailSettingsTab({
  connector,
  targets,
  form,
}: {
  connector: ConnectorInfo;
  targets: readonly ConnectorTarget[];
  form: ConnectorFormState;
}) {
  useT();
  const locale = getLocale();
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  const toggleReveal = (key: string) => setRevealed((r) => ({ ...r, [key]: !r[key] }));

  return (
    <div className="flex flex-col gap-5 max-w-[680px]">
      {connector.state === "error" && connector.error && (
        <p className="flex gap-2.5 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] px-3.5 py-2.5 text-[var(--velox-danger-text)]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-words">{connector.error}</span>
        </p>
      )}

      {connector.auth === "oauth" && (
        <p className="flex gap-2.5 text-[length:var(--velox-text-sm)] rounded-[var(--velox-radius-md)] border border-[var(--velox-info-border)] bg-[var(--velox-info-bg)] px-3.5 py-2.5 text-[var(--velox-ink-secondary)]">
          <Globe className="w-4 h-4 shrink-0 mt-0.5 text-[var(--velox-info-text)]" />
          <span>{t("connectors.dialog.oauthNote", { name: connector.name })}</span>
        </p>
      )}

      {connector.fields.length === 0 ? (
        <div className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)] px-4 py-3.5 text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
          {t("connectorsHub.settings.noFields")}
        </div>
      ) : (
        <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-4">
          {connector.fields.map((field) => {
            const stored = field.kind === "secret" && connector.storedSecrets.includes(field.key);
            const shown = !!revealed[field.key];
            return (
              <div key={field.key} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`connector-field-${field.key}`}
                    className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink-secondary)]"
                  >
                    {localized(field.label, locale)}
                    {field.required && <span className="ml-0.5 text-[var(--velox-danger-text)]">*</span>}
                  </label>
                  {field.helpUrl && (
                    <button
                      type="button"
                      onClick={() => void veloxApi.openConnectorLink(connector.id, field.key)}
                      className="text-[length:var(--velox-text-xs)] text-[var(--velox-accent-soft)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                      title={field.helpUrl}
                    >
                      {t("connectors.dialog.whereToGet")}
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="flex gap-2">
                  <div className="relative flex-1 min-w-0">
                    <input
                      id={`connector-field-${field.key}`}
                      type={field.kind === "secret" && !shown ? "password" : "text"}
                      autoComplete="off"
                      spellCheck={false}
                      value={form.values[field.key] ?? ""}
                      onChange={(e) => form.setValue(field.key, e.target.value)}
                      placeholder={stored ? "••••••••" : field.placeholder}
                      className={`${inputClass} ${field.kind === "secret" ? "pr-8" : ""}`}
                    />
                    {field.kind === "secret" && (
                      <button
                        type="button"
                        onClick={() => toggleReveal(field.key)}
                        aria-label={shown ? t("connectorsHub.settings.hideSecret") : t("connectorsHub.settings.showSecret")}
                        title={shown ? t("connectorsHub.settings.hideSecret") : t("connectorsHub.settings.showSecret")}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 w-6 flex items-center justify-center rounded-[var(--velox-radius-sm)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] cursor-pointer"
                      >
                        {shown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </div>
                  {field.kind === "folder" && (
                    <button type="button" onClick={() => void form.pickFolder(field.key)} className={secondaryButton}>
                      <FolderOpen className="w-3.5 h-3.5" />
                      {t("connectors.dialog.chooseFolder")}
                    </button>
                  )}
                </div>
                {field.kind === "secret" && (
                  <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
                    {stored ? t("connectors.dialog.secretStored") : t("connectors.dialog.secretHint")}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      )}

      <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4">
        <TargetsFieldset targets={targets} chosen={form.chosen} onToggle={form.toggleTarget} />
      </section>

      <div className="flex items-center gap-2 flex-wrap">
        {form.missing.length > 0 && (
          <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
            {t("connectors.dialog.missing", { fields: form.missing.map(form.labelOf).join(", ") })}
          </span>
        )}
        {form.missing.length === 0 && form.chosen.length === 0 && (
          <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
            {t("connectors.dialog.noTargets")}
          </span>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => void form.testNow()}
          disabled={form.busy !== null || form.missing.length > 0}
          className={secondaryButton}
        >
          {form.busy === "test" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {form.busy === "test" ? t("connectors.dialog.testing") : t("connectors.dialog.test")}
        </button>
        <button type="button" onClick={() => void form.connect()} disabled={!form.canConnect} className={primaryButton}>
          {form.busy === "connect" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {form.busy === "connect"
            ? t("connectors.dialog.connecting")
            : form.connected
              ? t("connectors.dialog.update")
              : t("connectors.dialog.connect")}
        </button>
      </div>

      {(form.connected || connector.custom) && (
        <section className="mt-2 rounded-[var(--velox-radius-lg)] border border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-danger-text)]">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            {t("connectorsHub.settings.dangerZone")}
          </div>
          {form.connected && (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink)]">
                  {t("connectorsHub.settings.disconnectHint")}
                </span>
                {connector.storedSecrets.length > 0 && (
                  <label className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.removeSecrets}
                      onChange={(e) => form.setRemoveSecrets(e.target.checked)}
                      className="accent-[var(--velox-accent)]"
                    />
                    {t("connectors.dialog.removeSecrets")}
                  </label>
                )}
              </div>
              <button
                type="button"
                onClick={() => void form.disconnect()}
                disabled={form.busy !== null}
                className={dangerButton}
              >
                {form.busy === "disconnect" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {form.busy === "disconnect" ? t("connectors.dialog.disconnecting") : t("connectors.dialog.disconnect")}
              </button>
            </div>
          )}
          {!form.connected && connector.custom && (
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink)]">
                {t("connectorsHub.settings.removeHint")}
              </span>
              <button
                type="button"
                onClick={() => void form.remove()}
                disabled={form.busy !== null}
                className={dangerButton}
              >
                {form.busy === "remove" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {t("connectors.custom.remove")}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
