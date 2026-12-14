/** IPC shapes for Agent Skills (`SKILL.md`, lane V1), mirroring `src-tauri/src/skills/*`. */
import type { Localized, TargetKind } from "./connectorsTypes.ts";

export type SkillOrigin = "catalog" | "github" | "local" | "discovered";

export type SkillCategory =
  | "coding"
  | "frontend"
  | "testing"
  | "docs"
  | "devops"
  | "design"
  | "productivity"
  | "custom";

export const SKILL_CATEGORIES: readonly SkillCategory[] = [
  "coding",
  "frontend",
  "testing",
  "docs",
  "devops",
  "design",
  "productivity",
  "custom",
];

/** An installed agent and its skills directory detected on this machine. */
export interface SkillTarget {
  /** `claude`, `claude:<profile>`, `antigravity`, `codex`, `opencode`. */
  id: string;
  kind: TargetKind;
  profile?: string;
  skillsDir: string;
  extraReadDirs?: string[];
  installedCount: number;
}

export interface SkillTargetResult {
  target: string;
  ok: boolean;
  error?: string;
}

export interface SkillInfo {
  id: string;
  name: string;
  category: SkillCategory | string;
  description: Localized;
  icon: { letter: string; color: string };
  author?: string;
  official: boolean;
  featured: boolean;
  tags: string[];
  origin: SkillOrigin;
  sourceUrl?: string;
  sourcePath?: string;
  /** True when stored in Velox's canonical store (can be toggled per agent & removed). */
  managed: boolean;
  /** True when installed in Velox or discovered on disk in at least one agent. */
  installed: boolean;
  /** True when Velox can uninstall it (false for external user-created skills). */
  removable: boolean;
  /** Target ids where this skill is active right now. */
  installedIn: string[];
  installedAt?: string;
  fileCount: number;
  sizeBytes: number;
}

export interface SkillsOverview {
  skills: SkillInfo[];
  targets: SkillTarget[];
}

export interface InstallSkillResult {
  skillId: string;
  targets: SkillTargetResult[];
  overview: SkillsOverview;
}

export interface SetSkillTargetsResult {
  skillId: string;
  targets: SkillTargetResult[];
  overview: SkillsOverview;
}

/** Parsed `SKILL.md` content for the hub previewer. */
export interface SkillContent {
  id: string;
  name: string;
  description: string;
  raw: string;
  body: string;
  frontmatter: Record<string, string>;
  files: string[];
}

export interface ParsedGithubSkillUrl {
  owner: string;
  repo: string;
  ref: string | null;
  subpath: string;
  suggestedName: string;
  canonicalUrl: string;
}

/** Client-side validator matching `src-tauri/src/skills/github.rs` for immediate form feedback. */
export function parseGithubSkillUrl(raw: string): ParsedGithubSkillUrl | null {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed.length > 512 || /[\s?#@\\]/.test(trimmed)) return null;
  if (!trimmed.startsWith("https://github.com/")) return null;
  const parts = trimmed.slice("https://github.com/".length).split("/");
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, "");
  const identRe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
  if (!identRe.test(owner) || !identRe.test(repo) || owner.includes("..") || repo.includes("..")) {
    return null;
  }

  let ref: string | null = null;
  let subpath = "";
  const segRe = /^[A-Za-z0-9._-]{1,128}$/;

  if (parts.length > 2) {
    const mode = parts[2];
    if (mode !== "tree" && mode !== "blob") return null;
    if (parts.length < 4) return null;
    ref = parts[3];
    if (!identRe.test(ref) || ref.includes("..")) return null;
    let rest = parts.slice(4);
    if (mode === "blob") {
      if (rest[rest.length - 1] !== "SKILL.md") return null;
      rest = rest.slice(0, -1);
    }
    if (rest.length > 8) return null;
    for (const seg of rest) {
      if (!segRe.test(seg) || seg === "." || seg === ".." || seg.includes("..")) return null;
    }
    subpath = rest.join("/");
  }

  const suggestedName = subpath ? subpath.split("/").pop()! : repo;
  const canonicalUrl = ref
    ? subpath
      ? `https://github.com/${owner}/${repo}/tree/${ref}/${subpath}`
      : `https://github.com/${owner}/${repo}/tree/${ref}`
    : `https://github.com/${owner}/${repo}`;

  return { owner, repo, ref, subpath, suggestedName, canonicalUrl };
}

/** Filters skills by search query, category, and installed-only toggle. */
export function filterSkills(
  skills: readonly SkillInfo[],
  opts: { query?: string; category?: string | null; installedOnly?: boolean; lang?: "en" | "es" },
): SkillInfo[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  const cat = opts.category && opts.category !== "all" ? opts.category : null;
  const lang = opts.lang ?? "en";
  return skills.filter((s) => {
    if (opts.installedOnly && !s.installed) return false;
    if (cat && s.category !== cat) return false;
    if (!q) return true;
    const hay = [
      s.id,
      s.name,
      s.author ?? "",
      s.description[lang],
      s.description.en,
      s.description.es,
      ...s.tags,
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}
