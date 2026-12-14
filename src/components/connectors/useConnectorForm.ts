import { useMemo, useState } from "react";
import { getLocale, t } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import { errorText } from "../../lib/sharedMcp";
import {
  defaultTargets,
  localized,
  missingRequired,
  previewCommand,
  typedValues,
} from "../../lib/connectors";
import type {
  ConnectorInfo,
  ConnectorTarget,
  ConnectorsOverview,
} from "../../lib/connectorsTypes";

export type ConnectorBusy = null | "test" | "connect" | "disconnect" | "restart" | "remove";
export interface ConnectorNotice {
  tone: "ok" | "error" | "info";
  lines: string[];
}

export function targetLabel(target: ConnectorTarget): string {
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

function connectedMessage(agents: number, tools: number | null): string {
  if (tools === null) {
    return agents === 1
      ? t("connectors.result.connectedOne")
      : t("connectors.result.connectedMany", { count: agents });
  }
  return agents === 1
    ? t("connectors.result.connectedToolsOne", { tools })
    : t("connectors.result.connectedToolsMany", { tools, count: agents });
}

/**
 * Shared configuration & lifecycle state for a connector's detail page (reused across the
 * header actions, Overview tab and Settings tab so edits stay in sync between tabs).
 */
export function useConnectorForm({
  connector,
  targets,
  onOverview,
  onRemoved,
}: {
  connector: ConnectorInfo;
  targets: ConnectorTarget[];
  onOverview: (next: ConnectorsOverview) => void;
  onRemoved: () => void;
}) {
  const locale = getLocale();
  const [values, setValues] = useState<Record<string, string>>(() => ({
    ...connector.fieldValues,
  }));
  const [chosen, setChosen] = useState<string[]>(() => defaultTargets(connector, targets));
  const [busy, setBusy] = useState<ConnectorBusy>(null);
  const [notice, setNotice] = useState<ConnectorNotice | null>(null);
  const [removeSecrets, setRemoveSecrets] = useState(true);

  const connected = connector.state !== "off";
  const missing = useMemo(() => missingRequired(connector, values), [connector, values]);
  const command = useMemo(() => previewCommand(connector, values), [connector, values]);

  const dirty = useMemo(() => {
    const fieldsChanged = connector.fields.some((f) => {
      const next = (values[f.key] ?? "").trim();
      if (f.kind === "secret") return next !== "";
      return next !== (connector.fieldValues[f.key] ?? "").trim();
    });
    if (fieldsChanged) return true;
    const base = defaultTargets(connector, targets);
    return base.length !== chosen.length || base.some((id) => !chosen.includes(id));
  }, [connector, targets, values, chosen]);

  const labelOf = (key: string) =>
    localized(connector.fields.find((f) => f.key === key)?.label ?? { en: key, es: key }, locale);

  const setValue = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const toggleTarget = (id: string) =>
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const run = async (kind: ConnectorBusy, fn: () => Promise<void>) => {
    setBusy(kind);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      const message = errorText(err);
      setNotice({
        tone: "error",
        lines: [kind === "test" ? t("connectors.dialog.testFail", { error: message }) : message],
      });
    } finally {
      setBusy(null);
    }
  };

  const testNow = () =>
    run("test", async () => {
      const typed = typedValues(values);
      const viaGateway =
        connected &&
        connector.fields.every((f) =>
          f.kind === "secret"
            ? !typed[f.key]
            : (typed[f.key] ?? "") === (connector.fieldValues[f.key] ?? ""),
        );
      const result = await veloxApi.testConnector(connector.id, viaGateway ? null : typed);
      setNotice({ tone: "ok", lines: [t("connectors.dialog.testOk", { count: result.toolCount })] });
    });

  const connect = () =>
    run("connect", async () => {
      const result = await veloxApi.enableConnector(connector.id, typedValues(values), chosen);
      onOverview(result.overview);
      const failed = result.outcome.targets.filter((r) => !r.ok);
      const okCount = result.outcome.targets.length - failed.length;
      let tools: number | null = null;
      if (connector.auth !== "oauth") {
        try {
          tools = (await veloxApi.testConnector(connector.id, null)).toolCount;
        } catch (err) {
          failed.push({ target: connector.name, ok: false, error: errorText(err) });
        }
      }
      setValues((v) =>
        Object.fromEntries(
          Object.entries(v).filter(([k]) => connector.fields.find((f) => f.key === k)?.kind !== "secret"),
        ),
      );
      setNotice({
        tone: failed.length > 0 ? "error" : "ok",
        lines: [
          connectedMessage(okCount, tools),
          ...failed.map((f) =>
            t("connectors.result.targetFailed", {
              target: targets.find((x) => x.id === f.target)
                ? targetLabel(targets.find((x) => x.id === f.target)!)
                : f.target,
              error: f.error ?? "",
            }),
          ),
        ],
      });
    });

  const disconnect = () =>
    run("disconnect", async () => {
      const result = await veloxApi.disableConnector(connector.id, removeSecrets);
      onOverview(result.overview);
      setNotice({
        tone: result.outcome.skipped.length > 0 ? "error" : "info",
        lines: [
          t("connectors.result.disconnected"),
          ...(result.outcome.skipped.length > 0
            ? [t("connectors.result.skipped", { paths: result.outcome.skipped.join(", ") })]
            : []),
        ],
      });
    });

  const restart = () =>
    run("restart", async () => {
      const next = await veloxApi.restartConnector(connector.id);
      onOverview(next);
      setNotice({ tone: "ok", lines: [t("connectorsHub.detail.restarted")] });
    });

  const remove = () =>
    run("remove", async () => {
      onOverview(await veloxApi.removeCustomConnector(connector.id));
      onRemoved();
    });

  const pickFolder = async (key: string) => {
    const picked = await veloxApi.pickDirectory(values[key] || undefined);
    if (picked) setValue(key, picked);
  };

  const canConnect = busy === null && missing.length === 0 && chosen.length > 0;

  return {
    values,
    chosen,
    busy,
    notice,
    removeSecrets,
    setRemoveSecrets,
    connected,
    missing,
    command,
    dirty,
    canConnect,
    labelOf,
    setValue,
    toggleTarget,
    pickFolder,
    testNow,
    connect,
    disconnect,
    restart,
    remove,
    clearNotice: () => setNotice(null),
  };
}

export type ConnectorFormState = ReturnType<typeof useConnectorForm>;
