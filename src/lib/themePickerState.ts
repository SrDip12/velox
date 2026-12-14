import type { ColorMode, ThemeMeta, ThemePreference } from "../themes/types";

export type ThemeFilter = "all" | "dark" | "light" | "animated" | "favorites";

export const FAVORITE_THEMES_STORAGE_KEY = "velox.favoriteThemes";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Loads persisted favorite theme IDs, dropping duplicates and unknown entries. */
export function loadFavoriteThemes(
  validIds: ReadonlySet<string>,
  storage: StorageLike | null = defaultStorage(),
): ThemePreference[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FAVORITE_THEMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: ThemePreference[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && validIds.has(item) && !seen.has(item)) {
        seen.add(item);
        out.push(item as ThemePreference);
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Persists favorite theme IDs to storage. */
export function saveFavoriteThemes(
  favorites: readonly ThemePreference[],
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(FAVORITE_THEMES_STORAGE_KEY, JSON.stringify(favorites));
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

/** Immutably adds or removes a theme ID from favorites. */
export function toggleFavoriteTheme(
  current: readonly ThemePreference[],
  id: ThemePreference,
): ThemePreference[] {
  if (current.includes(id)) {
    return current.filter((item) => item !== id);
  }
  return [...current, id];
}

/** Pure filter predicate for the ThemePickerModal filter bar. */
export function matchesThemeFilter(
  meta: Pick<ThemeMeta, "id" | "hasScene" | "recommendedMode">,
  filter: ThemeFilter,
  favoriteSet: ReadonlySet<ThemePreference>,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "dark":
      return meta.recommendedMode !== "light";
    case "light":
      return meta.recommendedMode !== "dark";
    case "animated":
      return meta.hasScene !== false;
    case "favorites":
      return favoriteSet.has(meta.id);
  }
}

/** Filters theme options according to the active filter tab and favorites. */
export function filterThemeOptions<T extends Pick<ThemeMeta, "id" | "hasScene" | "recommendedMode">>(
  options: readonly T[],
  filter: ThemeFilter,
  favorites: readonly ThemePreference[],
): T[] {
  const favSet = new Set(favorites);
  return options.filter((meta) => matchesThemeFilter(meta, filter, favSet));
}

/**
 * Determines which color mode cards preview in for a given filter tab:
 * - "dark" previews dark palettes
 * - "light" previews light palettes
 * - other tabs follow the user's current color mode
 */
export function resolveFilterPreviewMode(
  filter: ThemeFilter,
  currentMode: ColorMode,
): ColorMode {
  if (filter === "dark") return "dark";
  if (filter === "light") return "light";
  return currentMode;
}

/** Counts how many themes match each filter tab (for filter badges). */
export function countThemesByFilter(
  options: readonly Pick<ThemeMeta, "id" | "hasScene" | "recommendedMode">[],
  favorites: readonly ThemePreference[],
): Record<ThemeFilter, number> {
  const favSet = new Set(favorites);
  const counts: Record<ThemeFilter, number> = {
    all: options.length,
    dark: 0,
    light: 0,
    animated: 0,
    favorites: 0,
  };
  for (const meta of options) {
    if (matchesThemeFilter(meta, "dark", favSet)) counts.dark += 1;
    if (matchesThemeFilter(meta, "light", favSet)) counts.light += 1;
    if (matchesThemeFilter(meta, "animated", favSet)) counts.animated += 1;
    if (matchesThemeFilter(meta, "favorites", favSet)) counts.favorites += 1;
  }
  return counts;
}
