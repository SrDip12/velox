/** Agent Skills IPC (lane V1) plus interactive browser-dev mock built from the real catalog.json. */
import { invoke } from "@tauri-apps/api/core";
import {
  parseGithubSkillUrl,
  type InstallSkillResult,
  type SetSkillTargetsResult,
  type SkillContent,
  type SkillInfo,
  type SkillTarget,
  type SkillTargetResult,
  type SkillsOverview,
} from "./skillsTypes.ts";

export interface SkillsApi {
  listSkills: () => Promise<SkillsOverview>;
  installCatalogSkill: (id: string, targets: string[]) => Promise<InstallSkillResult>;
  installSkillFromGithub: (url: string, targets: string[]) => Promise<InstallSkillResult>;
  installSkillFromFolder: (path: string, targets: string[]) => Promise<InstallSkillResult>;
  setSkillTargets: (id: string, targets: string[]) => Promise<SetSkillTargetsResult>;
  removeSkill: (id: string) => Promise<SkillsOverview>;
  readSkillContent: (id: string) => Promise<SkillContent>;
}

export const skillsTauriApi: SkillsApi = {
  listSkills: () => invoke<SkillsOverview>("list_skills"),
  installCatalogSkill: (id: string, targets: string[]) =>
    invoke<InstallSkillResult>("install_catalog_skill", { id, targets }),
  installSkillFromGithub: (url: string, targets: string[]) =>
    invoke<InstallSkillResult>("install_skill_from_github", { url, targets }),
  installSkillFromFolder: (path: string, targets: string[]) =>
    invoke<InstallSkillResult>("install_skill_from_folder", { path, targets }),
  setSkillTargets: (id: string, targets: string[]) =>
    invoke<SetSkillTargetsResult>("set_skill_targets", { id, targets }),
  removeSkill: (id: string) => invoke<SkillsOverview>("remove_skill", { id }),
  readSkillContent: (id: string) => invoke<SkillContent>("read_skill_content", { id }),
};

export interface CatalogSkillJsonEntry {
  id: string;
  name: string;
  category: string;
  description: { en: string; es: string };
  icon: { letter: string; color: string };
  author: string;
  official: boolean;
  featured: boolean;
  tags: string[];
  sourceUrl: string;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MOCK_TARGETS_BASE: Omit<SkillTarget, "installedCount">[] = [
  { id: "claude", kind: "claude", skillsDir: "C:\\Users\\dev\\.claude\\skills" },
  {
    id: "claude:trabajo",
    kind: "claude",
    profile: "trabajo",
    skillsDir: "C:\\Users\\dev\\.claude-trabajo\\skills",
  },
  {
    id: "antigravity",
    kind: "antigravity",
    skillsDir: "C:\\Users\\dev\\.agents\\skills",
  },
  { id: "codex", kind: "codex", skillsDir: "C:\\Users\\dev\\.codex\\skills" },
  { id: "opencode", kind: "openCode", skillsDir: "C:\\Users\\dev\\.config\\opencode\\skills" },
];

function slugify(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56);
  return s || "skill";
}

function initials(name: string): string {
  const letters = name
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0])
    .slice(0, 2)
    .join("");
  return (letters || "SK").toUpperCase();
}

function withCounts(skills: SkillInfo[]): SkillsOverview {
  const targets: SkillTarget[] = MOCK_TARGETS_BASE.map((t) => ({
    ...t,
    installedCount: skills.filter((s) => s.installedIn.includes(t.id)).length,
  }));
  return {
    skills: skills.map((s) => ({ ...s, installedIn: [...s.installedIn] })),
    targets,
  };
}

/** Interactive in-memory mock for `pnpm dev` (and unit tests when `entries` is supplied). */
export function createSkillsMock(options?: {
  entries?: CatalogSkillJsonEntry[];
  delayMs?: number;
}): SkillsApi {
  const latency = options?.delayMs ?? 180;
  let skills: SkillInfo[] | null = null;
  const contentById = new Map<string, SkillContent>();

  const load = async (): Promise<SkillInfo[]> => {
    if (skills) return skills;
    let catalogEntries = options?.entries;
    if (!catalogEntries) {
      const raw = (await import("../../src-tauri/src/skills/catalog.json?raw")).default;
      catalogEntries = (JSON.parse(raw) as { skills: CatalogSkillJsonEntry[] }).skills;
    }
    const now = new Date().toISOString();
    skills = catalogEntries.map((e) => {
      const preinstalled =
        e.id === "frontend-design"
          ? ["claude", "antigravity", "codex"]
          : e.id === "systematic-debugging"
            ? ["claude", "claude:trabajo"]
            : [];
      const installed = preinstalled.length > 0;
      return {
        id: e.id,
        name: e.name,
        category: e.category,
        description: e.description,
        icon: e.icon,
        author: e.author,
        official: e.official,
        featured: e.featured,
        tags: e.tags,
        origin: "catalog",
        sourceUrl: e.sourceUrl,
        managed: installed,
        installed,
        removable: installed,
        installedIn: preinstalled,
        installedAt: installed ? now : undefined,
        fileCount: installed ? 3 : 0,
        sizeBytes: installed ? 4820 : 0,
      };
    });

    // External manual skill discovered on disk (cannot be deleted by Velox).
    skills.push({
      id: "team-conventions",
      name: "Team Conventions",
      category: "custom",
      description: {
        en: "Internal coding conventions and release checklist created manually in ~/.claude/skills.",
        es: "Convenciones internas de código y checklist de release creadas a mano en ~/.claude/skills.",
      },
      icon: { letter: "TC", color: "#64748b" },
      official: false,
      featured: false,
      tags: ["internal"],
      origin: "discovered",
      sourcePath: "C:\\Users\\dev\\.claude\\skills\\team-conventions",
      managed: false,
      installed: true,
      removable: false,
      installedIn: ["claude"],
      fileCount: 1,
      sizeBytes: 1240,
    });
    return skills;
  };

  const validTargetIds = new Set(MOCK_TARGETS_BASE.map((t) => t.id));
  const evaluateTargets = (requested: string[]): { results: SkillTargetResult[]; active: string[] } => {
    const active: string[] = [];
    const results: SkillTargetResult[] = requested.map((t) => {
      if (!validTargetIds.has(t)) {
        return { target: t, ok: false, error: `Agent target '${t}' was not found on this computer` };
      }
      active.push(t);
      return { target: t, ok: true };
    });
    return { results, active };
  };

  return {
    listSkills: async () => {
      if (latency > 0) await delay(latency);
      return withCounts(await load());
    },

    installCatalogSkill: async (id: string, targets: string[]) => {
      if (latency > 0) await delay(latency);
      const list = await load();
      const idx = list.findIndex((s) => s.id === id);
      if (idx < 0) throw new Error(`Unknown catalog skill: '${id}'`);
      const { results, active } = evaluateTargets(targets);
      list[idx] = {
        ...list[idx],
        origin: "catalog",
        managed: true,
        installed: true,
        removable: true,
        installedIn: active,
        installedAt: new Date().toISOString(),
        fileCount: 2,
        sizeBytes: 4200,
      };
      return { skillId: id, targets: results, overview: withCounts(list) };
    },

    installSkillFromGithub: async (url: string, targets: string[]) => {
      if (latency > 0) await delay(latency);
      const parsed = parseGithubSkillUrl(url);
      if (!parsed) throw new Error("URL must start with https://github.com/<owner>/<repo>");
      const list = await load();
      const id = slugify(parsed.suggestedName);
      const { results, active } = evaluateTargets(targets);
      const entry: SkillInfo = {
        id,
        name: parsed.suggestedName,
        category: "custom",
        description: {
          en: `Imported from ${parsed.owner}/${parsed.repo}`,
          es: `Importada desde ${parsed.owner}/${parsed.repo}`,
        },
        icon: { letter: initials(parsed.suggestedName), color: "#6366f1" },
        author: parsed.owner,
        official: false,
        featured: false,
        tags: [],
        origin: "github",
        sourceUrl: parsed.canonicalUrl,
        managed: true,
        installed: true,
        removable: true,
        installedIn: active,
        installedAt: new Date().toISOString(),
        fileCount: 2,
        sizeBytes: 3100,
      };
      const existing = list.findIndex((s) => s.id === id);
      if (existing >= 0) list[existing] = entry;
      else list.push(entry);
      return { skillId: id, targets: results, overview: withCounts(list) };
    },

    installSkillFromFolder: async (path: string, targets: string[]) => {
      if (latency > 0) await delay(latency);
      const clean = path.trim();
      if (!clean) throw new Error("Give a valid local skill folder path");
      const list = await load();
      const folder = clean.split(/[\\/]/).filter(Boolean).pop() ?? "local-skill";
      const id = slugify(folder);
      const { results, active } = evaluateTargets(targets);
      const entry: SkillInfo = {
        id,
        name: folder,
        category: "custom",
        description: {
          en: `Imported from local folder ${clean}`,
          es: `Importada desde carpeta local ${clean}`,
        },
        icon: { letter: initials(folder), color: "#14b8a6" },
        official: false,
        featured: false,
        tags: [],
        origin: "local",
        sourcePath: clean,
        managed: true,
        installed: true,
        removable: true,
        installedIn: active,
        installedAt: new Date().toISOString(),
        fileCount: 1,
        sizeBytes: 1850,
      };
      const existing = list.findIndex((s) => s.id === id);
      if (existing >= 0) list[existing] = entry;
      else list.push(entry);
      return { skillId: id, targets: results, overview: withCounts(list) };
    },

    setSkillTargets: async (id: string, targets: string[]) => {
      if (latency > 0) await delay(latency);
      const list = await load();
      const idx = list.findIndex((s) => s.id === id);
      if (idx < 0 || !list[idx].managed) {
        throw new Error(`Skill '${id}' is not managed by Velox (install it first)`);
      }
      const { results, active } = evaluateTargets(targets);
      list[idx] = { ...list[idx], installedIn: active };
      return { skillId: id, targets: results, overview: withCounts(list) };
    },

    removeSkill: async (id: string) => {
      if (latency > 0) await delay(latency);
      const list = await load();
      const idx = list.findIndex((s) => s.id === id);
      if (idx < 0 || !list[idx].removable) {
        throw new Error(`Skill '${id}' is not managed by Velox and cannot be deleted here`);
      }
      if (list[idx].origin === "catalog") {
        list[idx] = {
          ...list[idx],
          managed: false,
          installed: false,
          removable: false,
          installedIn: [],
          installedAt: undefined,
          fileCount: 0,
          sizeBytes: 0,
        };
      } else {
        list.splice(idx, 1);
      }
      return withCounts(list);
    },

    readSkillContent: async (id: string) => {
      if (latency > 0) await delay(latency);
      const cached = contentById.get(id);
      if (cached) return cached;
      const list = await load();
      const skill = list.find((s) => s.id === id);
      if (!skill) throw new Error(`Skill '${id}' was not found`);
      const body = `# ${skill.name}\n\n${skill.description.en}\n\n## Instructions\n\n- Apply this skill consistently across Claude Code, Antigravity, Codex and OpenCode.\n- Verify every change before finishing.\n`;
      const raw = `---\nname: ${skill.id}\ndescription: ${skill.description.en}\n---\n\n${body}`;
      const content: SkillContent = {
        id: skill.id,
        name: skill.name,
        description: skill.description.en,
        raw,
        body,
        frontmatter: { name: skill.id, description: skill.description.en },
        files: ["SKILL.md"],
      };
      contentById.set(id, content);
      return content;
    },
  };
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let cachedDevMock: SkillsApi | null = null;

/** Ready-to-use Skills IPC client (Tauri in desktop app, interactive mock in `pnpm dev`). */
export function getSkillsApi(): SkillsApi {
  if (isTauriRuntime()) return skillsTauriApi;
  if (!cachedDevMock) cachedDevMock = createSkillsMock();
  return cachedDevMock;
}
