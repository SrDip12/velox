/**
 * Browser-dev mock for the round-5 connector IPC (tools, playground, logs, registry).
 * Lane R owns this file and may enrich the sample data; the shapes come from connectorsTypes.ts.
 */
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { ConnectorsMockHooks } from "./connectorsApi.ts";
import type {
  ConnectorInfo,
  ConnectorLogLine,
  ConnectorPack,
  ConnectorRuntimeEvent,
  ConnectorToolCallResult,
  ConnectorToolsResult,
  ConnectorsOverview,
  RegistrySearchResult,
  RegistryServer,
} from "./connectorsTypes.ts";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SAMPLE_TOOLS: ConnectorToolsResult["tools"] = [
  {
    name: "search_issues",
    title: "Search issues",
    description: "Search issues and pull requests with the platform's query syntax.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query, e.g. is:open label:bug" },
        state: {
          type: "string",
          enum: ["open", "closed", "all"],
          default: "open",
          description: "Filter by issue state.",
        },
        perPage: { type: "integer", description: "Results per page (1-100)", default: 20, minimum: 1, maximum: 100 },
        includeDrafts: { type: "boolean", description: "Include draft pull requests.", default: false },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  {
    name: "get_repository",
    title: "Get repository",
    description: "Read repository metadata, default branch and open counts.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string", description: "Repository owner or organization" },
        repo: { type: "string", description: "Repository name" },
      },
      required: ["owner", "repo"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "create_issue",
    title: "Create issue",
    description: "Open a new issue in a repository.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string" },
        repo: { type: "string" },
        title: { type: "string" },
        body: { type: "string", description: "Markdown body for the issue." },
        labels: { type: "array", items: { type: "string" }, description: "Labels to apply." },
      },
      required: ["owner", "repo", "title"],
    },
    annotations: { destructiveHint: false, readOnlyHint: false },
  },
  {
    name: "delete_branch",
    title: "Delete branch",
    description: "Delete a branch permanently. Cannot be undone.",
    inputSchema: {
      type: "object",
      properties: {
        owner: { type: "string" },
        repo: { type: "string" },
        branch: { type: "string", description: "Branch ref to remove" },
      },
      required: ["owner", "repo", "branch"],
    },
    annotations: { destructiveHint: true },
  },
];

const SAMPLE_REGISTRY: RegistryServer[] = [
  {
    name: "io.example/weather",
    title: "Weather",
    description: "Current conditions and forecasts for any city.",
    version: "1.4.0",
    repositoryUrl: "https://github.com/example/weather-mcp",
    updatedAt: "2026-11-30T10:00:00Z",
    options: [
      {
        kind: "npm",
        commandLine: "npx -y @example/weather-mcp@1.4.0",
        fields: [
          {
            key: "WEATHER_API_KEY",
            label: { en: "WEATHER_API_KEY", es: "WEATHER_API_KEY" },
            kind: "secret",
            required: true,
          },
        ],
        auth: "token",
        supported: true,
      },
    ],
  },
  {
    name: "com.example.crm/mcp",
    title: "Example CRM",
    description: "Contacts, deals and pipelines from a hosted CRM. Sign in with your browser.",
    version: "2.0.1",
    websiteUrl: "https://crm.example.com",
    updatedAt: "2026-12-05T08:30:00Z",
    options: [
      { kind: "remote", commandLine: "https://mcp.crm.example.com/mcp", fields: [], auth: "oauth", supported: true },
    ],
  },
  {
    name: "io.github.example/sqlite",
    title: "SQLite",
    description: "Query and inspect local SQLite databases.",
    version: "0.6.2",
    repositoryUrl: "https://github.com/example/sqlite-mcp",
    options: [
      {
        kind: "pypi",
        commandLine: "uvx sqlite-mcp==0.6.2 --db-path {dbPath}",
        fields: [{ key: "dbPath", label: { en: "Database file", es: "Archivo de base de datos" }, kind: "text", required: true }],
        auth: "none",
        supported: true,
      },
      {
        kind: "oci",
        commandLine: "docker run -i --rm example/sqlite-mcp:0.6.2",
        fields: [],
        auth: "none",
        supported: false,
        unsupportedReason: "Docker is not installed",
      },
    ],
  },
];

const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const ALL_TARGETS = ["claude", "claude:trabajo", "antigravity", "codex"];

/** Live-looking state for a few catalog entries, so every card/badge variant shows up in dev. */
function sampleState(now: number): Record<string, Partial<ConnectorInfo>> {
  return {
    github: {
      runtime: {
        running: true,
        memoryMb: 61.4,
        startedAt: iso(now - 134 * MINUTE),
        lastUsedAt: iso(now - 3 * MINUTE),
        callCount: 128,
        errorCount: 2,
        lastLatencyMs: 412,
        health: "ok",
      },
    },
    linear: {
      state: "on",
      installedIn: ALL_TARGETS,
      runtime: { running: false, memoryMb: 0, lastUsedAt: iso(now - 26 * 60 * MINUTE), callCount: 0, errorCount: 0, health: "unknown" },
    },
    notion: {
      state: "on",
      installedIn: ["claude", "antigravity"],
      runtime: {
        running: true,
        memoryMb: 48.2,
        startedAt: iso(now - 52 * MINUTE),
        lastUsedAt: iso(now - MINUTE),
        callCount: 41,
        errorCount: 7,
        lastLatencyMs: 2310,
        lastError: "tools/call notion-search: 429 Too Many Requests",
        health: "degraded",
      },
    },
    playwright: {
      state: "on",
      installedIn: ["claude", "claude:trabajo"],
      runtime: { running: true, memoryMb: 148.6, startedAt: iso(now - 12 * MINUTE), callCount: 19, errorCount: 0, lastLatencyMs: 890, health: "ok" },
    },
    context7: {
      state: "on",
      installedIn: ALL_TARGETS,
      runtime: { running: false, memoryMb: 0, lastUsedAt: iso(now - 4 * 60 * MINUTE), callCount: 12, errorCount: 0, health: "ok" },
    },
    fetch: {
      state: "on",
      installedIn: ["claude"],
      runtime: { running: false, memoryMb: 0, callCount: 0, errorCount: 0, health: "unknown" },
    },
    postgres: {
      runtime: {
        running: false,
        memoryMb: 0,
        errorCount: 1,
        lastError: "Secret 'databaseUri' is missing from the Credential Manager",
        health: "down",
      },
    },
  };
}

async function catalogPacks(): Promise<ConnectorPack[]> {
  // Dev-only, like the catalog itself in connectorsApi.ts.
  const raw = (await import("../../src-tauri/src/connectors/catalog.json?raw")).default;
  return (JSON.parse(raw) as { packs?: ConnectorPack[] }).packs ?? [];
}

/**
 * `?connectorsMock=` in the dev URL picks a scenario for QA screenshots: `fresh` (nothing
 * connected), `slow` (5 s load, to see the skeletons), `error` (the list fails).
 */
function mockScenario(): string {
  try {
    return new URLSearchParams(globalThis.location?.search ?? "").get("connectorsMock") ?? "";
  } catch {
    return "";
  }
}

/**
 * Return shape of `createConnectorsMockR5`. `listConnectors` is typed as an optional override so
 * spreading it after lane K's base `listConnectors` in `connectorsApi.ts` compiles cleanly without
 * modifying `connectorsApi.ts` (which belongs to lane Q).
 */
export interface ConnectorsMockR5 {
  listConnectors?: () => Promise<ConnectorsOverview>;
  listConnectorTools: (id: string) => Promise<ConnectorToolsResult>;
  callConnectorTool: (
    id: string,
    tool: string,
    args: Record<string, unknown>,
  ) => Promise<ConnectorToolCallResult>;
  connectorLogs: (id: string) => Promise<ConnectorLogLine[]>;
  restartConnector: (id: string) => Promise<ConnectorsOverview>;
  searchConnectorRegistry: (query: string, cursor: string | null) => Promise<RegistrySearchResult>;
  addRegistryConnector: (name: string, version: string, option: number) => Promise<string>;
  onConnectorRuntime: (cb: (ev: ConnectorRuntimeEvent) => void) => Promise<UnlistenFn>;
}

export function createConnectorsMockR5({ load, setConnectors, customEntry }: ConnectorsMockHooks): ConnectorsMockR5 {
  const added = new Map<string, string>();
  let seeded = false;
  return {
    // Overrides lane K's mock list: same data plus packs and live runtime metrics.
    listConnectors: async (): Promise<ConnectorsOverview> => {
      const scenario = mockScenario();
      await delay(scenario === "slow" ? 5000 : seeded ? 180 : 600);
      if (scenario === "error") throw new Error("connectors.json is not valid JSON (line 1, column 1)");
      if (seeded) return load();
      seeded = true;
      const now = Date.now();
      const sample = scenario === "fresh" ? {} : sampleState(now);
      const next = await setConnectors((list) =>
        list.map((c) => {
          if (scenario === "fresh") return { ...c, state: "off", error: undefined, installedIn: [], runtime: { running: false, memoryMb: 0 } };
          const p = sample[c.id];
          return p ? { ...c, ...p, runtime: { ...c.runtime, ...p.runtime } } : c;
        }),
      );
      // setConnectors keeps the other overview fields, so packs stay for later calls.
      next.packs = await catalogPacks();
      return next;
    },
    listConnectorTools: async (_id: string): Promise<ConnectorToolsResult> => {
      await delay(350);
      return { tools: SAMPLE_TOOLS, fetchedAt: new Date().toISOString() };
    },
    callConnectorTool: async (
      _id: string,
      tool: string,
      args: Record<string, unknown>,
    ): Promise<ConnectorToolCallResult> => {
      await delay(700);
      const raw = [{ type: "text", text: JSON.stringify({ tool, args, items: [{ id: 1, title: "Example result" }] }) }];
      return {
        isError: false,
        text: JSON.stringify({ tool, args, items: [{ id: 1, title: "Example result" }] }, null, 2),
        raw,
        durationMs: 642,
        truncated: false,
      };
    },
    connectorLogs: async (id: string): Promise<ConnectorLogLine[]> => {
      await delay(150);
      const now = Date.now();
      return [
        { at: new Date(now - 180_000).toISOString(), stream: "event", text: `Started ${id} gateway worker (pid 4242)` },
        { at: new Date(now - 178_000).toISOString(), stream: "stderr", text: "MCP server ready on stdio (protocol 2025-03-26)" },
        { at: new Date(now - 140_000).toISOString(), stream: "stderr", text: "tools/list -> 4 tools cached (84ms)" },
        { at: new Date(now - 95_000).toISOString(), stream: "stderr", text: "tools/call search_issues -> ok (412ms, 14 items)" },
        { at: new Date(now - 42_000).toISOString(), stream: "event", text: "Health check passed (61.4 MB RSS)" },
        { at: new Date(now - 18_000).toISOString(), stream: "stderr", text: "tools/call get_repository -> ok (196ms)" },
      ];
    },
    restartConnector: async (id: string): Promise<ConnectorsOverview> => {
      await delay(500);
      const now = new Date().toISOString();
      return setConnectors((list) =>
        list.map((c) =>
          c.id === id
            ? {
                ...c,
                state: "on",
                error: undefined,
                runtime: { ...c.runtime, running: true, startedAt: now, health: "ok", lastError: null },
              }
            : c,
        ),
      );
    },
    searchConnectorRegistry: async (query: string, _cursor: string | null): Promise<RegistrySearchResult> => {
      await delay(450);
      const q = query.trim().toLowerCase();
      const servers = SAMPLE_REGISTRY.filter(
        (s) => !q || [s.name, s.title ?? "", s.description].join(" ").toLowerCase().includes(q),
      ).map((s) => ({ ...s, addedId: added.get(s.name) ?? null }));
      return { servers, nextCursor: null, source: "live" };
    },
    addRegistryConnector: async (name: string, _version: string, option: number): Promise<string> => {
      await delay(300);
      const server = SAMPLE_REGISTRY.find((s) => s.name === name);
      if (!server) throw new Error(`Unknown registry server ${name}`);
      const opt = server.options[option];
      const id = (server.title ?? name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const [command, ...args] = opt.kind === "remote" ? ["npx", "-y", "mcp-remote", opt.commandLine] : opt.commandLine.split(" ");
      await setConnectors((list) => [
        ...list.filter((c) => c.id !== id),
        { ...customEntry(id, server.title ?? name, server.description, command, args, opt.fields), origin: "registry", registryName: name, custom: true },
      ]);
      added.set(name, id);
      return id;
    },
    onConnectorRuntime: async (_cb: (ev: ConnectorRuntimeEvent) => void): Promise<UnlistenFn> => () => {},
  };
}
