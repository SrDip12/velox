/** Pure UI helpers for the Skills hub tab (no React, tested directly in node). */
import {
  filterSkills,
  SKILL_CATEGORIES,
  type SkillInfo,
  type SkillTarget,
} from "../../../lib/skillsTypes.ts";

export type SkillStatusFilter = "all" | "installed" | "discovered";

export interface SkillCounts {
  total: number;
  installed: number;
  discovered: number;
  managed: number;
}

export function skillCounts(skills: readonly SkillInfo[]): SkillCounts {
  let installed = 0;
  let discovered = 0;
  let managed = 0;
  for (const s of skills) {
    if (s.installed) installed += 1;
    if (s.origin === "discovered") discovered += 1;
    if (s.managed) managed += 1;
  }
  return { total: skills.length, installed, discovered, managed };
}

/** Categories present in `skills`, ordered by `SKILL_CATEGORIES` (unknown categories last). */
export function skillCategoryCounts(skills: readonly SkillInfo[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of skills) {
    counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
  }
  const rank = (cat: string) => {
    const i = (SKILL_CATEGORIES as readonly string[]).indexOf(cat);
    return i === -1 ? SKILL_CATEGORIES.length : i;
  };
  return [...counts.entries()]
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]))
    .map(([category, count]) => ({ category, count }));
}

export function featuredSkills(skills: readonly SkillInfo[]): SkillInfo[] {
  return skills.filter((s) => s.featured);
}

/**
 * Applies status filter (all / installed / discovered), category filter, and search query.
 * Delegates search matching to `filterSkills` from `skillsTypes.ts` and also matches localized
 * category labels when provided.
 */
export function applySkillFilters(
  skills: readonly SkillInfo[],
  opts: {
    query?: string;
    status?: SkillStatusFilter;
    category?: string | null;
    lang?: "en" | "es";
    categoryLabel?: (category: string) => string;
  },
): SkillInfo[] {
  const status = opts.status ?? "all";
  const scoped = skills.filter((s) => {
    if (status === "discovered") return s.origin === "discovered";
    if (status === "installed") return s.installed;
    return true;
  });

  const q = (opts.query ?? "").trim();
  const base = filterSkills(scoped, {
    query: q,
    category: opts.category,
    lang: opts.lang,
  });

  if (!q || !opts.categoryLabel) return base;

  const qLow = q.toLowerCase();
  const seen = new Set(base.map((s) => s.id));
  const extra = scoped.filter((s) => {
    if (seen.has(s.id)) return false;
    if (opts.category && opts.category !== "all" && s.category !== opts.category) return false;
    return opts.categoryLabel!(s.category).toLowerCase().includes(qLow);
  });
  return extra.length > 0 ? [...base, ...extra] : base;
}

/** Targets pre-selected for a skill: its active ones if installed, or every detected agent. */
export function defaultSkillTargets(
  skill: Pick<SkillInfo, "installed" | "installedIn">,
  targets: readonly SkillTarget[],
): string[] {
  const ids = targets.map((t) => t.id);
  if (skill.installed && skill.installedIn.length > 0) {
    return ids.filter((id) => skill.installedIn.includes(id));
  }
  return ids;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 10 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export type SkillMdBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "quote"; text: string }
  | { kind: "paragraph"; text: string };

/**
 * Lightweight, dependency-free Markdown block parser for the `SKILL.md` viewer.
 * Handles headings, fenced code blocks, bullet/ordered lists, blockquotes and paragraphs.
 */
export function parseSkillMarkdown(body: string): SkillMdBlock[] {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const blocks: SkillMdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block.
    const fence = /^```([a-zA-Z0-9_+-]*)\s*$/.exec(trimmed);
    if (fence) {
      const lang = fence[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing fence
      blocks.push({ kind: "code", lang, text: codeLines.join("\n") });
      continue;
    }

    // Heading (#, ##, ###..###### clamped to 3).
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = Math.min(3, heading[1].length) as 1 | 2 | 3;
      blocks.push({ kind: "heading", level, text: heading[2].trim() });
      i += 1;
      continue;
    }

    // Blockquote.
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "quote", text: qLines.join(" ") });
      continue;
    }

    // Unordered list.
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push({ kind: "list", ordered: false, items });
      continue;
    }

    // Ordered list.
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i += 1;
      }
      blocks.push({ kind: "list", ordered: true, items });
      continue;
    }

    // Paragraph (coalesce contiguous plain lines).
    const para: string[] = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (
        !cur ||
        /^```/.test(cur) ||
        /^#{1,6}\s+/.test(cur) ||
        cur.startsWith(">") ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur)
      ) {
        break;
      }
      para.push(cur);
      i += 1;
    }
    blocks.push({ kind: "paragraph", text: para.join(" ") });
  }

  return blocks;
}
