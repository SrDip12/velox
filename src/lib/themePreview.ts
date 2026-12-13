import type { AgentThemeId, ColorMode } from "../themes/types";

export interface ThemeTargetElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  classList?: {
    toggle(token: string, force?: boolean): boolean;
  };
}

interface Snapshot {
  el: ThemeTargetElement;
  theme: string | null;
  mode: string | null;
  isDocRoot: boolean;
}

export interface ThemePreviewController {
  /** Temporarily applies a theme + mode to the live chrome without triggering React re-renders. */
  preview(themeId: AgentThemeId, mode: ColorMode): void;
  /** Restores the original theme + mode captured before previewing started. */
  restore(): void;
  /** Commits a clicked theme so subsequent leave/unmount calls do not roll it back. */
  commit(themeId: AgentThemeId, mode: ColorMode): void;
  /** Returns true while a live hover preview is active. */
  isPreviewing(): boolean;
  /** Reads the current resolved theme ID on the root element before any preview. */
  readBaselineTheme(): AgentThemeId;
}

function getDefaultTargets(): { docRoot: ThemeTargetElement | null; appRoot: ThemeTargetElement | null } {
  if (typeof document === "undefined") return { docRoot: null, appRoot: null };
  const docRoot = document.documentElement;
  const appRoot = document.querySelector("#root > [data-agent-theme]");
  return { docRoot, appRoot };
}

function applyToTarget(el: ThemeTargetElement, theme: string | null, mode: string | null, isDocRoot: boolean) {
  if (theme !== null) el.setAttribute("data-agent-theme", theme);
  if (mode !== null) el.setAttribute("data-color-mode", mode);
  if (isDocRoot && el.classList && (mode === "dark" || mode === "light")) {
    el.classList.toggle("dark", mode === "dark");
    el.classList.toggle("light", mode === "light");
  }
}

/**
 * Cheap live hover preview controller: mutates CSS theme attributes directly on the root
 * elements and cleanly restores them on mouse-leave or modal close with zero React churn.
 */
export function createThemePreviewController(
  resolveTargets: () => {
    docRoot: ThemeTargetElement | null;
    appRoot: ThemeTargetElement | null;
  } = getDefaultTargets,
): ThemePreviewController {
  let snapshots: Snapshot[] | null = null;

  const captureIfNeeded = () => {
    if (snapshots !== null) return;
    const { docRoot, appRoot } = resolveTargets();
    const list: Snapshot[] = [];
    if (docRoot) {
      list.push({
        el: docRoot,
        theme: docRoot.getAttribute("data-agent-theme"),
        mode: docRoot.getAttribute("data-color-mode"),
        isDocRoot: true,
      });
    }
    if (appRoot && appRoot !== docRoot) {
      list.push({
        el: appRoot,
        theme: appRoot.getAttribute("data-agent-theme"),
        mode: appRoot.getAttribute("data-color-mode"),
        isDocRoot: false,
      });
    }
    snapshots = list;
  };

  return {
    preview(themeId, mode) {
      captureIfNeeded();
      if (!snapshots) return;
      for (const s of snapshots) {
        applyToTarget(s.el, themeId, mode, s.isDocRoot);
      }
    },

    restore() {
      if (!snapshots) return;
      for (const s of snapshots) {
        applyToTarget(s.el, s.theme, s.mode, s.isDocRoot);
      }
      snapshots = null;
    },

    commit(themeId, mode) {
      if (snapshots) {
        for (const s of snapshots) {
          applyToTarget(s.el, themeId, mode, s.isDocRoot);
        }
        snapshots = null;
      }
    },

    isPreviewing() {
      return snapshots !== null;
    },

    readBaselineTheme() {
      if (snapshots && snapshots.length > 0 && snapshots[0].theme) {
        return snapshots[0].theme as AgentThemeId;
      }
      const { docRoot, appRoot } = resolveTargets();
      const raw = docRoot?.getAttribute("data-agent-theme") ?? appRoot?.getAttribute("data-agent-theme");
      return (raw as AgentThemeId) || "default";
    },
  };
}
