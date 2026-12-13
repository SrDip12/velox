import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FAVORITE_THEMES_STORAGE_KEY,
  countThemesByFilter,
  filterThemeOptions,
  loadFavoriteThemes,
  resolveFilterPreviewMode,
  saveFavoriteThemes,
  toggleFavoriteTheme,
  type StorageLike,
} from "../src/lib/themePickerState.ts";
import {
  createThemePreviewController,
  type ThemeTargetElement,
} from "../src/lib/themePreview.ts";
import type { ThemeMeta, ThemePreference } from "../src/themes/types.ts";

function makeMemoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
  };
}

const SAMPLE_THEMES: Pick<ThemeMeta, "id" | "hasScene" | "recommendedMode">[] = [
  { id: "auto", hasScene: true },
  { id: "aurora", hasScene: true },
  { id: "obsidian", hasScene: true, recommendedMode: "dark" },
  { id: "alabaster", hasScene: false, recommendedMode: "light" },
  { id: "tokyo-night", hasScene: true },
  { id: "default", hasScene: false },
];

describe("themePickerState — favorites persistence", () => {
  const valid = new Set<string>(SAMPLE_THEMES.map((t) => t.id));

  it("loads, deduplicates, and ignores unknown or corrupt favorite entries", () => {
    const storage = makeMemoryStorage();
    storage.setItem(
      FAVORITE_THEMES_STORAGE_KEY,
      JSON.stringify(["obsidian", "unknown-theme", "obsidian", 42, "alabaster"]),
    );
    assert.deepEqual(loadFavoriteThemes(valid, storage), ["obsidian", "alabaster"]);

    storage.setItem(FAVORITE_THEMES_STORAGE_KEY, "{not-valid-json");
    assert.deepEqual(loadFavoriteThemes(valid, storage), []);
  });

  it("toggles and saves favorites immutably", () => {
    const storage = makeMemoryStorage();
    const first = toggleFavoriteTheme([], "obsidian");
    assert.deepEqual(first, ["obsidian"]);
    const second = toggleFavoriteTheme(first, "alabaster");
    assert.deepEqual(second, ["obsidian", "alabaster"]);
    saveFavoriteThemes(second, storage);
    assert.deepEqual(loadFavoriteThemes(valid, storage), ["obsidian", "alabaster"]);

    const removed = toggleFavoriteTheme(second, "obsidian");
    assert.deepEqual(removed, ["alabaster"]);
  });
});

describe("themePickerState — filters and preview mode", () => {
  const favorites: ThemePreference[] = ["obsidian", "aurora"];

  it("filters by all, dark, light, animated, and favorites", () => {
    assert.equal(filterThemeOptions(SAMPLE_THEMES, "all", favorites).length, 6);

    const darkIds = filterThemeOptions(SAMPLE_THEMES, "dark", favorites).map((t) => t.id);
    assert.ok(darkIds.includes("obsidian"));
    assert.ok(!darkIds.includes("alabaster"));

    const lightIds = filterThemeOptions(SAMPLE_THEMES, "light", favorites).map((t) => t.id);
    assert.ok(lightIds.includes("alabaster"));
    assert.ok(!lightIds.includes("obsidian"));

    const animIds = filterThemeOptions(SAMPLE_THEMES, "animated", favorites).map((t) => t.id);
    assert.deepEqual(animIds, ["auto", "aurora", "obsidian", "tokyo-night"]);

    const favIds = filterThemeOptions(SAMPLE_THEMES, "favorites", favorites).map((t) => t.id);
    assert.deepEqual(favIds, ["aurora", "obsidian"]);
  });

  it("computes counts per filter accurately", () => {
    assert.deepEqual(countThemesByFilter(SAMPLE_THEMES, favorites), {
      all: 6,
      dark: 5,
      light: 5,
      animated: 4,
      favorites: 2,
    });
  });

  it("resolves preview mode for filter tabs", () => {
    assert.equal(resolveFilterPreviewMode("dark", "light"), "dark");
    assert.equal(resolveFilterPreviewMode("light", "dark"), "light");
    assert.equal(resolveFilterPreviewMode("all", "light"), "light");
    assert.equal(resolveFilterPreviewMode("animated", "dark"), "dark");
    assert.equal(resolveFilterPreviewMode("favorites", "light"), "light");
  });
});

describe("themePreview — live hover preview and rollback", () => {
  function makeMockTarget(theme: string, mode: string) {
    const attrs = new Map<string, string>([
      ["data-agent-theme", theme],
      ["data-color-mode", mode],
    ]);
    const classes = new Set<string>([mode]);
    const el: ThemeTargetElement = {
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, v),
      classList: {
        toggle: (token, force) => {
          const next = force ?? !classes.has(token);
          if (next) classes.add(token);
          else classes.delete(token);
          return next;
        },
      },
    };
    return { el, attrs, classes };
  }

  it("applies preview on hover and restores exact baseline on leave", () => {
    const doc = makeMockTarget("claude", "dark");
    const app = makeMockTarget("claude", "dark");
    const ctrl = createThemePreviewController(() => ({ docRoot: doc.el, appRoot: app.el }));

    assert.equal(ctrl.isPreviewing(), false);
    assert.equal(ctrl.readBaselineTheme(), "claude");

    ctrl.preview("obsidian", "dark");
    assert.equal(ctrl.isPreviewing(), true);
    assert.equal(doc.attrs.get("data-agent-theme"), "obsidian");
    assert.equal(app.attrs.get("data-agent-theme"), "obsidian");

    // Hovering a second card keeps the original baseline intact
    ctrl.preview("alabaster", "light");
    assert.equal(doc.attrs.get("data-agent-theme"), "alabaster");
    assert.equal(doc.attrs.get("data-color-mode"), "light");
    assert.equal(doc.classes.has("light"), true);
    assert.equal(doc.classes.has("dark"), false);
    assert.equal(ctrl.readBaselineTheme(), "claude");

    // Leaving rolls cleanly back to claude/dark
    ctrl.restore();
    assert.equal(ctrl.isPreviewing(), false);
    assert.equal(doc.attrs.get("data-agent-theme"), "claude");
    assert.equal(doc.attrs.get("data-color-mode"), "dark");
    assert.equal(app.attrs.get("data-agent-theme"), "claude");
    assert.equal(doc.classes.has("dark"), true);
    assert.equal(doc.classes.has("light"), false);
  });

  it("commits clicked theme so subsequent restore is a no-op", () => {
    const doc = makeMockTarget("default", "dark");
    const app = makeMockTarget("default", "dark");
    const ctrl = createThemePreviewController(() => ({ docRoot: doc.el, appRoot: app.el }));

    ctrl.preview("obsidian", "dark");
    ctrl.commit("obsidian", "dark");
    assert.equal(ctrl.isPreviewing(), false);
    ctrl.restore();
    assert.equal(doc.attrs.get("data-agent-theme"), "obsidian");
    assert.equal(app.attrs.get("data-agent-theme"), "obsidian");
  });
});
