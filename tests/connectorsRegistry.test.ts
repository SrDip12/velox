import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRuntimeEvent,
  defaultInstallOption,
  extraRegistryCount,
  formatRegistryDate,
  mergeRegistryPages,
  registryOptionLabel,
  safeExternalUrl,
} from "../src/lib/connectors.ts";
import type {
  ConnectorInfo,
  ConnectorsOverview,
  RegistryServer,
} from "../src/lib/connectorsTypes.ts";

const makeConnector = (id: string, over: Partial<ConnectorInfo> = {}): ConnectorInfo => ({
  id,
  name: id,
  category: "code",
  description: { en: "desc", es: "desc" },
  icon: { letter: "X", color: "#000" },
  auth: "none",
  command: "npx",
  args: [],
  env: {},
  fields: [],
  custom: false,
  state: "on",
  installedIn: ["claude"],
  fieldValues: {},
  storedSecrets: [],
  commandLine: "npx -y x",
  url: `http://127.0.0.1:43111/mcp/${id}`,
  runtime: { running: false, memoryMb: 0, callCount: 5, errorCount: 0, health: "unknown" },
  ...over,
});

const makeServer = (name: string, over: Partial<RegistryServer> = {}): RegistryServer => ({
  name,
  title: name,
  description: "Server description",
  version: "1.0.0",
  options: [
    { kind: "npm", commandLine: "npx -y demo", fields: [], auth: "none", supported: true },
  ],
  ...over,
});

test("applyRuntimeEvent updates only the target connector and keeps untouched references stable", () => {
  const gh = makeConnector("github");
  const linear = makeConnector("linear");
  const overview: ConnectorsOverview = {
    gatewayPort: 43111,
    targets: [],
    connectors: [gh, linear],
  };

  // Unknown id returns exact same reference.
  assert.equal(
    applyRuntimeEvent(overview, {
      id: "unknown",
      state: "on",
      runtime: { running: true, memoryMb: 42 },
    }),
    overview,
  );

  const next = applyRuntimeEvent(overview, {
    id: "github",
    state: "error",
    error: "auth expired",
    runtime: { running: false, memoryMb: 0, errorCount: 3, health: "down", lastError: "401" },
  });
  assert.notEqual(next, overview);
  assert.equal(next.connectors[1], linear); // Untouched entry preserved by reference.
  assert.equal(next.connectors[0].state, "error");
  assert.equal(next.connectors[0].error, "auth expired");
  assert.equal(next.connectors[0].runtime.callCount, 5); // Merged with previous runtime fields.
  assert.equal(next.connectors[0].runtime.errorCount, 3);
  assert.equal(next.connectors[0].runtime.health, "down");
});

test("defaultInstallOption prefers the first supported option, falling back cleanly", () => {
  assert.equal(defaultInstallOption({ options: [] }), -1);
  assert.equal(
    defaultInstallOption({
      options: [
        { kind: "oci", commandLine: "docker run x", fields: [], auth: "none", supported: false },
        { kind: "npm", commandLine: "npx -y x", fields: [], auth: "none", supported: true },
      ],
    }),
    1,
  );
  assert.equal(
    defaultInstallOption({
      options: [
        { kind: "oci", commandLine: "docker run x", fields: [], auth: "none", supported: false },
      ],
    }),
    0,
  );
});

test("mergeRegistryPages appends new pages and deduplicates by server name", () => {
  const p1 = [makeServer("a/one", { version: "1.0.0" }), makeServer("a/two")];
  const p2 = [makeServer("a/two", { version: "2.0.0" }), makeServer("a/three")];
  const merged = mergeRegistryPages(p1, p2);
  assert.deepEqual(
    merged.map((s) => [s.name, s.version]),
    [
      ["a/one", "1.0.0"],
      ["a/two", "2.0.0"],
      ["a/three", "1.0.0"],
    ],
  );
});

test("extraRegistryCount excludes servers already in the curated catalog and tracks nextCursor", () => {
  const res = extraRegistryCount({
    servers: [
      makeServer("io.github/github", { curatedId: "github" }),
      makeServer("io.example/weather"),
      makeServer("io.example/sqlite"),
    ],
    nextCursor: "page-2",
  });
  assert.deepEqual(res, { count: 2, hasMore: true });
});

test("safeExternalUrl allows http/https and rejects javascript or malformed URLs", () => {
  assert.equal(safeExternalUrl("https://github.com/example/mcp"), "https://github.com/example/mcp");
  assert.equal(safeExternalUrl("http://example.com"), "http://example.com/");
  assert.equal(safeExternalUrl("javascript:alert(1)"), null);
  assert.equal(safeExternalUrl("file:///C:/Windows/win.ini"), null);
  assert.equal(safeExternalUrl("not a url"), null);
  assert.equal(safeExternalUrl(null), null);
});

test("registryOptionLabel and formatRegistryDate produce crisp labels", () => {
  assert.equal(registryOptionLabel("remote"), "Remote");
  assert.equal(registryOptionLabel("npm"), "npm");
  assert.equal(registryOptionLabel("pypi"), "PyPI");
  assert.equal(registryOptionLabel("oci"), "Docker");
  assert.ok(formatRegistryDate("2026-12-05T08:30:00Z", "en"));
  assert.equal(formatRegistryDate("invalid", "es"), null);
  assert.equal(formatRegistryDate(null, "en"), null);
});
