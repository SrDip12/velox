/** Pure helpers for the Connectors panel (no React, tested in node). */
import type { ConnectorInfo, ConnectorPack, ConnectorTarget, Localized } from "./connectorsTypes.ts";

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
