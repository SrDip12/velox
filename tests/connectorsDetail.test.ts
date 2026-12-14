import assert from "node:assert/strict";
import test from "node:test";
import {
  buildToolArgs,
  durationSince,
  filterLogLines,
  filterTools,
  formatLatency,
  formatLogsForCopy,
  initialDetailTab,
  initialSchemaValues,
  needsToolConfirmation,
  parseRawToolArgs,
  schemaFields,
  tokenizeJson,
  toolRisk,
} from "../src/lib/connectors.ts";
import type { ConnectorLogLine, ConnectorTool } from "../src/lib/connectorsTypes.ts";

test("initialDetailTab picks settings when connecting or fixing an error with fields, else overview", () => {
  const secretField = { key: "token", label: { en: "Token", es: "Token" }, kind: "secret" as const, required: true };
  assert.equal(initialDetailTab({ state: "off", fields: [secretField] }, "connect"), "settings");
  assert.equal(initialDetailTab({ state: "off", fields: [] }, "connect"), "overview");
  assert.equal(initialDetailTab({ state: "error", fields: [secretField] }, "open"), "settings");
  assert.equal(initialDetailTab({ state: "error", fields: [] }, "open"), "overview");
  assert.equal(initialDetailTab({ state: "on", fields: [secretField] }, "open"), "overview");
});

test("schemaFields parses string, number, integer, boolean, enum, simple arrays, nullable types and json fallback", () => {
  const schema = {
    type: "object",
    properties: {
      query: { type: "string", description: "Search string" },
      limit: { type: "integer", default: 20, minimum: 1, maximum: 100 },
      score: { type: ["number", "null"] },
      draft: { type: "boolean", default: false },
      state: { type: "string", enum: ["open", "closed", "all"], default: "open" },
      labels: { type: "array", items: { type: "string" } },
      ids: { type: "array", items: { type: "integer" } },
      filters: { type: "object", properties: { author: { type: "string" } } },
    },
    required: ["query", "state"],
  };

  const { fields, hasComplex } = schemaFields(schema);
  assert.equal(hasComplex, true);
  assert.deepEqual(
    fields.map((f) => [f.name, f.kind, f.required]),
    [
      ["query", "string", true],
      ["limit", "integer", false],
      ["score", "number", false],
      ["draft", "boolean", false],
      ["state", "enum", true],
      ["labels", "array", false],
      ["ids", "array", false],
      ["filters", "json", false],
    ],
  );
  assert.equal(fields[1].minimum, 1);
  assert.equal(fields[1].maximum, 100);
  assert.deepEqual(fields[4].enumValues, ["open", "closed", "all"]);
  assert.equal(fields[5].itemType, "string");
  assert.equal(fields[6].itemType, "integer");

  const init = initialSchemaValues(fields);
  assert.equal(init.query, "");
  assert.equal(init.limit, "20");
  assert.equal(init.draft, "false");
  assert.equal(init.state, "open");
});

test("schemaFields handles missing or empty schemas without error", () => {
  assert.deepEqual(schemaFields(undefined), { fields: [], hasComplex: false });
  assert.deepEqual(schemaFields({ type: "object" }), { fields: [], hasComplex: false });
  assert.deepEqual(schemaFields("not-an-object"), { fields: [], hasComplex: false });
});

test("buildToolArgs validates required fields, coerces types, splits simple arrays and reports errors", () => {
  const { fields } = schemaFields({
    type: "object",
    properties: {
      query: { type: "string" },
      perPage: { type: "integer" },
      weight: { type: "number" },
      includeClosed: { type: "boolean" },
      priority: { enum: [1, 2, 3] },
      labels: { type: "array", items: { type: "string" } },
      ports: { type: "array", items: { type: "integer" } },
      meta: { type: "object" },
    },
    required: ["query"],
  });

  const ok = buildToolArgs(fields, {
    query: "is:open label:bug",
    perPage: "25",
    weight: "0.75",
    includeClosed: "true",
    priority: "2",
    labels: "bug, urgent\ntriage",
    ports: "80, 443",
    meta: '{"env":"prod"}',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.args, {
      query: "is:open label:bug",
      perPage: 25,
      weight: 0.75,
      includeClosed: true,
      priority: 2,
      labels: ["bug", "urgent", "triage"],
      ports: [80, 443],
      meta: { env: "prod" },
    });
  }

  // Optional empty fields are omitted cleanly.
  const minimal = buildToolArgs(fields, { query: "hi" });
  assert.deepEqual(minimal, { ok: true, args: { query: "hi" } });

  // Validation errors collected per field.
  const bad = buildToolArgs(fields, {
    query: "   ",
    perPage: "3.5",
    weight: "nope",
    includeClosed: "maybe",
    ports: "80, bad",
    meta: "{broken",
  });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.deepEqual(bad.errors, {
      query: "required",
      perPage: "integer",
      weight: "number",
      includeClosed: "boolean",
      ports: "integer",
      meta: "json",
    });
  }
});

test("parseRawToolArgs accepts empty string as {}, rejects invalid JSON and non-objects", () => {
  assert.deepEqual(parseRawToolArgs("  "), { ok: true, args: {} });
  assert.deepEqual(parseRawToolArgs('{"a": 1}'), { ok: true, args: { a: 1 } });
  assert.deepEqual(parseRawToolArgs("[1, 2]"), { ok: false, error: "notObject" });
  assert.deepEqual(parseRawToolArgs("42"), { ok: false, error: "notObject" });
  assert.deepEqual(parseRawToolArgs("{oops"), { ok: false, error: "invalidJson" });
});

test("toolRisk and needsToolConfirmation require confirmation unless readOnlyHint is true and not destructive", () => {
  assert.equal(toolRisk({ annotations: { readOnlyHint: true } }), "readOnly");
  assert.equal(needsToolConfirmation({ annotations: { readOnlyHint: true } }), false);

  assert.equal(toolRisk({ annotations: { destructiveHint: true } }), "destructive");
  assert.equal(needsToolConfirmation({ annotations: { destructiveHint: true } }), true);

  // Destructive overrides readOnly if a server sends contradictory hints.
  assert.equal(toolRisk({ annotations: { readOnlyHint: true, destructiveHint: true } }), "destructive");
  assert.equal(needsToolConfirmation({ annotations: { readOnlyHint: true, destructiveHint: true } }), true);

  assert.equal(toolRisk({ annotations: { readOnlyHint: false } }), "write");
  assert.equal(needsToolConfirmation({ annotations: { readOnlyHint: false } }), true);

  // Missing annotations default to write -> confirmation required.
  assert.equal(toolRisk({ annotations: null }), "write");
  assert.equal(needsToolConfirmation({}), true);
});

test("filterTools matches name, title and description across accents and words", () => {
  const tools: ConnectorTool[] = [
    { name: "search_issues", title: "Search issues", description: "Find issues and pull requests." },
    { name: "create_issue", title: "Create issue", description: "Open a new issue." },
    { name: "delete_branch", description: "Delete a branch permanently." },
  ];
  assert.deepEqual(filterTools(tools, "pull search").map((t) => t.name), ["search_issues"]);
  assert.deepEqual(filterTools(tools, "delete").map((t) => t.name), ["delete_branch"]);
  assert.equal(filterTools(tools, "").length, 3);
});

test("filterLogLines filters by stream and query, and formatLogsForCopy joins lines cleanly", () => {
  const lines: ConnectorLogLine[] = [
    { at: "2026-12-13T10:00:00Z", stream: "event", text: "Started github (pid 4242)" },
    { at: "2026-12-13T10:01:00Z", stream: "stderr", text: "tools/call search_issues 412ms" },
    { at: "2026-12-13T10:02:00Z", stream: "stderr", text: "429 Too Many Requests" },
  ];
  assert.equal(filterLogLines(lines, "", "all").length, 3);
  assert.equal(filterLogLines(lines, "", "event").length, 1);
  assert.deepEqual(
    filterLogLines(lines, "429", "stderr").map((l) => l.text),
    ["429 Too Many Requests"],
  );
  assert.equal(
    formatLogsForCopy(lines.slice(0, 2)),
    "[2026-12-13T10:00:00Z] [event] Started github (pid 4242)\n[2026-12-13T10:01:00Z] [stderr] tools/call search_issues 412ms",
  );
});

test("durationSince and formatLatency format runtime metrics cleanly", () => {
  const now = Date.parse("2026-12-13T12:00:00Z");
  assert.deepEqual(durationSince("2026-12-13T11:59:20Z", now), { unit: "s", value: 40 });
  assert.deepEqual(durationSince("2026-12-13T11:15:00Z", now), { unit: "m", value: 45 });
  assert.deepEqual(durationSince("2026-12-13T09:00:00Z", now), { unit: "h", value: 3 });
  assert.deepEqual(durationSince("2026-12-11T12:00:00Z", now), { unit: "d", value: 2 });
  assert.equal(durationSince(null, now), null);

  assert.equal(formatLatency(412), "412 ms");
  assert.equal(formatLatency(2310), "2.3 s");
  assert.equal(formatLatency(null), null);
});

test("tokenizeJson splits valid JSON into typed tokens and returns null for plain text", () => {
  const tokens = tokenizeJson('{"ok": true, "count": 3, "err": null}');
  assert.ok(tokens);
  assert.deepEqual(
    tokens.filter((t) => t.kind !== "punct"),
    [
      { kind: "key", text: '"ok"' },
      { kind: "boolean", text: "true" },
      { kind: "key", text: '"count"' },
      { kind: "number", text: "3" },
      { kind: "key", text: '"err"' },
      { kind: "null", text: "null" },
    ],
  );
  assert.equal(tokenizeJson("plain text output"), null);
});
