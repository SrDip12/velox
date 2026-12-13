/* Dev-only stress data for the browser mock (`?stress=1`). Lane T uses it to audit the UI
 * with many sessions, long names and every badge at once. Tree-shaken from production. */
import type {
  AgentKind,
  SessionRecord,
  SessionStatus,
  SpawnRequestTicket,
  WorkspaceConfig,
} from "../types/ipc.ts";

export function isStressMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).has("stress");
  } catch {
    return false;
  }
}

const P = "C:\\Users\\dev\\Projects\\";

export const STRESS_WORKSPACES: WorkspaceConfig[] = [
  { id: "ws-velox", name: "velox", path: P + "velox" },
  { id: "ws-api", name: "api-gateway", path: P + "api-gateway" },
  {
    id: "ws-tesis",
    name: "tesis-flujovivo-investigacion-doctoral",
    path: P + "tesis-flujovivo-investigacion-doctoral",
  },
  {
    id: "ws-muni",
    name: "cliente-municipalidad-de-providencia-portal",
    path: P + "cliente-municipalidad-de-providencia-portal",
  },
];

const PRESET: Record<AgentKind, string> = {
  claude: "claude-default",
  agy: "agy-default",
  codex: "codex-default",
  opencode: "opencode-default",
  shell: "shell-pwsh",
};

type Extra = [
  title: string,
  kind: AgentKind,
  ws: string,
  status: SessionStatus,
  profile: string | null,
  opts?: { worktree?: string; keepAwake?: boolean; shared?: boolean },
];

const EXTRA: Extra[] = [
  ["tesis-flujovivo #12", "claude", "tesis-flujovivo-investigacion-doctoral", "running", "personal", { worktree: "feat/capitulo-3-marco-teorico-extendido", keepAwake: true }],
  ["tesis-flujovivo #13 revisión bibliográfica", "agy", "tesis-flujovivo-investigacion-doctoral", "idle", "trabajo", { keepAwake: true }],
  ["tesis-flujovivo #14", "codex", "tesis-flujovivo-investigacion-doctoral", "blocked", null, { worktree: "fix/citas-apa" }],
  ["tesis-flujovivo #15 gráficos", "opencode", "tesis-flujovivo-investigacion-doctoral", "sleeping", null],
  ["portal-tramites-municipales-frontend", "claude", "cliente-municipalidad-de-providencia-portal", "running", "trabajo", { worktree: "feat/formulario-patentes-comerciales", shared: true }],
  ["portal-backend-pagos", "agy", "cliente-municipalidad-de-providencia-portal", "running", "trabajo", { keepAwake: true, shared: true }],
  ["portal-qa-e2e", "codex", "cliente-municipalidad-de-providencia-portal", "starting", null],
  ["migracion-base-de-datos-legacy-oracle", "claude", "cliente-municipalidad-de-providencia-portal", "sleeping", "trabajo"],
  ["api-gateway rate limiter", "codex", "api-gateway", "running", null, { worktree: "perf/token-bucket" }],
  ["api-gateway docs", "opencode", "api-gateway", "exited", null],
  ["velox-ui #2", "claude", "velox", "idle", "personal", { worktree: "feat/estetica", keepAwake: true }],
  ["velox-mobile-iroh", "agy", "velox", "sleeping", "trabajo"],
  ["pwsh", "shell", "velox", "running", null],
  ["notas-sueltas", "claude", "Downloads", "running", "personal"],
  ["scratch experimento muy largo sin workspace asignado", "codex", "Desktop\\scratch", "sleeping", null],
];

/** Mutates the base demo sessions (long names, badges) and appends ~15 more. */
export function stressSessions(base: SessionRecord[], now: string): SessionRecord[] {
  const renamed = base.map((s) => {
    switch (s.id) {
      case "demo-claude":
        return { ...s, title: "velox-ui líder de integración ronda 5", keepAwake: true, worktree: wt("velox", "feat/ronda5-integracion") };
      case "demo-agy":
        return { ...s, title: "api-gateway-autenticacion-oauth2", cwd: P + "api-gateway", keepAwake: true, worktree: wt("api-gateway", "feat/oauth2-pkce-refresh-tokens") };
      case "demo-codex":
        return { ...s, title: "rust-pty-core-backpressure", cwd: P + "tesis-flujovivo-investigacion-doctoral" };
      case "demo-opencode":
        return { ...s, title: "design-system tokens v2", cwd: P + "cliente-municipalidad-de-providencia-portal", worktree: wt("cliente-municipalidad-de-providencia-portal", "chore/tokens") };
      default:
        return s;
    }
  });
  const extra = EXTRA.map(([title, kind, ws, status, profile, opts], i): SessionRecord => {
    const cwd = ws.includes("\\") ? `C:\\Users\\dev\\${ws}` : ws === "Downloads" ? "C:\\Users\\dev\\Downloads" : P + ws;
    const awake = status !== "sleeping" && status !== "exited";
    return {
      id: `stress-${i}`,
      title,
      agentKind: kind,
      activeAgent: kind,
      presetId: PRESET[kind],
      profile,
      cwd,
      status,
      agentSessionId: kind === "shell" ? null : `sess_stress_${i}`,
      pid: awake ? 30000 + i : null,
      memoryMb: awake ? 60 + ((i * 37) % 180) : 0,
      createdAt: now,
      lastActiveAt: now,
      exitCode: status === "exited" ? 1 : null,
      shared: !!opts?.shared,
      keepAwake: opts?.keepAwake,
      worktree: opts?.worktree ? wt(ws, opts.worktree) : null,
    };
  });
  return [...renamed, ...extra];
}

function wt(ws: string, branch: string) {
  const repoRoot = P + ws;
  return {
    repoRoot,
    path: `C:\\Users\\dev\\velox-worktrees\\${branch.replace(/[\\/]/g, "-")}`,
    branch,
    baseBranch: "main",
  };
}

export function stressSpawnRequests(now: string): SpawnRequestTicket[] {
  const mk = (i: number, title: string, task: string): SpawnRequestTicket => ({
    requestId: `stress-spawn-${i}`,
    state: "pending",
    fromSessionId: "demo-claude",
    fromSessionTitle: "velox-ui líder de integración ronda 5",
    requesterLeaderTitle: i === 2 ? "tesis-flujovivo #12" : undefined,
    presetId: "claude-default",
    presetLabel: "Claude Code",
    repoRoot: P + "velox",
    branch: `feat/worker-${i}-con-un-nombre-de-rama-bastante-largo`,
    baseBranch: "main",
    title,
    task,
    createdAt: now,
    updatedAt: now,
  });
  return [
    mk(1, "Auditoría de contraste en temas claros", "Revisa todos los temas claros y reporta los textos con contraste menor a AA."),
    mk(2, "Worker con título exageradamente largo para probar cortes de texto en el inbox", "Tarea larga ".repeat(30)),
  ];
}
