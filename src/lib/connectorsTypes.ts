/** IPC shapes for connectors (lane K), mirroring `src-tauri/src/connectors/*`. */

export interface Localized {
  en: string;
  es: string;
}

export type ConnectorAuth = "none" | "token" | "oauth";
export type FieldKind = "text" | "secret" | "folder";
export type ConnectorState = "off" | "on" | "error";
export type TargetKind = "claude" | "antigravity" | "codex" | "openCode";

export interface ConnectorField {
  key: string;
  label: Localized;
  kind: FieldKind;
  required: boolean;
  placeholder?: string;
  helpUrl?: string;
}

export interface ConnectorRuntime {
  running: boolean;
  memoryMb: number;
  lastUsedAt?: string | null;
  // == Round 5 (lane Q fills these; all optional so older backends still parse) ==
  /** ISO time the backend process started (null when stopped). */
  startedAt?: string | null;
  /** Tool calls through the gateway since Velox started. */
  callCount?: number;
  /** Failed tool calls since Velox started. */
  errorCount?: number;
  /** Last error message (secrets redacted). */
  lastError?: string | null;
  /** Latency of the last tool call, in ms. */
  lastLatencyMs?: number | null;
  /** ok: answered recently; degraded: some recent calls failed; down: cannot start. */
  health?: ConnectorHealth;
}

export type ConnectorHealth = "unknown" | "ok" | "degraded" | "down";

export interface ConnectorInfo {
  id: string;
  name: string;
  /** code | projects | docs | data | web | design | custom */
  category: string;
  description: Localized;
  icon: { letter: string; color: string };
  docsUrl?: string;
  auth: ConnectorAuth;
  command: string;
  args: string[];
  env: Record<string, string>;
  fields: ConnectorField[];
  custom: boolean;
  state: ConnectorState;
  error?: string;
  /** Target ids where the entry is in place right now. */
  installedIn: string[];
  fieldValues: Record<string, string>;
  /** Secret field keys with a value in the Credential Manager. */
  storedSecrets: string[];
  /** What runs (secrets never shown), displayed before "Connect". */
  commandLine: string;
  url: string;
  runtime: ConnectorRuntime;
  // == Round 5 catalog metadata (lane Q; optional) ==
  /** Shown in the hub's "Featured" row. */
  featured?: boolean;
  /** Free-form search tags, lowercase (e.g. "issues", "sql", "email"). */
  tags?: string[];
  /** Who publishes the server (e.g. "GitHub", "Microsoft", "Community"). */
  vendor?: string;
  /** True when the server is published by the service's own company. */
  official?: boolean;
  /** Where the entry came from. Absent = "catalog" (or "custom" when `custom`). */
  origin?: ConnectorOrigin;
  /** For origin "registry": the MCP Registry server name (e.g. "io.github.owner/server"). */
  registryName?: string | null;
  /** stdio = local process; remote = a remote MCP server reached through mcp-remote. */
  transport?: "stdio" | "remote";
}

export type ConnectorOrigin = "catalog" | "custom" | "imported" | "registry";

/** A curated bundle ("Web dev stack", "Data"...) the hub can connect in one go. */
export interface ConnectorPack {
  id: string;
  name: Localized;
  description: Localized;
  connectorIds: string[];
}

export interface ConnectorTarget {
  /** `claude`, `claude:<profile>`, `antigravity`, `codex`, `opencode`. */
  id: string;
  kind: TargetKind;
  profile?: string;
  paths: string[];
}

export interface ConnectorsOverview {
  connectors: ConnectorInfo[];
  targets: ConnectorTarget[];
  gatewayPort: number;
  /** Round 5: curated bundles from catalog.json (empty on older backends). */
  packs?: ConnectorPack[];
}

export interface TargetResult {
  target: string;
  ok: boolean;
  error?: string;
}

export interface EnableConnectorResult {
  outcome: { backend: string; url: string; targets: TargetResult[] };
  overview: ConnectorsOverview;
}

export interface DisableConnectorResult {
  outcome: { skipped: string[] };
  overview: ConnectorsOverview;
}

export interface CustomEnvVar {
  name: string;
  secret: boolean;
}

/** The "custom connector" form: a local command, or a remote URL. */
export interface CustomConnectorDef {
  name: string;
  description: string;
  url: string | null;
  command: string | null;
  args: string[];
  env: CustomEnvVar[];
}

/** An MCP server in a Claude Code config that can become a connector (no env values). */
export interface ImportCandidate {
  name: string;
  configPath: string;
  profile: string | null;
  summary: string;
  envNames: string[];
  alreadyImported: boolean;
}

export interface ConnectorTestResult {
  toolCount: number;
  tools: string[];
}

// ===================== Round 5 contract (lanes Q + R) =====================
// Q implements these in Rust with the exact command names in connectorsApi.ts; R builds the hub
// against them (and against the browser mock). Change them only through the leader.

/** One tool a connector exposes (MCP `tools/list`). */
export interface ConnectorTool {
  name: string;
  title?: string | null;
  description?: string | null;
  /** JSON Schema of the arguments, as the server sent it. */
  inputSchema?: unknown;
  /** MCP tool annotations, when the server sends them. */
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  } | null;
}

export interface ConnectorToolsResult {
  tools: ConnectorTool[];
  /** ISO time of the `tools/list` answer (the backend may cache it). */
  fetchedAt: string;
}

/** Result of running one tool from the hub's playground. */
export interface ConnectorToolCallResult {
  /** MCP `isError`, or a transport failure. */
  isError: boolean;
  /** Text blocks joined; JSON text pretty-printed; images/resources summarized in one line. */
  text: string;
  /** The raw MCP `content` array (truncated), for a JSON view. */
  raw: unknown;
  durationMs: number;
  /** True when `text`/`raw` were cut (limit ~200 KB). */
  truncated: boolean;
}

export interface ConnectorLogLine {
  /** ISO time. */
  at: string;
  /** stderr of the server process, or a Velox lifecycle event (started, exited, restarted...). */
  stream: "stderr" | "event";
  /** Secrets are redacted by the backend before this leaves Rust. */
  text: string;
}

/** Live status push (Tauri event `connector-runtime`), throttled to ≤ 1/s per connector. */
export interface ConnectorRuntimeEvent {
  id: string;
  state: ConnectorState;
  error?: string | null;
  runtime: ConnectorRuntime;
}

/** How Velox can run a server listed in the official MCP Registry. */
export interface RegistryInstallOption {
  /** npm → npx, pypi → uvx, oci → docker, remote → mcp-remote to a streamable-http/sse URL. */
  kind: "npm" | "pypi" | "oci" | "remote";
  /** What would run, e.g. `npx -y @scope/pkg@1.2.3` or the remote URL. */
  commandLine: string;
  /** Env vars, headers and required arguments the user must fill in. */
  fields: ConnectorField[];
  auth: ConnectorAuth;
  /** False when this PC can't run it (no docker, unknown runtime...). */
  supported: boolean;
  unsupportedReason?: string | null;
}

/** A server from https://registry.modelcontextprotocol.io (latest version only). */
export interface RegistryServer {
  /** Registry name, e.g. "io.github.owner/server". */
  name: string;
  title?: string | null;
  description: string;
  version: string;
  repositoryUrl?: string | null;
  websiteUrl?: string | null;
  updatedAt?: string | null;
  /** Install options, best first (remote, then npm, pypi, oci). */
  options: RegistryInstallOption[];
  /** Curated catalog id that already covers this server, if any. */
  curatedId?: string | null;
  /** Connector id already added from this registry entry, if any. */
  addedId?: string | null;
}

export interface RegistrySearchResult {
  servers: RegistryServer[];
  /** Pass back to get the next page; null at the end. */
  nextCursor: string | null;
  /** live = fetched now; cache = offline, from the last successful fetch. */
  source: "live" | "cache";
}
