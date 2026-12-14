import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ONBOARDING_COMPLETED_KEY,
  ONBOARDING_STEPS,
  clampOnboardingStep,
  classifyConnectorAccess,
  isOnboardingCompleted,
  isOnboardingForcedByQuery,
  loadPreferredAgentId,
  markOnboardingCompleted,
  nextOnboardingStep,
  pickPreferredAgentPreset,
  pickRecommendedConnectors,
  prevOnboardingStep,
  savePreferredAgentId,
  shouldAutoOpenOnboarding,
  shouldSilentlyCompleteForExistingUser,
  sortOnboardingPresets,
  type StorageLike,
} from "../src/lib/onboardingState.ts";
import type { ConnectorInfo } from "../src/lib/connectorsTypes.ts";
import type { AgentPreset } from "../src/types/ipc.ts";

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

const makePreset = (
  id: string,
  kind: AgentPreset["kind"],
  installed: boolean,
): AgentPreset => ({
  id,
  label: id,
  kind,
  command: kind,
  args: [],
  description: "",
  accentColor: "#ffffff",
  installed,
  profile: null,
});

const makeConnector = (
  id: string,
  opts: Partial<Pick<ConnectorInfo, "featured" | "auth" | "state">> = {},
): ConnectorInfo => ({
  id,
  name: id,
  category: "code",
  description: { en: id, es: id },
  icon: { letter: id.slice(0, 2).toUpperCase(), color: "#444" },
  auth: opts.auth ?? "oauth",
  command: "npx",
  args: [],
  env: {},
  fields: [],
  custom: false,
  state: opts.state ?? "off",
  installedIn: [],
  fieldValues: {},
  storedSecrets: [],
  commandLine: "npx",
  url: `http://127.0.0.1:43111/mcp/${id}`,
  runtime: { running: false, memoryMb: 0 },
  featured: opts.featured ?? false,
});

describe("onboardingState — auto-open visibility & existing-user protection", () => {
  it("opens automatically only for brand-new users with zero sessions", () => {
    assert.equal(
      shouldAutoOpenOnboarding({ loading: false, sessionCount: 0, completed: false, forcedByQuery: false }),
      true,
    );
    // Waits while initial sessions are still loading
    assert.equal(
      shouldAutoOpenOnboarding({ loading: true, sessionCount: 0, completed: false, forcedByQuery: false }),
      false,
    );
    // Never interrupts existing users with saved sessions
    assert.equal(
      shouldAutoOpenOnboarding({ loading: false, sessionCount: 3, completed: false, forcedByQuery: false }),
      false,
    );
    // Never reopens once completed
    assert.equal(
      shouldAutoOpenOnboarding({ loading: false, sessionCount: 0, completed: true, forcedByQuery: false }),
      false,
    );
  });

  it("forces onboarding when ?onboarding=1 is in the query string", () => {
    assert.equal(isOnboardingForcedByQuery("?onboarding=1"), true);
    assert.equal(isOnboardingForcedByQuery("?stress=1&onboarding=true"), true);
    assert.equal(isOnboardingForcedByQuery("?onboarding="), true);
    assert.equal(isOnboardingForcedByQuery("?onboarding=0"), false);
    assert.equal(isOnboardingForcedByQuery("?onboarding=false"), false);
    assert.equal(isOnboardingForcedByQuery("?stress=1"), false);

    assert.equal(
      shouldAutoOpenOnboarding({ loading: false, sessionCount: 5, completed: true, forcedByQuery: true }),
      true,
    );
  });

  it("silently marks onboarding completed for upgrading users who already have sessions", () => {
    assert.equal(
      shouldSilentlyCompleteForExistingUser({
        loading: false,
        sessionCount: 2,
        completed: false,
        forcedByQuery: false,
      }),
      true,
    );
    assert.equal(
      shouldSilentlyCompleteForExistingUser({
        loading: false,
        sessionCount: 2,
        completed: false,
        forcedByQuery: true,
      }),
      false,
    );
    assert.equal(
      shouldSilentlyCompleteForExistingUser({
        loading: false,
        sessionCount: 0,
        completed: false,
        forcedByQuery: false,
      }),
      false,
    );
  });
});

describe("onboardingState — persistence & step navigation", () => {
  it("persists completion under velox.onboarding.completed.v1 and preferred agent id", () => {
    const storage = makeMemoryStorage();
    assert.equal(isOnboardingCompleted(storage), false);
    markOnboardingCompleted(storage);
    assert.equal(storage.getItem(ONBOARDING_COMPLETED_KEY), "1");
    assert.equal(isOnboardingCompleted(storage), true);

    assert.equal(loadPreferredAgentId(storage), null);
    savePreferredAgentId("agy-default", storage);
    assert.equal(loadPreferredAgentId(storage), "agy-default");
  });

  it("navigates and clamps steps within 0..3", () => {
    assert.equal(ONBOARDING_STEPS.length, 4);
    assert.equal(prevOnboardingStep(0), 0);
    assert.equal(nextOnboardingStep(0), 1);
    assert.equal(nextOnboardingStep(3), 3);
    assert.equal(clampOnboardingStep(-5), 0);
    assert.equal(clampOnboardingStep(99), 3);
    assert.equal(clampOnboardingStep(Number.NaN), 0);
  });
});

describe("onboardingState — agent & connector curation", () => {
  it("sorts presets canonically and picks the best installed preferred agent", () => {
    const raw = [
      makePreset("shell-pwsh", "shell", true),
      makePreset("codex-default", "codex", false),
      makePreset("agy-default", "agy", true),
      makePreset("claude-default", "claude", false),
    ];
    assert.deepEqual(
      sortOnboardingPresets(raw).map((p) => p.kind),
      ["claude", "agy", "codex", "shell"],
    );

    // Skips uninstalled Claude and picks installed Antigravity over shell
    assert.equal(pickPreferredAgentPreset(raw)?.id, "agy-default");
    // Respects saved preferred agent when installed
    assert.equal(pickPreferredAgentPreset(raw, "shell-pwsh")?.id, "shell-pwsh");
    // Ignores saved preferred agent if not installed
    assert.equal(pickPreferredAgentPreset(raw, "claude-default")?.id, "agy-default");
  });

  it("picks up to 6 recommended connectors prioritizing featured classics", () => {
    const catalog = [
      makeConnector("custom-x"),
      makeConnector("sentry", { featured: true }),
      makeConnector("linear", { featured: true, auth: "oauth" }),
      makeConnector("playwright", { featured: true, auth: "none" }),
      makeConnector("github", { featured: true, auth: "token", state: "on" }),
      makeConnector("notion", { featured: true, auth: "oauth" }),
      makeConnector("context7", { featured: true, auth: "token" }),
      makeConnector("supabase", { featured: true, auth: "oauth" }),
    ];
    const picked = pickRecommendedConnectors(catalog, 6);
    assert.deepEqual(
      picked.map((c) => c.id),
      ["github", "linear", "notion", "playwright", "context7", "supabase"],
    );

    assert.equal(classifyConnectorAccess(picked[0]), "connected");
    assert.equal(classifyConnectorAccess(picked[1]), "oneClick");
    assert.equal(classifyConnectorAccess(picked[3]), "noSetup");
    assert.equal(classifyConnectorAccess(picked[4]), "apiToken");
  });
});
