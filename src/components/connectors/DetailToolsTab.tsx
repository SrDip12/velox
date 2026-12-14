import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Eye,
  FileJson,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Wrench,
  X,
} from "lucide-react";
import { t, useT } from "../../i18n";
import { veloxApi } from "../../lib/tauri";
import { errorText } from "../../lib/sharedMcp";
import {
  buildToolArgs,
  filterTools,
  formatLatency,
  initialSchemaValues,
  needsToolConfirmation,
  parseRawToolArgs,
  schemaFields,
  tokenizeJson,
  toolRisk,
  type FieldBuildError,
  type JsonTokenKind,
  type SchemaField,
} from "../../lib/connectors";
import type {
  ConnectorInfo,
  ConnectorTool,
  ConnectorToolCallResult,
  ConnectorToolsResult,
} from "../../lib/connectorsTypes";
import { Badge, IconButton } from "../ui";
import { HubEmpty } from "./hubBits";
import { dangerButton, inputClass, primaryButton, secondaryButton } from "./styles";

const JSON_COLOR: Record<JsonTokenKind, string> = {
  key: "text-[var(--velox-accent-soft)]",
  string: "text-[var(--velox-success-text)]",
  number: "text-[var(--velox-info-text)]",
  boolean: "text-[var(--velox-warning-text)]",
  null: "text-[var(--velox-ink-faint)] italic",
  punct: "text-[var(--velox-ink-muted)]",
};

function HighlightedOutput({ text }: { text: string }) {
  const tokens = useMemo(() => tokenizeJson(text), [text]);
  if (!tokens) {
    return (
      <pre className="text-[length:var(--velox-text-xs)] font-mono leading-relaxed text-[var(--velox-ink)] whitespace-pre-wrap break-words select-text">
        {text}
      </pre>
    );
  }
  return (
    <pre className="text-[length:var(--velox-text-xs)] font-mono leading-relaxed whitespace-pre-wrap break-words select-text">
      {tokens.map((tok, i) => (
        <span key={i} className={JSON_COLOR[tok.kind]}>
          {tok.text}
        </span>
      ))}
    </pre>
  );
}

function RiskBadge({ tool }: { tool: ConnectorTool }) {
  const risk = toolRisk(tool);
  if (risk === "destructive") {
    return (
      <Badge tone="danger" icon={<ShieldAlert />}>
        {t("connectorsHub.tools.destructive")}
      </Badge>
    );
  }
  if (risk === "readOnly") {
    return (
      <Badge tone="info" icon={<Eye />}>
        {t("connectorsHub.tools.readOnly")}
      </Badge>
    );
  }
  return <Badge tone="warning">{t("connectorsHub.tools.write")}</Badge>;
}

function fieldErrorText(err: FieldBuildError): string {
  if (err === "required") return t("connectorsHub.tools.errRequired");
  if (err === "number") return t("connectorsHub.tools.errNumber");
  if (err === "integer") return t("connectorsHub.tools.errInteger");
  if (err === "boolean") return t("connectorsHub.tools.errBoolean");
  return t("connectorsHub.tools.errJson");
}

function SchemaInput({
  field,
  value,
  error,
  onChange,
}: {
  field: SchemaField;
  value: string;
  error?: FieldBuildError;
  onChange: (next: string) => void;
}) {
  const id = `tool-arg-${field.name}`;
  let control;
  if (field.kind === "enum" && field.enumValues) {
    control = (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {!field.required && <option value="">{t("connectorsHub.tools.selectEmpty")}</option>}
        {field.enumValues.map((opt) => (
          <option key={String(opt)} value={String(opt)}>
            {String(opt)}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === "boolean") {
    control = (
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {!field.required && <option value="">{t("connectorsHub.tools.selectEmpty")}</option>}
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  } else if (field.kind === "json") {
    control = (
      <textarea
        id={id}
        rows={3}
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"key": "value"}'
        className="w-full px-2.5 py-2 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)] outline-none focus:border-[var(--velox-accent)] resize-y"
      />
    );
  } else if (field.kind === "number" || field.kind === "integer") {
    control = (
      <input
        id={id}
        type="number"
        step={field.kind === "integer" ? 1 : "any"}
        min={field.minimum}
        max={field.maximum}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={field.defaultValue !== undefined ? String(field.defaultValue) : undefined}
        className={inputClass}
      />
    );
  } else {
    control = (
      <input
        id={id}
        type="text"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          field.kind === "array"
            ? t("connectorsHub.tools.arrayPlaceholder")
            : field.defaultValue !== undefined
              ? String(field.defaultValue)
              : undefined
        }
        className={inputClass}
      />
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5 min-w-0">
        <label htmlFor={id} className="text-[length:var(--velox-text-sm)] font-mono font-medium text-[var(--velox-ink)] truncate">
          {field.name}
          {field.required && <span className="ml-0.5 text-[var(--velox-danger-text)]">*</span>}
        </label>
        <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
          {field.kind === "array" ? `${field.itemType ?? "string"}[]` : field.kind}
        </span>
      </div>
      {control}
      {field.description && (
        <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)] leading-snug">{field.description}</p>
      )}
      {error && (
        <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-danger-text)]">{fieldErrorText(error)}</p>
      )}
    </div>
  );
}

/** Tools tab: searchable tool catalog + schema-driven playground with confirmation for non-readOnly tools. */
export function DetailToolsTab({
  connector,
  connected,
  onCountLoaded,
  onGoConnect,
}: {
  connector: ConnectorInfo;
  connected: boolean;
  onCountLoaded?: (count: number) => void;
  onGoConnect: () => void;
}) {
  useT();
  const [data, setData] = useState<ConnectorToolsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedName, setSelectedName] = useState<string | null>(null);

  // Playground state (resets cleanly when switching selected tool).
  const [mode, setMode] = useState<"form" | "json">("form");
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, FieldBuildError>>({});
  const [rawJson, setRawJson] = useState("{}");
  const [rawError, setRawError] = useState<string | null>(null);
  const [pendingArgs, setPendingArgs] = useState<Record<string, unknown> | null>(null);
  const [running, setRunning] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [result, setResult] = useState<ConnectorToolCallResult | null>(null);
  const [outputView, setOutputView] = useState<"text" | "raw">("text");
  const [copiedResult, setCopiedResult] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);

  const loadTools = useCallback(async () => {
    if (!connected) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await veloxApi.listConnectorTools(connector.id);
      setData(res);
      onCountLoaded?.(res.tools.length);
      setSelectedName((prev) =>
        prev && res.tools.some((item) => item.name === prev) ? prev : (res.tools[0]?.name ?? null),
      );
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [connected, connector.id, onCountLoaded]);

  useEffect(() => {
    void loadTools();
  }, [loadTools]);

  const tools = data?.tools ?? [];
  const filtered = useMemo(() => filterTools(tools, search), [tools, search]);
  const selected = useMemo(
    () => tools.find((item) => item.name === selectedName) ?? filtered[0] ?? null,
    [tools, selectedName, filtered],
  );
  const parsedSchema = useMemo(() => schemaFields(selected?.inputSchema), [selected]);

  // Reset playground inputs whenever the active tool changes.
  useEffect(() => {
    const init = initialSchemaValues(parsedSchema.fields);
    setFormValues(init);
    setFieldErrors({});
    const built = buildToolArgs(parsedSchema.fields, init);
    setRawJson(JSON.stringify(built.ok ? built.args : {}, null, 2));
    setRawError(null);
    setPendingArgs(null);
    setCallError(null);
    setResult(null);
    setOutputView("text");
    setMode("form");
  }, [selected?.name, parsedSchema.fields]);

  if (!connected) {
    return (
      <HubEmpty
        icon={Wrench}
        title={t("connectorsHub.tools.notConnectedTitle")}
        hint={t("connectorsHub.tools.notConnectedHint")}
      >
        <button type="button" onClick={onGoConnect} className={primaryButton}>
          {t("connectorsHub.tools.goConnect")}
        </button>
      </HubEmpty>
    );
  }

  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-[296px_minmax(0,1fr)] gap-4" aria-busy="true">
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <div
              key={i}
              className="h-[68px] rounded-[var(--velox-radius-md)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] animate-pulse motion-reduce:animate-none"
            />
          ))}
        </div>
        <div className="h-[340px] rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] animate-pulse motion-reduce:animate-none" />
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <HubEmpty icon={AlertTriangle} title={t("connectorsHub.tools.loadError", { error: loadError })}>
        <button type="button" onClick={() => void loadTools()} className={secondaryButton}>
          {t("connectorsHub.retry")}
        </button>
      </HubEmpty>
    );
  }

  if (tools.length === 0) {
    return (
      <HubEmpty icon={Wrench} title={t("connectorsHub.tools.emptyTitle")} hint={t("connectorsHub.tools.emptyHint")}>
        <button type="button" onClick={() => void loadTools()} className={secondaryButton}>
          <RefreshCw className="w-3.5 h-3.5" />
          {t("connectorsHub.tools.refresh")}
        </button>
      </HubEmpty>
    );
  }

  const switchMode = (next: "form" | "json") => {
    if (next === mode) return;
    setPendingArgs(null);
    if (next === "json") {
      const built = buildToolArgs(parsedSchema.fields, formValues);
      if (built.ok) setRawJson(JSON.stringify(built.args, null, 2));
      setRawError(null);
    } else {
      const parsed = parseRawToolArgs(rawJson);
      if (parsed.ok) {
        const synced: Record<string, string> = { ...initialSchemaValues(parsedSchema.fields) };
        for (const f of parsedSchema.fields) {
          if (f.name in parsed.args) {
            const v = parsed.args[f.name];
            synced[f.name] =
              f.kind === "array" && Array.isArray(v)
                ? v.map(String).join(", ")
                : f.kind === "json"
                  ? JSON.stringify(v, null, 2)
                  : String(v ?? "");
          }
        }
        setFormValues(synced);
        setFieldErrors({});
      }
    }
    setMode(next);
  };

  const executeCall = async (toolName: string, args: Record<string, unknown>) => {
    setPendingArgs(null);
    setRunning(true);
    setCallError(null);
    try {
      const res = await veloxApi.callConnectorTool(connector.id, toolName, args);
      setResult(res);
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    } catch (err) {
      setCallError(errorText(err));
    } finally {
      setRunning(false);
    }
  };

  const handleRunClick = () => {
    if (!selected) return;
    let args: Record<string, unknown>;
    if (mode === "form") {
      const built = buildToolArgs(parsedSchema.fields, formValues);
      if (!built.ok) {
        setFieldErrors(built.errors);
        return;
      }
      setFieldErrors({});
      args = built.args;
    } else {
      const parsed = parseRawToolArgs(rawJson);
      if (!parsed.ok) {
        setRawError(
          parsed.error === "notObject"
            ? t("connectorsHub.tools.errNotObject")
            : t("connectorsHub.tools.errJson"),
        );
        return;
      }
      setRawError(null);
      args = parsed.args;
    }

    if (needsToolConfirmation(selected)) {
      setPendingArgs(args);
      return;
    }
    void executeCall(selected.name, args);
  };

  const copyOutput = async () => {
    if (!result) return;
    const text = outputView === "raw" ? JSON.stringify(result.raw, null, 2) : result.text;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedResult(true);
      setTimeout(() => setCopiedResult(false), 1600);
    } catch {
      // Ignore clipboard error.
    }
  };

  const selectedRisk = selected ? toolRisk(selected) : "write";
  const outputText = result ? (outputView === "raw" ? JSON.stringify(result.raw, null, 2) : result.text) : "";

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[296px_minmax(0,1fr)] gap-4 items-start">
      {/* Tool list column */}
      <div className="flex flex-col gap-2.5 min-w-0">
        <div className="flex items-center gap-1.5">
          <label className="flex-1 min-w-0 flex items-center gap-2 h-8 px-2.5 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] focus-within:border-[var(--velox-accent)]">
            <Search className="w-3.5 h-3.5 shrink-0 text-[var(--velox-ink-faint)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("connectorsHub.tools.search", { count: tools.length })}
              aria-label={t("connectorsHub.tools.search", { count: tools.length })}
              spellCheck={false}
              className="flex-1 min-w-0 bg-transparent outline-none focus-visible:outline-none text-[length:var(--velox-text-sm)] text-[var(--velox-ink)] placeholder:text-[var(--velox-ink-faint)]"
            />
            {search && (
              <IconButton label={t("connectorsHub.search.clear")} size="sm" onClick={() => setSearch("")}>
                <X className="w-3 h-3" />
              </IconButton>
            )}
          </label>
          <IconButton
            label={t("connectorsHub.tools.refresh")}
            size="md"
            disabled={loading}
            onClick={() => void loadTools()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </IconButton>
        </div>

        <div className="flex flex-col gap-1.5 max-h-[540px] overflow-y-auto pr-0.5">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)]">
              {t("connectorsHub.tools.noMatch")}
            </p>
          ) : (
            filtered.map((tool) => {
              const active = selected?.name === tool.name;
              return (
                <button
                  key={tool.name}
                  type="button"
                  onClick={() => setSelectedName(tool.name)}
                  aria-pressed={active}
                  className={`w-full text-left p-2.5 rounded-[var(--velox-radius-md)] border transition-colors cursor-pointer flex flex-col gap-1 ${
                    active
                      ? "border-[var(--velox-accent)] bg-[var(--velox-active)]"
                      : "border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] hover:bg-[var(--velox-hover)] hover:border-[var(--velox-border)]"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[length:var(--velox-text-sm)] font-medium text-[var(--velox-ink)] truncate flex-1">
                      {tool.title || tool.name}
                    </span>
                    <RiskBadge tool={tool} />
                  </div>
                  {tool.title && tool.title !== tool.name && (
                    <span className="text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink-faint)] truncate">
                      {tool.name}
                    </span>
                  )}
                  {tool.description && (
                    <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] line-clamp-2 leading-snug">
                      {tool.description}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Playground column */}
      {selected && (
        <section className="rounded-[var(--velox-radius-lg)] border border-[var(--velox-border-subtle)] bg-[var(--velox-elevated)] p-4 flex flex-col gap-4 min-w-0">
          <header className="flex flex-col gap-1.5 border-b border-[var(--velox-border-subtle)] pb-3">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <h4 className="text-[length:var(--velox-text-lg)] font-semibold text-[var(--velox-ink)]">
                  {selected.title || selected.name}
                </h4>
                <span className="text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink-faint)] select-text">
                  {selected.name}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <RiskBadge tool={selected} />
                {selected.annotations?.idempotentHint && (
                  <Badge outline>{t("connectorsHub.tools.idempotent")}</Badge>
                )}
              </div>
            </div>
            {selected.description && (
              <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)] leading-relaxed">
                {selected.description}
              </p>
            )}
          </header>

          {/* Form vs Raw JSON switcher */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[length:var(--velox-text-xs)] font-medium uppercase tracking-[0.06em] text-[var(--velox-ink-faint)]">
              {t("connectorsHub.tools.playground")}
            </span>
            <div className="inline-flex rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] p-0.5">
              <button
                type="button"
                onClick={() => switchMode("form")}
                className={`h-6 px-2.5 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] transition-colors cursor-pointer ${
                  mode === "form"
                    ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                    : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                {t("connectorsHub.tools.modeForm")}
              </button>
              <button
                type="button"
                onClick={() => switchMode("json")}
                className={`h-6 px-2.5 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] text-[length:var(--velox-text-xs)] transition-colors cursor-pointer ${
                  mode === "json"
                    ? "bg-[var(--velox-active)] text-[var(--velox-ink)] font-medium"
                    : "text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)]"
                }`}
              >
                <FileJson className="w-3 h-3" />
                {t("connectorsHub.tools.modeJson")}
              </button>
            </div>
          </div>

          {mode === "form" ? (
            parsedSchema.fields.length === 0 ? (
              <p className="text-[length:var(--velox-text-sm)] text-[var(--velox-ink-muted)] rounded-[var(--velox-radius-md)] border border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)] px-3 py-2.5">
                {t("connectorsHub.tools.noArgs")}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {parsedSchema.fields.map((field) => (
                  <div
                    key={field.name}
                    className={field.kind === "json" || field.kind === "array" ? "sm:col-span-2" : ""}
                  >
                    <SchemaInput
                      field={field}
                      value={formValues[field.name] ?? ""}
                      error={fieldErrors[field.name]}
                      onChange={(next) => {
                        setFormValues((prev) => ({ ...prev, [field.name]: next }));
                        if (fieldErrors[field.name]) {
                          setFieldErrors((prev) => {
                            const copy = { ...prev };
                            delete copy[field.name];
                            return copy;
                          });
                        }
                        if (pendingArgs) setPendingArgs(null);
                      }}
                    />
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="flex flex-col gap-1.5">
              <textarea
                rows={7}
                spellCheck={false}
                value={rawJson}
                onChange={(e) => {
                  setRawJson(e.target.value);
                  if (rawError) setRawError(null);
                  if (pendingArgs) setPendingArgs(null);
                }}
                aria-label={t("connectorsHub.tools.modeJson")}
                className="w-full px-3 py-2 rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] text-[length:var(--velox-text-xs)] font-mono text-[var(--velox-ink)] outline-none focus:border-[var(--velox-accent)] resize-y"
              />
              {rawError && <p className="text-[length:var(--velox-text-xs)] text-[var(--velox-danger-text)]">{rawError}</p>}
            </div>
          )}

          {/* Confirmation banner for non-readOnly / destructive tools */}
          {pendingArgs !== null ? (
            <div
              role="alert"
              className={`rounded-[var(--velox-radius-md)] border p-3.5 flex flex-col gap-2.5 animate-velox-fade-in ${
                selectedRisk === "destructive"
                  ? "border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)]"
                  : "border-[var(--velox-warning-border)] bg-[var(--velox-warning-bg)]"
              }`}
            >
              <div
                className={`flex items-start gap-2 text-[length:var(--velox-text-sm)] font-medium ${
                  selectedRisk === "destructive" ? "text-[var(--velox-danger-text)]" : "text-[var(--velox-warning-text)]"
                }`}
              >
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {selectedRisk === "destructive"
                    ? t("connectorsHub.tools.confirmDestructive", { tool: selected.name })
                    : t("connectorsHub.tools.confirmWrite", { tool: selected.name })}
                </span>
              </div>
              <div className="flex items-center gap-2 justify-end">
                <button type="button" onClick={() => setPendingArgs(null)} className={secondaryButton}>
                  {t("connectorsHub.tools.cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void executeCall(selected.name, pendingArgs)}
                  disabled={running}
                  className={selectedRisk === "destructive" ? dangerButton : primaryButton}
                >
                  {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  {t("connectorsHub.tools.confirmRun")}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              {needsToolConfirmation(selected) ? (
                <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
                  {t("connectorsHub.tools.willConfirm")}
                </span>
              ) : (
                <span className="text-[length:var(--velox-text-xs)] text-[var(--velox-ink-faint)]">
                  {t("connectorsHub.tools.readOnlySafe")}
                </span>
              )}
              <button
                type="button"
                onClick={handleRunClick}
                disabled={running}
                className={selectedRisk === "destructive" ? dangerButton : primaryButton}
              >
                {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                {running ? t("connectorsHub.tools.running") : t("connectorsHub.tools.run")}
              </button>
            </div>
          )}

          {/* Call error */}
          {callError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--velox-radius-md)] border border-[var(--velox-danger-border)] bg-[var(--velox-danger-bg)] px-3 py-2.5 text-[length:var(--velox-text-sm)] text-[var(--velox-danger-text)]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{callError}</span>
            </div>
          )}

          {/* Call result */}
          {result && (
            <div ref={resultRef} className="rounded-[var(--velox-radius-md)] border border-[var(--velox-border)] bg-[var(--velox-canvas)] overflow-hidden flex flex-col">
              <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--velox-border-subtle)] bg-[var(--velox-tint-subtle)] flex-wrap">
                <Badge tone={result.isError ? "danger" : "success"} size="sm">
                  {result.isError ? t("connectorsHub.tools.resultError") : t("connectorsHub.tools.resultOk")}
                </Badge>
                <span className="text-[length:var(--velox-text-xs)] tabular-nums text-[var(--velox-ink-muted)]">
                  {formatLatency(result.durationMs) ?? `${result.durationMs} ms`}
                </span>
                {result.truncated && (
                  <Badge tone="warning" size="xs">
                    {t("connectorsHub.tools.truncated")}
                  </Badge>
                )}
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={() => setOutputView((v) => (v === "text" ? "raw" : "text"))}
                  className="h-6 px-2 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] cursor-pointer"
                >
                  <Code2 className="w-3 h-3" />
                  {outputView === "raw" ? t("connectorsHub.tools.viewFormatted") : t("connectorsHub.tools.viewRaw")}
                </button>
                <button
                  type="button"
                  onClick={() => void copyOutput()}
                  className="h-6 px-2 inline-flex items-center gap-1 rounded-[var(--velox-radius-sm)] border border-[var(--velox-border)] text-[length:var(--velox-text-xs)] text-[var(--velox-ink-muted)] hover:text-[var(--velox-ink)] hover:bg-[var(--velox-hover)] cursor-pointer"
                >
                  {copiedResult ? (
                    <Check className="w-3 h-3 text-[var(--velox-success-text)]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  {copiedResult ? t("connectorsHub.copied") : t("connectorsHub.copy")}
                </button>
              </div>
              <div className="p-3 max-h-[260px] overflow-auto">
                <HighlightedOutput text={outputText} />
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
