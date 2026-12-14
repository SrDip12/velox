import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CONTRAST_CONTRACT,
  THEME_IDS,
  checkContrast,
  contrastRatio,
  missingExplicitThemeTokens,
  parseColor,
  parseThemeRules,
  resolveColor,
  resolveThemeVars,
} from "../src/themes/contrast.ts";

const tokensCss = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");
const indexCss = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
// Same order as the browser: tokens.css is @imported at the top of index.css.
const rules = [...parseThemeRules(tokensCss, 0), ...parseThemeRules(indexCss, 10_000)];

describe("contrast math", () => {
  it("matches the WCAG reference values", () => {
    assert.equal(contrastRatio(parseColor("#000")!, parseColor("#fff")!).toFixed(1), "21.0");
    assert.equal(contrastRatio(parseColor("#777777")!, parseColor("#ffffff")!).toFixed(2), "4.48");
  });

  it("parses hex and rgba", () => {
    assert.deepEqual(parseColor("rgba(15, 23, 42, 0.5)"), { r: 15, g: 23, b: 42, a: 0.5 });
    assert.deepEqual(parseColor("#0B0D12"), { r: 11, g: 13, b: 18, a: 1 });
  });

  it("resolves the cascade: light theme block beats light base beats dark theme block", () => {
    const vars = resolveThemeVars(
      parseThemeRules(
        `:root{--x:#000}[data-agent-theme="a"]{--x:#111}[data-color-mode="light"]{--x:#222}` +
          `[data-color-mode="light"][data-agent-theme="a"]{--y:var(--x)}`,
      ),
      "a",
      "light",
    );
    assert.equal(vars["--x"], "#222");
    assert.deepEqual(resolveColor(vars, "--y"), parseColor("#222"));
  });
});

describe("every theme meets AA and defines all required tokens", () => {
  for (const theme of THEME_IDS) {
    for (const mode of ["dark", "light"] as const) {
      it(`${theme} · ${mode}`, () => {
        const missing = missingExplicitThemeTokens(rules, theme, mode);
        assert.deepEqual(missing, [], `${theme}/${mode} missing explicit CSS tokens`);

        const vars = resolveThemeVars(rules, theme, mode);
        const failures = checkContrast(vars, [
          ...CONTRAST_CONTRACT,
          // Filled buttons and the accent as a UI component (rails, rings, active borders).
          { fg: "--velox-accent-fg", bg: "--velox-accent", min: 4.5 },
          { fg: "--velox-accent", bg: "--velox-surface", min: 3 },
        ]);
        assert.deepEqual(
          failures.map((f) => `${f.fg} on ${f.bg}: ${f.ratio.toFixed(2)} < ${f.min}`),
          [],
        );
      });
    }
  }
});
