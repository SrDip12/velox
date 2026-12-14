import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createSkillsMock, type CatalogSkillJsonEntry } from "../src/lib/skillsApi.ts";
import {
  SKILL_CATEGORIES,
  filterSkills,
  parseGithubSkillUrl,
} from "../src/lib/skillsTypes.ts";

const catalog = JSON.parse(
  readFileSync(new URL("../src-tauri/src/skills/catalog.json", import.meta.url), "utf8"),
) as { skills: CatalogSkillJsonEntry[] };

test("skills catalog.json: 12-20 verified entries with valid categories, ES/EN and GitHub URLs", () => {
  assert.ok(
    catalog.skills.length >= 12 && catalog.skills.length <= 20,
    `expected 12-20 skills, got ${catalog.skills.length}`,
  );
  const ids = new Set<string>();
  let featured = 0;
  for (const s of catalog.skills) {
    assert.match(s.id, /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]?$/, s.id);
    assert.ok(!ids.has(s.id), `duplicate skill id ${s.id}`);
    ids.add(s.id);
    assert.ok(
      SKILL_CATEGORIES.includes(s.category as (typeof SKILL_CATEGORIES)[number]) &&
        s.category !== "custom",
      `${s.id}: invalid category ${s.category}`,
    );
    assert.ok(s.description.en.trim() && s.description.es.trim(), `${s.id}: missing i18n description`);
    assert.ok(s.author.trim().length > 0, `${s.id}: missing author`);
    assert.ok(s.tags.length > 0, `${s.id}: missing tags`);
    for (const tag of s.tags) assert.equal(tag, tag.toLowerCase(), `${s.id}: non-lowercase tag ${tag}`);
    assert.ok(parseGithubSkillUrl(s.sourceUrl), `${s.id}: invalid GitHub sourceUrl ${s.sourceUrl}`);
    if (s.featured) featured += 1;
  }
  assert.ok(featured >= 5 && featured <= 10, `expected 5-10 featured, got ${featured}`);
});

test("parseGithubSkillUrl accepts repo root, /tree and /blob/SKILL.md and rejects unsafe URLs", () => {
  const tree = parseGithubSkillUrl("https://github.com/anthropics/skills/tree/main/skills/mcp-builder");
  assert.deepEqual(tree, {
    owner: "anthropics",
    repo: "skills",
    ref: "main",
    subpath: "skills/mcp-builder",
    suggestedName: "mcp-builder",
    canonicalUrl: "https://github.com/anthropics/skills/tree/main/skills/mcp-builder",
  });

  const blob = parseGithubSkillUrl("https://github.com/vercel-labs/agent-skills/blob/main/skills/deploy-to-vercel/SKILL.md");
  assert.equal(blob?.subpath, "skills/deploy-to-vercel");

  assert.equal(parseGithubSkillUrl("http://github.com/a/b"), null);
  assert.equal(parseGithubSkillUrl("https://gitlab.com/a/b"), null);
  assert.equal(parseGithubSkillUrl("https://github.com/a/b/tree/main/../secret"), null);
  assert.equal(parseGithubSkillUrl("https://github.com/a/b/blob/main/README.md"), null);
  assert.equal(parseGithubSkillUrl("https://github.com/a/b?token=x"), null);
});

test("createSkillsMock supports install, target toggles, content preview, remove and preserves discovered skills", async () => {
  const api = createSkillsMock({ entries: catalog.skills, delayMs: 0 });
  const initial = await api.listSkills();
  assert.equal(initial.targets.length, 5);
  assert.ok(initial.skills.some((s) => s.origin === "discovered" && !s.removable));

  // Filter helper
  const designOnly = filterSkills(initial.skills, { category: "design" });
  assert.ok(designOnly.length >= 2 && designOnly.every((s) => s.category === "design"));
  const searchReact = filterSkills(initial.skills, { query: "nextjs", lang: "es" });
  assert.ok(searchReact.some((s) => s.id === "react-best-practices"));

  // Install catalog skill
  const inst = await api.installCatalogSkill("mcp-builder", ["claude", "codex"]);
  assert.equal(inst.skillId, "mcp-builder");
  assert.ok(inst.targets.every((t) => t.ok));
  assert.deepEqual(
    inst.overview.skills.find((s) => s.id === "mcp-builder")?.installedIn,
    ["claude", "codex"],
  );

  // Toggle targets
  const toggled = await api.setSkillTargets("mcp-builder", ["antigravity"]);
  assert.deepEqual(
    toggled.overview.skills.find((s) => s.id === "mcp-builder")?.installedIn,
    ["antigravity"],
  );

  // Read SKILL.md content
  const content = await api.readSkillContent("mcp-builder");
  assert.equal(content.id, "mcp-builder");
  assert.ok(content.raw.startsWith("---\n"));

  // Install from GitHub and local folder
  const gh = await api.installSkillFromGithub(
    "https://github.com/acme/my-custom-skill/tree/main/skills/custom-lint",
    ["claude"],
  );
  assert.equal(gh.skillId, "custom-lint");
  const local = await api.installSkillFromFolder("C:\\tmp\\my-local-skill", ["opencode"]);
  assert.equal(local.skillId, "my-local-skill");

  // External discovered skill cannot be removed
  await assert.rejects(() => api.removeSkill("team-conventions"));

  // Managed skill can be removed cleanly
  const afterRemove = await api.removeSkill("custom-lint");
  assert.ok(!afterRemove.skills.some((s) => s.id === "custom-lint"));
});
