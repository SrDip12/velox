/** Pure helpers for the Connectors panel (no React, tested in node). */
import type {
  ConnectorInfo,
  ConnectorLogLine,
  ConnectorPack,
  ConnectorRuntimeEvent,
  ConnectorsOverview,
  ConnectorTarget,
  ConnectorTool,
  Localized,
  RegistryInstallOption,
  RegistrySearchResult,
  RegistryServer,
} from "./connectorsTypes.ts";

/** Window event that opens the panel (Command Palette, Ctrl+Shift+K, future buttons). */
export const OPEN_CONNECTORS_EVENT = "velox:open-connectors";

export function openConnectorsPanel(): void {
  window.dispatchEvent(new CustomEvent(OPEN_CONNECTORS_EVENT));
}

/** Ctrl+Shift+K. */
export function isConnectorsShortcut(ev: Pick<KeyboardEvent, "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "key">): boolean {
  return ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey && ev.key.toLowerCase() === "k";
}

/** Every category of the round-5 contract, in the order the hub lists them. */
export const CATEGORY_ORDER = [
  "code",
  "projects",
  "docs",
  "data",
  "cloud",
  "design",
  "productivity",
  "communication",
  "search",
  "web",
  "browser",
  "ai",
  "finance",
  "custom",
] as const;
export type ConnectorCategory = (typeof CATEGORY_ORDER)[number];

export function localized(text: Localized, locale: "en" | "es"): string {
  return text[locale] || text.en;
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Every word of `query` must appear in the name, id, category or description (any language). */
export function filterConnectors(
  list: readonly ConnectorInfo[],
  query: string,
  categoryLabel: (category: string) => string = (c) => c,
): ConnectorInfo[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((c) => {
    const hay = fold(
      [c.name, c.id, c.category, categoryLabel(c.category), c.description.en, c.description.es].join(" "),
    );
    return words.every((w) => hay.includes(w));
  });
}

/** Groups in `CATEGORY_ORDER` (unknown categories last), keeping catalog order inside each. */
export function groupByCategory(
  list: readonly ConnectorInfo[],
): { category: string; items: ConnectorInfo[] }[] {
  const groups = new Map<string, ConnectorInfo[]>();
  for (const c of list) {
    const items = groups.get(c.category) ?? [];
    items.push(c);
    groups.set(c.category, items);
  }
  const rank = (cat: string) => {
    const i = (CATEGORY_ORDER as readonly string[]).indexOf(cat);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  return [...groups.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([category, items]) => ({ category, items }));
}

/** Targets checked when the dialog opens: where it is installed, or every detected agent. */
export function defaultTargets(connector: ConnectorInfo, targets: readonly ConnectorTarget[]): string[] {
  const ids = targets.map((t) => t.id);
  if (connector.state !== "off" && connector.installedIn.length > 0) {
    return ids.filter((id) => connector.installedIn.includes(id));
  }
  return ids;
}

/** Values to send: trimmed, empty ones dropped (an empty secret keeps the stored one). */
export function typedValues(values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const t = v.trim();
    if (t) out[k] = t;
  }
  return out;
}

/** Required fields with no value typed and nothing stored. */
export function missingRequired(connector: ConnectorInfo, values: Record<string, string>): string[] {
  return connector.fields
    .filter((f) => f.required)
    .filter((f) => !(values[f.key] ?? "").trim())
    .filter((f) => !(f.kind === "secret" && connector.storedSecrets.includes(f.key)))
    .map((f) => f.key);
}

/**
 * The exact command line for the current values: `{field}` placeholders of non-secret fields
 * are filled in; secrets never appear (they reach the server through its environment).
 */
export function previewCommand(connector: ConnectorInfo, values: Record<string, string>): string {
  let line = connector.commandLine;
  for (const f of connector.fields) {
    if (f.kind === "secret") continue;
    const v = (values[f.key] ?? connector.fieldValues[f.key] ?? "").trim();
    const quoted = /\s/.test(v) ? `"${v}"` : v;
    line = line.split(`{${f.key}}`).join(v ? quoted : `<${f.key}>`);
  }
  return line;
}

/** Mirrors the backend's `display_command`: args joined, quoted when they contain spaces. */
export function commandLineOf(
  command: string,
  args: readonly string[],
  _fields: readonly { key: string }[] = [],
): string {
  return [command, ...args].map((part) => (part.includes(" ") ? `"${part}"` : part)).join(" ");
}

/** Splits an arguments line like a shell would for simple quoting: `-y "my pkg" x`. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Whether installing pulls a package from the internet the first time. */
export function downloadsPackage(connector: Pick<ConnectorInfo, "command">): boolean {
  const program = connector.command.split(/[\\/]/).pop()?.toLowerCase().replace(/\.(cmd|exe)$/, "");
  return program === "npx" || program === "uvx";
}

/** Relative luminance below ~0.08 (near black): such brand colors vanish on dark themes. */
export function isDarkColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = Number.parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return l < 0.08;
}

/** Chips above the grid: "all" plus the categories that have connectors, in order. */
export function categoryChips(list: readonly ConnectorInfo[]): string[] {
  return ["all", ...groupByCategory(list).map((g) => g.category)];
}

/** Connectors of one chip ("all" keeps everything), in category order then catalog order. */
export function inCategory(list: readonly ConnectorInfo[], chip: string): ConnectorInfo[] {
  const ordered = groupByCategory(list).flatMap((g) => g.items);
  return chip === "all" ? ordered : ordered.filter((c) => c.category === chip);
}

/** Counts for the panel header. */
export function connectedCount(list: readonly ConnectorInfo[]): number {
  return list.filter((c) => c.state !== "off").length;
}

// ===================== Round 5 hub helpers (lane R) =====================

/** What a card's status chip says. "off" shows no chip (the card offers "Connect" instead). */
export type HubStatus = "off" | "attention" | "degraded" | "running" | "asleep";

export function hubStatus(c: Pick<ConnectorInfo, "state" | "runtime">): HubStatus {
  if (c.state === "off") return "off";
  if (c.state === "error" || c.runtime.health === "down") return "attention";
  if (c.runtime.running && c.runtime.health === "degraded") return "degraded";
  return c.runtime.running ? "running" : "asleep";
}

export function needsAttention(c: Pick<ConnectorInfo, "state" | "runtime">): boolean {
  return hubStatus(c) === "attention";
}

/**
 * How much setup connecting takes: OAuth is a browser sign-in ("one click"), a token must be
 * pasted, "setup" means a required non-secret field (a folder, a project id), "none" is nothing.
 */
export type SetupKind = "oneClick" | "token" | "setup" | "none";

export function setupKind(c: Pick<ConnectorInfo, "auth" | "fields">): SetupKind {
  if (c.auth === "oauth") return "oneClick";
  if (c.auth === "token" || c.fields.some((f) => f.kind === "secret" && f.required)) return "token";
  if (c.fields.some((f) => f.required)) return "setup";
  return "none";
}

/**
 * Hub search: every word must match somewhere (name, id, vendor, tags, category, descriptions),
 * then results are ranked: name starts with the query, a word of the name starts with it, a tag
 * or the vendor matches, and last the descriptions. Ties keep `list` order.
 */
export function searchConnectors(
  list: readonly ConnectorInfo[],
  query: string,
  categoryLabel: (category: string) => string = (c) => c,
): ConnectorInfo[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  const scored: { c: ConnectorInfo; score: number; i: number }[] = [];
  list.forEach((c, i) => {
    const name = fold(c.name);
    const strong = fold([c.id, c.vendor ?? "", ...(c.tags ?? []), c.category, categoryLabel(c.category)].join(" "));
    const weak = fold([c.description.en, c.description.es].join(" "));
    let score = 0;
    for (const w of words) {
      if (name.startsWith(w)) score += 100;
      else if (name.split(/[\s.\-_]+/).some((part) => part.startsWith(w))) score += 60;
      else if (name.includes(w)) score += 40;
      else if (strong.includes(w)) score += 20;
      else if (weak.includes(w)) score += 5;
      else return;
    }
    scored.push({ c, score, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.c);
}

/** Featured connectors in catalog order. */
export function featuredConnectors(list: readonly ConnectorInfo[]): ConnectorInfo[] {
  return list.filter((c) => c.featured);
}

/** "Connected" section: the ones needing attention first, then running, then asleep, by name. */
export function connectedConnectors(list: readonly ConnectorInfo[]): ConnectorInfo[] {
  const rank: Record<HubStatus, number> = { attention: 0, degraded: 1, running: 2, asleep: 3, off: 4 };
  return list
    .filter((c) => c.state !== "off")
    .sort((a, b) => rank[hubStatus(a)] - rank[hubStatus(b)] || a.name.localeCompare(b.name));
}

/** Sidebar entries: categories that have connectors, in `CATEGORY_ORDER`, with counts. */
export function categoryCounts(list: readonly ConnectorInfo[]): { category: string; count: number }[] {
  return groupByCategory(list).map((g) => ({ category: g.category, count: g.items.length }));
}

/** A pack's connectors that exist in this catalog, and how many are already connected. */
export function packProgress(
  pack: Pick<ConnectorPack, "connectorIds">,
  list: readonly ConnectorInfo[],
): { members: ConnectorInfo[]; connected: number; pending: string[] } {
  const byId = new Map(list.map((c) => [c.id, c]));
  const members = pack.connectorIds.map((id) => byId.get(id)).filter((c): c is ConnectorInfo => !!c);
  const pending = members.filter((c) => c.state === "off").map((c) => c.id);
  return { members, connected: members.length - pending.length, pending };
}

/** Where a pack run stands: the connector whose dialog is open, and its position. */
export interface PackRun {
  packId: string;
  queue: string[];
  index: number;
}

export function startPackRun(
  pack: Pick<ConnectorPack, "id" | "connectorIds">,
  list: readonly ConnectorInfo[],
): PackRun | null {
  const { pending } = packProgress(pack, list);
  return pending.length > 0 ? { packId: pack.id, queue: pending, index: 0 } : null;
}

/** Moves to the next connector of the run, or ends it (null) after the last one. */
export function advancePackRun(run: PackRun): PackRun | null {
  return run.index + 1 < run.queue.length ? { ...run, index: run.index + 1 } : null;
}

/** "/" (outside a text field) or Ctrl+F focuses the hub search. */
export function isHubSearchShortcut(
  ev: Pick<KeyboardEvent, "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "key">,
  inTextField: boolean,
): boolean {
  if (ev.key === "/" && !ev.ctrlKey && !ev.altKey && !ev.metaKey) return !inTextField;
  return ev.ctrlKey && !ev.shiftKey && !ev.altKey && !ev.metaKey && ev.key.toLowerCase() === "f";
}

/**
 * Arrow-key navigation between cards laid out in rows: Left/Right step through `rects` in DOM
 * order; Up/Down jump to the nearest card (by horizontal center) in the closest row above or
 * below. Returns the index to focus, or `current` when there is nowhere to go.
 */
export function nextCardIndex(
  rects: readonly { left: number; top: number; width: number; height: number }[],
  current: number,
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
): number {
  if (current < 0 || current >= rects.length) return current;
  if (key === "ArrowLeft") return Math.max(0, current - 1);
  if (key === "ArrowRight") return Math.min(rects.length - 1, current + 1);
  const here = rects[current];
  const cx = here.left + here.width / 2;
  const down = key === "ArrowDown";
  let best = current;
  let bestRow = Infinity;
  let bestDx = Infinity;
  rects.forEach((r, i) => {
    const dy = down ? r.top - here.top : here.top - r.top;
    // Same row (within a few px) does not count; we want the next row in that direction.
    if (dy <= Math.min(8, here.height / 2)) return;
    const dx = Math.abs(r.left + r.width / 2 - cx);
    if (dy < bestRow - 1 || (Math.abs(dy - bestRow) <= 1 && dx < bestDx)) {
      best = i;
      bestRow = dy;
      bestDx = dx;
    }
  });
  return best;
}

// ===================== Round 5 detail & playground helpers (lane R) =====================

export type DetailTab = "overview" | "tools" | "logs" | "settings";

/**
 * Which tab a connector opens on: when connecting or fixing an error on a connector that needs
 * fields (tokens, folders), go straight to Settings; otherwise start on Overview.
 */
export function initialDetailTab(
  connector: Pick<ConnectorInfo, "state" | "fields">,
  intent: "connect" | "open",
): DetailTab {
  if (connector.fields.length > 0 && (intent === "connect" || connector.state === "error")) {
    return "settings";
  }
  return "overview";
}

export type SchemaFieldKind = "string" | "number" | "integer" | "boolean" | "enum" | "array" | "json";
export type PrimitiveItemType = "string" | "number" | "integer" | "boolean";

export interface SchemaField {
  name: string;
  kind: SchemaFieldKind;
  required: boolean;
  description?: string;
  defaultValue?: unknown;
  enumValues?: (string | number | boolean)[];
  itemType?: PrimitiveItemType;
  minimum?: number;
  maximum?: number;
}

type JsonObject = Record<string, unknown>;

function isPlainObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function primarySchemaType(rawType: unknown): string | null {
  if (typeof rawType === "string") return rawType;
  if (Array.isArray(rawType)) {
    const nonNull = rawType.find((x): x is string => typeof x === "string" && x !== "null");
    return nonNull ?? null;
  }
  return null;
}

function asPrimitiveItemType(raw: unknown): PrimitiveItemType | null {
  const t = primarySchemaType(raw);
  if (t === "string" || t === "number" || t === "integer" || t === "boolean") return t;
  return null;
}

/**
 * Turns an MCP tool's JSON Schema `inputSchema` into form fields for the playground.
 * Handles string, number, integer, boolean, enum, simple primitive arrays, and falls back
 * per-field to raw JSON for nested objects / complex schemas.
 */
export function schemaFields(inputSchema: unknown): { fields: SchemaField[]; hasComplex: boolean } {
  if (!isPlainObject(inputSchema)) return { fields: [], hasComplex: false };
  const props = inputSchema.properties;
  if (!isPlainObject(props)) return { fields: [], hasComplex: false };
  const requiredSet = new Set(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter((r): r is string => typeof r === "string")
      : [],
  );

  const fields: SchemaField[] = [];
  let hasComplex = false;

  for (const [name, rawDef] of Object.entries(props)) {
    const def = isPlainObject(rawDef) ? rawDef : {};
    const required = requiredSet.has(name);
    const description = typeof def.description === "string" ? def.description : undefined;
    const defaultValue = "default" in def ? def.default : undefined;
    const minimum = typeof def.minimum === "number" ? def.minimum : undefined;
    const maximum = typeof def.maximum === "number" ? def.maximum : undefined;

    if (
      Array.isArray(def.enum) &&
      def.enum.length > 0 &&
      def.enum.every(
        (v): v is string | number | boolean =>
          typeof v === "string" || typeof v === "number" || typeof v === "boolean",
      )
    ) {
      fields.push({ name, kind: "enum", required, description, defaultValue, enumValues: def.enum });
      continue;
    }

    const type = primarySchemaType(def.type);
    if (type === "string" || type === "number" || type === "integer" || type === "boolean") {
      fields.push({ name, kind: type, required, description, defaultValue, minimum, maximum });
      continue;
    }

    if (type === "array") {
      const items = isPlainObject(def.items) ? def.items : null;
      const itemType = items ? asPrimitiveItemType(items.type) : "string";
      if (itemType) {
        fields.push({ name, kind: "array", required, description, defaultValue, itemType });
        continue;
      }
    }

    hasComplex = true;
    fields.push({ name, kind: "json", required, description, defaultValue });
  }

  return { fields, hasComplex };
}

/** Initial text-form state populated from each field's schema default (empty when absent). */
export function initialSchemaValues(fields: readonly SchemaField[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if (f.defaultValue === undefined || f.defaultValue === null) {
      out[f.name] = "";
    } else if (f.kind === "array" && Array.isArray(f.defaultValue)) {
      out[f.name] = f.defaultValue.map((x) => String(x)).join(", ");
    } else if (f.kind === "json") {
      out[f.name] = JSON.stringify(f.defaultValue, null, 2);
    } else {
      out[f.name] = String(f.defaultValue);
    }
  }
  return out;
}

export type FieldBuildError = "required" | "number" | "integer" | "boolean" | "json";

/** Validates and coerces playground form strings into the typed JSON object sent to `call_connector_tool`. */
export function buildToolArgs(
  fields: readonly SchemaField[],
  values: Record<string, string>,
): { ok: true; args: Record<string, unknown> } | { ok: false; errors: Record<string, FieldBuildError> } {
  const args: Record<string, unknown> = {};
  const errors: Record<string, FieldBuildError> = {};

  for (const f of fields) {
    const raw = values[f.name] ?? "";
    const trimmed = raw.trim();
    if (!trimmed) {
      if (f.required) errors[f.name] = "required";
      continue;
    }

    if (f.kind === "string") {
      args[f.name] = raw;
    } else if (f.kind === "number") {
      const n = Number(trimmed);
      if (!Number.isFinite(n)) errors[f.name] = "number";
      else args[f.name] = n;
    } else if (f.kind === "integer") {
      const n = Number(trimmed);
      if (!Number.isInteger(n)) errors[f.name] = "integer";
      else args[f.name] = n;
    } else if (f.kind === "boolean") {
      if (trimmed === "true") args[f.name] = true;
      else if (trimmed === "false") args[f.name] = false;
      else errors[f.name] = "boolean";
    } else if (f.kind === "enum") {
      const matched = f.enumValues?.find((v) => String(v) === trimmed);
      args[f.name] = matched !== undefined ? matched : raw;
    } else if (f.kind === "array") {
      const parts = trimmed
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) {
        if (f.required) errors[f.name] = "required";
        continue;
      }
      if (f.itemType === "number") {
        const nums = parts.map(Number);
        if (nums.some((n) => !Number.isFinite(n))) errors[f.name] = "number";
        else args[f.name] = nums;
      } else if (f.itemType === "integer") {
        const ints = parts.map(Number);
        if (ints.some((n) => !Number.isInteger(n))) errors[f.name] = "integer";
        else args[f.name] = ints;
      } else if (f.itemType === "boolean") {
        const bools: boolean[] = [];
        let bad = false;
        for (const p of parts) {
          if (p === "true") bools.push(true);
          else if (p === "false") bools.push(false);
          else bad = true;
        }
        if (bad) errors[f.name] = "boolean";
        else args[f.name] = bools;
      } else {
        args[f.name] = parts;
      }
    } else {
      try {
        args[f.name] = JSON.parse(trimmed);
      } catch {
        errors[f.name] = "json";
      }
    }
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, args };
}

/** Parses raw JSON playground input; blank input means `{}` (no arguments). */
export function parseRawToolArgs(
  text: string,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: "invalidJson" | "notObject" } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, args: {} };
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isPlainObject(parsed)) return { ok: false, error: "notObject" };
    return { ok: true, args: parsed };
  } catch {
    return { ok: false, error: "invalidJson" };
  }
}

export type ToolRisk = "readOnly" | "destructive" | "write";

/** Classifies a tool from its MCP annotations. Destructive always wins; omitted hints are treated as write. */
export function toolRisk(tool: Pick<ConnectorTool, "annotations">): ToolRisk {
  if (tool.annotations?.destructiveHint === true) return "destructive";
  if (tool.annotations?.readOnlyHint === true) return "readOnly";
  return "write";
}

/** Playground asks for confirmation before running any tool that is not explicitly readOnly. */
export function needsToolConfirmation(tool: Pick<ConnectorTool, "annotations">): boolean {
  return toolRisk(tool) !== "readOnly";
}

/** Multi-word accent-folded search across a connector's tool list. */
export function filterTools(tools: readonly ConnectorTool[], query: string): ConnectorTool[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...tools];
  return tools.filter((tool) => {
    const hay = fold([tool.name, tool.title ?? "", tool.description ?? ""].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

export type LogStreamFilter = "all" | "stderr" | "event";

export function filterLogLines(
  lines: readonly ConnectorLogLine[],
  query: string,
  stream: LogStreamFilter,
): ConnectorLogLine[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return lines.filter((line) => {
    if (stream !== "all" && line.stream !== stream) return false;
    if (words.length === 0) return true;
    const hay = fold(`${line.stream} ${line.text}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Formats an ISO timestamp as local `HH:MM:SS` for compact log display. */
export function formatLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatLogsForCopy(lines: readonly ConnectorLogLine[]): string {
  return lines.map((l) => `[${l.at}] [${l.stream}] ${l.text}`).join("\n");
}

export interface RelativeDuration {
  unit: "s" | "m" | "h" | "d";
  value: number;
}

/** Elapsed time since an ISO timestamp, quantized for compact runtime metric display. */
export function durationSince(iso: string | null | undefined, nowMs: number): RelativeDuration | null {
  if (!iso) return null;
  const start = Date.parse(iso);
  if (Number.isNaN(start)) return null;
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (sec < 60) return { unit: "s", value: sec };
  const min = Math.floor(sec / 60);
  if (min < 60) return { unit: "m", value: min };
  const hours = Math.floor(min / 60);
  if (hours < 24) return { unit: "h", value: hours };
  return { unit: "d", value: Math.floor(hours / 24) };
}

export function formatLatency(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export type JsonTokenKind = "key" | "string" | "number" | "boolean" | "null" | "punct";
export interface JsonToken {
  kind: JsonTokenKind;
  text: string;
}

/** Lightweight JSON tokenizer for playground result highlighting (no dependencies, safe on any string). */
export function tokenizeJson(text: string): JsonToken[] | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const tokens: JsonToken[] = [];
  const re =
    /("(?:\\u[0-9a-fA-F]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false)\b|\b(null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) tokens.push({ kind: "punct", text: text.slice(last, m.index) });
    if (m[1] !== undefined) {
      tokens.push({ kind: m[2] ? "key" : "string", text: m[1] });
      if (m[2]) tokens.push({ kind: "punct", text: m[2] });
    } else if (m[3] !== undefined) {
      tokens.push({ kind: "boolean", text: m[3] });
    } else if (m[4] !== undefined) {
      tokens.push({ kind: "null", text: m[4] });
    } else if (m[5] !== undefined) {
      tokens.push({ kind: "number", text: m[5] });
    }
    last = re.lastIndex;
  }
  if (last < text.length) tokens.push({ kind: "punct", text: text.slice(last) });
  return tokens;
}

// ===================== Round 5 registry & live runtime helpers (lane R) =====================

/**
 * Patches one connector in an `overview` from a live `connector-runtime` event without
 * reloading the full list or cloning untouched connector entries (preserves card memoization).
 */
export function applyRuntimeEvent(
  overview: ConnectorsOverview,
  ev: ConnectorRuntimeEvent,
): ConnectorsOverview {
  const index = overview.connectors.findIndex((c) => c.id === ev.id);
  if (index === -1) return overview;
  const prev = overview.connectors[index];
  const nextConnector: ConnectorInfo = {
    ...prev,
    state: ev.state,
    error: ev.error ?? undefined,
    runtime: { ...prev.runtime, ...ev.runtime },
  };
  const nextList = overview.connectors.slice();
  nextList[index] = nextConnector;
  return { ...overview, connectors: nextList };
}

/** First supported install option index for a registry server, or 0 (or -1 when empty). */
export function defaultInstallOption(server: Pick<RegistryServer, "options">): number {
  if (server.options.length === 0) return -1;
  const supported = server.options.findIndex((o) => o.supported);
  return supported >= 0 ? supported : 0;
}

/** Appends a page of registry servers while deduplicating by registry `name`. */
export function mergeRegistryPages(
  existing: readonly RegistryServer[],
  incoming: readonly RegistryServer[],
): RegistryServer[] {
  const byName = new Map<string, number>();
  const out: RegistryServer[] = [];
  for (const s of existing) {
    byName.set(s.name, out.length);
    out.push(s);
  }
  for (const s of incoming) {
    const idx = byName.get(s.name);
    if (idx !== undefined) out[idx] = s;
    else {
      byName.set(s.name, out.length);
      out.push(s);
    }
  }
  return out;
}

/** Counts extra registry matches (excluding entries already covered by the curated catalog). */
export function extraRegistryCount(
  res: Pick<RegistrySearchResult, "servers" | "nextCursor">,
): { count: number; hasMore: boolean } {
  const count = res.servers.filter((s) => !s.curatedId).length;
  return { count, hasMore: !!res.nextCursor };
}

/** Allows only http/https links from untrusted community registry entries. */
export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

export function registryOptionLabel(kind: RegistryInstallOption["kind"]): string {
  switch (kind) {
    case "remote":
      return "Remote";
    case "npm":
      return "npm";
    case "pypi":
      return "PyPI";
    case "oci":
      return "Docker";
  }
}

export function formatRegistryDate(iso: string | null | undefined, locale: "en" | "es"): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale === "es" ? "es" : "en", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}
