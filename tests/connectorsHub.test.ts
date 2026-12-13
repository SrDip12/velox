import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  advancePackRun,
  CATEGORY_ORDER,
  categoryCounts,
  connectedConnectors,
  featuredConnectors,
  hubStatus,
  isHubSearchShortcut,
  needsAttention,
  nextCardIndex,
  packProgress,
  searchConnectors,
  setupKind,
  startPackRun,
} from "../src/lib/connectors.ts";
import type { ConnectorInfo, ConnectorRuntime } from "../src/lib/connectorsTypes.ts";

const connector = (over: Partial<ConnectorInfo> & { runtime?: Partial<ConnectorRuntime> }): ConnectorInfo => ({
  id: "x",
  name: "X",
  category: "code",
  description: { en: "Something", es: "Algo" },
  icon: { letter: "X", color: "#000" },
  auth: "none",
  command: "npx",
  args: [],
  env: {},
  fields: [],
  custom: false,
  state: "off",
  installedIn: [],
  fieldValues: {},
  storedSecrets: [],
  commandLine: "npx -y x",
  url: "http://127.0.0.1:43111/mcp/x",
  ...over,
  runtime: { running: false, memoryMb: 0, ...over.runtime },
});

test("hub status: off, attention (error or down), degraded, running, asleep", () => {
  assert.equal(hubStatus(connector({})), "off");
  assert.equal(hubStatus(connector({ state: "error" })), "attention");
  assert.equal(hubStatus(connector({ state: "on", runtime: { health: "down" } })), "attention");
  assert.equal(hubStatus(connector({ state: "on", runtime: { running: true, health: "degraded" } })), "degraded");
  assert.equal(hubStatus(connector({ state: "on", runtime: { running: true, health: "ok" } })), "running");
  assert.equal(hubStatus(connector({ state: "on" })), "asleep");
  // A stopped server is not "unstable": its last errors show only while it runs.
  assert.equal(hubStatus(connector({ state: "on", runtime: { health: "degraded" } })), "asleep");
  assert.equal(needsAttention(connector({ state: "error" })), true);
  assert.equal(needsAttention(connector({ state: "on" })), false);
});

test("setup kind: OAuth is one click, a secret is a token, a required field is setup", () => {
  const field = (kind: "text" | "secret" | "folder", required: boolean) => ({
    key: "k",
    label: { en: "", es: "" },
    kind,
    required,
  });
  assert.equal(setupKind(connector({ auth: "oauth" })), "oneClick");
  assert.equal(setupKind(connector({ auth: "token", fields: [field("secret", false)] })), "token");
  assert.equal(setupKind(connector({ auth: "none", fields: [field("secret", true)] })), "token");
  assert.equal(setupKind(connector({ auth: "none", fields: [field("folder", true)] })), "setup");
  assert.equal(setupKind(connector({ auth: "none", fields: [field("text", false)] })), "none");
  assert.equal(setupKind(connector({})), "none");
});

test("search ranks name prefix over tags, vendor and descriptions; all words must match", () => {
  const list = [
    connector({ id: "postgres", name: "Postgres", tags: ["sql", "database"], description: { en: "SQL", es: "SQL" } }),
    connector({ id: "supabase", name: "Supabase", tags: ["postgres", "database"], vendor: "Supabase" }),
    connector({ id: "neon", name: "Neon", description: { en: "Serverless Postgres", es: "Postgres sin servidor" } }),
    connector({ id: "github", name: "GitHub", vendor: "GitHub", tags: ["git"] }),
    connector({ id: "chrome-devtools", name: "Chrome DevTools", vendor: "Google" }),
  ];
  assert.deepEqual(
    searchConnectors(list, "postgres").map((c) => c.id),
    ["postgres", "supabase", "neon"],
  );
  assert.deepEqual(searchConnectors(list, "dev").map((c) => c.id), ["chrome-devtools"]);
  assert.deepEqual(searchConnectors(list, "google").map((c) => c.id), ["chrome-devtools"]);
  assert.deepEqual(searchConnectors(list, "postgres git"), []);
  assert.deepEqual(searchConnectors(list, "sin servidor").map((c) => c.id), ["neon"]);
  assert.equal(searchConnectors(list, "  ").length, list.length);
  // Category labels in the UI language are searchable too.
  assert.deepEqual(
    searchConnectors(list, "codigo", (c) => (c === "code" ? "Código" : c)).length,
    list.length,
  );
});

test("featured keeps catalog order; connected puts attention first, then running, then asleep", () => {
  const list = [
    connector({ id: "a", name: "A", featured: true }),
    connector({ id: "b", name: "B", state: "on" }),
    connector({ id: "c", name: "C", state: "on", runtime: { running: true } }),
    connector({ id: "d", name: "D", state: "error", featured: true }),
    connector({ id: "e", name: "E" }),
  ];
  assert.deepEqual(featuredConnectors(list).map((c) => c.id), ["a", "d"]);
  assert.deepEqual(connectedConnectors(list).map((c) => c.id), ["d", "c", "b"]);
});

test("category counts follow the contract order, unknown categories last", () => {
  const list = [
    connector({ id: "1", category: "finance" }),
    connector({ id: "2", category: "code" }),
    connector({ id: "3", category: "zzz" }),
    connector({ id: "4", category: "code" }),
    connector({ id: "5", category: "ai" }),
  ];
  assert.deepEqual(categoryCounts(list), [
    { category: "code", count: 2 },
    { category: "ai", count: 1 },
    { category: "finance", count: 1 },
    { category: "zzz", count: 1 },
  ]);
});

test("packs: progress ignores unknown ids; a run walks the pending ones in order", () => {
  const list = [
    connector({ id: "github", state: "on" }),
    connector({ id: "playwright" }),
    connector({ id: "context7", state: "error" }),
    connector({ id: "sentry" }),
  ];
  const pack = { id: "web-dev", connectorIds: ["github", "playwright", "gone", "context7", "sentry"] };
  const progress = packProgress(pack, list);
  assert.deepEqual(progress.members.map((c) => c.id), ["github", "playwright", "context7", "sentry"]);
  assert.equal(progress.connected, 2);
  assert.deepEqual(progress.pending, ["playwright", "sentry"]);

  const run = startPackRun(pack, list);
  assert.deepEqual(run, { packId: "web-dev", queue: ["playwright", "sentry"], index: 0 });
  const second = advancePackRun(run!);
  assert.equal(second?.index, 1);
  assert.equal(advancePackRun(second!), null);

  assert.equal(startPackRun({ id: "done", connectorIds: ["github"] }, list), null);
});

test("search shortcut: '/' only outside text fields, Ctrl+F anywhere", () => {
  const key = (k: string, ctrl = false) => ({ key: k, ctrlKey: ctrl, shiftKey: false, altKey: false, metaKey: false });
  assert.equal(isHubSearchShortcut(key("/"), false), true);
  assert.equal(isHubSearchShortcut(key("/"), true), false);
  assert.equal(isHubSearchShortcut(key("f", true), true), true);
  assert.equal(isHubSearchShortcut(key("F", true), false), true);
  assert.equal(isHubSearchShortcut(key("f"), false), false);
  assert.equal(isHubSearchShortcut({ ...key("f", true), shiftKey: true }, false), false);
});

test("arrow navigation: left/right in DOM order, up/down to the nearest card in the next row", () => {
  // Two rows of three 100x50 cards, then a row with one card under the middle column.
  const r = (left: number, top: number) => ({ left, top, width: 100, height: 50 });
  const rects = [r(0, 0), r(110, 0), r(220, 0), r(0, 60), r(110, 60), r(220, 60), r(110, 120)];
  assert.equal(nextCardIndex(rects, 0, "ArrowRight"), 1);
  assert.equal(nextCardIndex(rects, 0, "ArrowLeft"), 0);
  assert.equal(nextCardIndex(rects, 6, "ArrowRight"), 6);
  assert.equal(nextCardIndex(rects, 1, "ArrowDown"), 4);
  assert.equal(nextCardIndex(rects, 5, "ArrowDown"), 6);
  assert.equal(nextCardIndex(rects, 6, "ArrowDown"), 6);
  assert.equal(nextCardIndex(rects, 6, "ArrowUp"), 4);
  assert.equal(nextCardIndex(rects, 2, "ArrowUp"), 2);
  assert.equal(nextCardIndex(rects, 9, "ArrowUp"), 9);
});

test("every catalog category is in the hub order and has a label in both languages", () => {
  const catalog = JSON.parse(
    readFileSync(new URL("../src-tauri/src/connectors/catalog.json", import.meta.url), "utf8"),
  ) as { connectors: { category: string }[] };
  const en = readFileSync(new URL("../src/i18n/en.ts", import.meta.url), "utf8");
  const es = readFileSync(new URL("../src/i18n/es.ts", import.meta.url), "utf8");
  for (const category of new Set(catalog.connectors.map((c) => c.category))) {
    assert.ok((CATEGORY_ORDER as readonly string[]).includes(category), category);
  }
  for (const category of CATEGORY_ORDER) {
    assert.ok(en.includes(`"connectors.category.${category}":`), `en ${category}`);
    assert.ok(es.includes(`"connectors.category.${category}":`), `es ${category}`);
  }
});
