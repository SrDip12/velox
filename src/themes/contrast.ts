/* Pure WCAG contrast helpers + a tiny CSS custom-property cascade resolver for the theme
 * stylesheets (`src/styles/tokens.css`, `src/index.css`). Used by tests/themeContrast.test.ts
 * so no theme can regress below AA. No DOM, no dependencies. */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function parseColor(value: string): Rgba | null {
  const v = value.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = v.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some((p) => Number.isNaN(p))) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  }
  return null;
}

export function toHex({ r, g, b }: Rgba): string {
  const h = (x: number) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

/** Composites `fg` (possibly translucent) over an opaque `bg`. */
export function blend(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

export function luminance({ r, g, b }: Rgba): number {
  const f = (x: number) => {
    const c = x / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/* ---- Mini cascade ------------------------------------------------------------------------ */

interface Rule {
  /** Attribute requirements, e.g. { "data-agent-theme": "claude", "data-color-mode": "light" }. */
  attrs: Record<string, string>;
  specificity: number;
  order: number;
  decls: Record<string, string>;
}

const ATTR_RE = /\[([a-z-]+)="([^"]+)"\]/g;

/** Keeps only top-level rules whose selector targets the theme root element itself:
 * `:root`, `[data-agent-theme="x"]`, `[data-color-mode="light"]` and their compounds. */
export function parseThemeRules(css: string, orderOffset = 0): Rule[] {
  const rules: Rule[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  let order = orderOffset;
  while ((m = re.exec(clean))) {
    // Drop anything before the selector itself (e.g. `@import ...;` statements).
    const head = m[1].slice(m[1].lastIndexOf(";") + 1);
    const selectors = head.trim().split(",").map((s) => s.trim());
    const body = m[2];
    for (const sel of selectors) {
      if (!/^(:root|(\[[a-z-]+="[^"]+"\])+)$/.test(sel)) continue;
      const attrs: Record<string, string> = {};
      let a: RegExpExecArray | null;
      ATTR_RE.lastIndex = 0;
      while ((a = ATTR_RE.exec(sel))) attrs[a[1]] = a[2];
      const decls: Record<string, string> = {};
      for (const d of body.split(";")) {
        const i = d.indexOf(":");
        if (i < 0) continue;
        const prop = d.slice(0, i).trim();
        if (prop.startsWith("--")) decls[prop] = d.slice(i + 1).trim();
      }
      rules.push({ attrs, specificity: Math.max(1, Object.keys(attrs).length), order: order++, decls });
    }
  }
  return rules;
}

export type ThemeVars = Record<string, string>;

/** Custom properties as computed on an element with the given theme attributes. */
export function resolveThemeVars(rules: Rule[], theme: string, mode: "dark" | "light"): ThemeVars {
  const el: Record<string, string> = { "data-agent-theme": theme, "data-color-mode": mode };
  const matching = rules
    .filter((r) => Object.entries(r.attrs).every(([k, v]) => el[k] === v))
    .sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const vars: ThemeVars = {};
  for (const r of matching) Object.assign(vars, r.decls);
  return vars;
}

/** Resolves `var(--x)` chains to a concrete colour; null for anything else (color-mix...). */
export function resolveColor(vars: ThemeVars, name: string, depth = 0): Rgba | null {
  const raw = vars[name];
  if (raw === undefined || depth > 8) return null;
  const ref = raw.match(/^var\((--[a-z0-9-]+)(?:\s*,\s*(.+))?\)$/i);
  if (ref) return resolveColor(vars, ref[1], depth + 1) ?? (ref[2] ? parseColor(ref[2]) : null);
  return parseColor(raw);
}

export interface ContrastCheck {
  fg: string;
  bg: string;
  min: number;
}

export interface ContrastFailure extends ContrastCheck {
  ratio: number;
}

/** Background colours are composited over `--velox-canvas`; foregrounds over their background. */
export function checkContrast(vars: ThemeVars, checks: ContrastCheck[]): ContrastFailure[] {
  const canvas = resolveColor(vars, "--velox-canvas");
  if (!canvas) throw new Error("theme has no --velox-canvas");
  const failures: ContrastFailure[] = [];
  for (const c of checks) {
    const bgRaw = resolveColor(vars, c.bg);
    const fgRaw = resolveColor(vars, c.fg);
    if (!bgRaw || !fgRaw) {
      failures.push({ ...c, ratio: 0 });
      continue;
    }
    const bg = blend(bgRaw, canvas);
    const ratio = contrastRatio(blend(fgRaw, bg), bg);
    if (ratio + 1e-9 < c.min) failures.push({ ...c, ratio });
  }
  return failures;
}

/* ---- The contract every theme must meet ---------------------------------------------- */

export const THEME_IDS = [
  "default",
  "aurora",
  "obsidian",
  "alabaster",
  "tokyo-night",
  "catppuccin",
  "synthwave",
  "nord",
  "dracula",
  "gruvbox",
  "matrix",
  "claude",
  "agy",
  "codex",
  "opencode",
] as const;

/** Core CSS tokens every theme block must explicitly declare so nothing inherits stale colours. */
export const REQUIRED_THEME_TOKENS = [
  "--velox-canvas",
  "--velox-surface",
  "--velox-elevated",
  "--velox-hover",
  "--velox-active",
  "--velox-ink",
  "--velox-ink-secondary",
  "--velox-ink-muted",
  "--velox-ink-soft",
  "--velox-ink-faint",
  "--velox-accent",
  "--velox-accent-soft",
] as const;

export const REQUIRED_LIGHT_EXTRA_TOKENS = [
  "--velox-modal-bg",
  "--velox-border-subtle",
  "--velox-border",
  "--velox-border-strong",
] as const;

/** Checks which required tokens are missing from a specific theme's own CSS rule block. */
export function missingExplicitThemeTokens(
  rules: Rule[],
  theme: string,
  mode: "dark" | "light",
): string[] {
  const required: readonly string[] =
    mode === "light"
      ? [...REQUIRED_THEME_TOKENS, ...REQUIRED_LIGHT_EXTRA_TOKENS]
      : REQUIRED_THEME_TOKENS;
  const declared = new Set<string>();
  for (const r of rules) {
    const matchesTheme = r.attrs["data-agent-theme"] === theme;
    const matchesMode =
      mode === "light"
        ? r.attrs["data-color-mode"] === "light"
        : r.attrs["data-color-mode"] === undefined;
    if (matchesTheme && matchesMode) {
      for (const prop of Object.keys(r.decls)) declared.add(prop);
    }
  }
  return required.filter((prop) => !declared.has(prop));
}

const TEXT_BGS = ["--velox-canvas", "--velox-surface", "--velox-elevated", "--velox-modal-bg"];
const PANEL_BGS = ["--velox-surface", "--velox-elevated", "--velox-modal-bg"];

/** WCAG AA (4.5:1) for body text tokens; 3:1 for the faint tier on raised cards. */
export const CONTRAST_CONTRACT: ContrastCheck[] = [
  ...["--velox-ink", "--velox-ink-secondary", "--velox-ink-soft", "--velox-ink-muted"].flatMap((fg) =>
    TEXT_BGS.map((bg) => ({ fg, bg, min: 4.5 })),
  ),
  ...["--velox-canvas", "--velox-surface", "--velox-modal-bg"].map((bg) => ({ fg: "--velox-ink-faint", bg, min: 4.5 })),
  { fg: "--velox-ink-faint", bg: "--velox-elevated", min: 3 },
  ...[
    "--velox-accent-soft",
    "--velox-danger-text",
    "--velox-success-text",
    "--velox-warning-text",
    "--velox-info-text",
    "--velox-peer-text",
    "--velox-profile-work",
    "--velox-profile-other",
  ].flatMap((fg) => PANEL_BGS.map((bg) => ({ fg, bg, min: 4.5 }))),
];

/** Moves a colour's lightness toward black/white just enough to reach `min` on `bg`. */
export function nudgeForContrast(fg: Rgba, bg: Rgba, min: number): Rgba {
  const towardWhite = luminance(bg) < 0.18;
  const target = towardWhite ? { r: 255, g: 255, b: 255, a: 1 } : { r: 0, g: 0, b: 0, a: 1 };
  for (let t = 0; t <= 1.0001; t += 0.01) {
    const c = {
      r: fg.r + (target.r - fg.r) * t,
      g: fg.g + (target.g - fg.g) * t,
      b: fg.b + (target.b - fg.b) * t,
      a: 1,
    };
    const rounded = parseColor(toHex(c))!;
    if (contrastRatio(rounded, bg) >= min) return rounded;
  }
  return target;
}
