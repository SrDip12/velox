/**
 * Browser-dev mock for the round-5 connector IPC (tools, playground, logs, registry).
 * Lane R owns this file and may enrich the sample data; the shapes come from connectorsTypes.ts.
 */
import type { UnlistenFn } from "@tauri-apps/api/event";
import type { ConnectorsMockHooks } from "./connectorsApi.ts";
import type {
  ConnectorLogLine,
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
        perPage: { type: "number", description: "Results per page (max 100)", default: 20 },
      },
      required: ["query"],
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
        body: { type: "string" },
        labels: { type: "array", items: { type: "string" } },
      },
      required: ["owner", "repo", "title"],
    },
    annotations: { destructiveHint: false, readOnlyHint: false },
  },
  {
    name: "delete_branch",
    description: "Delete a branch. Cannot be undone.",
    inputSchema: {
      type: "object",
      properties: { owner: { type: "string" }, repo: { type: "string" }, branch: { type: "string" } },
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

export function createConnectorsMockR5({ load, setConnectors, customEntry }: ConnectorsMockHooks) {
  const added = new Map<string, string>();
  return {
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
        { at: new Date(now - 60_000).toISOString(), stream: "event", text: `Started ${id} (pid 4242)` },
        { at: new Date(now - 59_000).toISOString(), stream: "stderr", text: "Server running on stdio" },
        { at: new Date(now - 30_000).toISOString(), stream: "stderr", text: "tools/call search_issues 412ms" },
      ];
    },
    restartConnector: async (_id: string): Promise<ConnectorsOverview> => {
      await delay(500);
      return load();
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
