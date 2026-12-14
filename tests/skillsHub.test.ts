import assert from "node:assert/strict";
import test from "node:test";
import {
  applySkillFilters,
  defaultSkillTargets,
  featuredSkills,
  formatBytes,
  parseSkillMarkdown,
  skillCategoryCounts,
  skillCounts,
} from "../src/components/connectors/skills/skillsHelpers.ts";
import type { SkillInfo, SkillTarget } from "../src/lib/skillsTypes.ts";

const makeSkill = (over: Partial<SkillInfo>): SkillInfo => ({
  id: "demo",
  name: "Demo Skill",
  category: "coding",
  description: { en: "Demo description", es: "Descripción demo" },
  icon: { letter: "DS", color: "#6366f1" },
  official: false,
  featured: false,
  tags: [],
  origin: "catalog",
  managed: false,
  installed: false,
  removable: false,
  installedIn: [],
  fileCount: 0,
  sizeBytes: 0,
  ...over,
});

const TARGETS: SkillTarget[] = [
  { id: "claude", kind: "claude", skillsDir: "/claude" },
  { id: "claude:work", kind: "claude", profile: "work", skillsDir: "/claude-work" },
  { id: "antigravity", kind: "antigravity", skillsDir: "/agy" },
  { id: "codex", kind: "codex", skillsDir: "/codex" },
].map((t) => ({ ...t, installedCount: 0 }));

test("skillCounts and featuredSkills summarize catalog, installed and discovered skills", () => {
  const list = [
    makeSkill({ id: "a", featured: true, installed: true, managed: true, removable: true }),
    makeSkill({ id: "b", featured: true }),
    makeSkill({ id: "c", origin: "discovered", installed: true, managed: false, removable: false }),
  ];
  assert.deepEqual(skillCounts(list), { total: 3, installed: 2, discovered: 1, managed: 1 });
  assert.deepEqual(featuredSkills(list).map((s) => s.id), ["a", "b"]);
});

test("skillCategoryCounts orders by SKILL_CATEGORIES and puts unknown categories last", () => {
  const list = [
    makeSkill({ id: "1", category: "design" }),
    makeSkill({ id: "2", category: "coding" }),
    makeSkill({ id: "3", category: "zzz" }),
    makeSkill({ id: "4", category: "coding" }),
    makeSkill({ id: "5", category: "frontend" }),
  ];
  assert.deepEqual(skillCategoryCounts(list), [
    { category: "coding", count: 2 },
    { category: "frontend", count: 1 },
    { category: "design", count: 1 },
    { category: "zzz", count: 1 },
  ]);
});

test("applySkillFilters combines status (all/installed/discovered), category, search and localized category labels", () => {
  const list = [
    makeSkill({ id: "react", name: "React Best Practices", category: "frontend", installed: true, managed: true, tags: ["nextjs"] }),
    makeSkill({ id: "tdd", name: "TDD", category: "testing", description: { en: "Test driven", es: "Desarrollo guiado por pruebas" } }),
    makeSkill({ id: "manual", name: "Team Rules", category: "custom", origin: "discovered", installed: true }),
  ];

  assert.deepEqual(applySkillFilters(list, { status: "installed" }).map((s) => s.id), ["react", "manual"]);
  assert.deepEqual(applySkillFilters(list, { status: "discovered" }).map((s) => s.id), ["manual"]);
  assert.deepEqual(applySkillFilters(list, { category: "frontend" }).map((s) => s.id), ["react"]);
  assert.deepEqual(applySkillFilters(list, { query: "nextjs" }).map((s) => s.id), ["react"]);
  assert.deepEqual(
    applySkillFilters(list, {
      query: "pruebas",
      lang: "es",
      categoryLabel: (c) => (c === "testing" ? "Pruebas" : c),
    }).map((s) => s.id),
    ["tdd"],
  );
});

test("defaultSkillTargets picks active targets when installed or all detected agents otherwise", () => {
  assert.deepEqual(
    defaultSkillTargets({ installed: false, installedIn: [] }, TARGETS),
    ["claude", "claude:work", "antigravity", "codex"],
  );
  assert.deepEqual(
    defaultSkillTargets({ installed: true, installedIn: ["claude", "codex", "missing"] }, TARGETS),
    ["claude", "codex"],
  );
});

test("formatBytes formats bytes, KB and MB cleanly", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(4820), "4.7 KB");
  assert.equal(formatBytes(25_600), "25 KB");
  assert.equal(formatBytes(1_572_864), "1.5 MB");
});

test("parseSkillMarkdown parses headings, lists, blockquotes, fenced code and paragraphs", () => {
  const md = [
    "# Skill Title",
    "",
    "First line of",
    "a paragraph.",
    "",
    "## Steps",
    "- One",
    "- Two",
    "",
    "1. Alpha",
    "2. Beta",
    "",
    "> Remember to test.",
    "",
    "```bash",
    "pnpm test",
    "```",
  ].join("\n");

  const blocks = parseSkillMarkdown(md);
  assert.deepEqual(blocks, [
    { kind: "heading", level: 1, text: "Skill Title" },
    { kind: "paragraph", text: "First line of a paragraph." },
    { kind: "heading", level: 2, text: "Steps" },
    { kind: "list", ordered: false, items: ["One", "Two"] },
    { kind: "list", ordered: true, items: ["Alpha", "Beta"] },
    { kind: "quote", text: "Remember to test." },
    { kind: "code", lang: "bash", text: "pnpm test" },
  ]);
});
