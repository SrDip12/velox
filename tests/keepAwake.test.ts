import assert from "node:assert/strict";
import test from "node:test";
import {
  HIBERNATE_PRESETS,
  isKeepAwake,
  isSessionAwake,
  pinnedAwakeMemoryMb,
  pinnedSessions,
} from "../src/lib/keepAwakeModel.ts";
import type { SessionRecord, SessionStatus } from "../src/types/ipc.ts";

function session(
  id: string,
  status: SessionStatus,
  keepAwake: boolean | undefined,
  memoryMb = 0,
): SessionRecord {
  return {
    id,
    title: id,
    agentKind: "claude",
    activeAgent: null,
    presetId: "claude",
    profile: null,
    cwd: "C:\\work",
    status,
    agentSessionId: null,
    pid: null,
    memoryMb,
    createdAt: "2026-12-13T00:00:00Z",
    lastActiveAt: "2026-12-13T00:00:00Z",
    exitCode: null,
    shared: false,
    keepAwake,
  };
}

test("isKeepAwake is true only for an explicit true (missing field = not pinned)", () => {
  assert.equal(isKeepAwake(session("a", "running", true)), true);
  assert.equal(isKeepAwake(session("b", "running", false)), false);
  assert.equal(isKeepAwake(session("c", "running", undefined)), false);
  assert.equal(isKeepAwake(null), false);
  assert.equal(isKeepAwake(undefined), false);
});

test("pinnedSessions keeps sidebar order and drops unpinned sessions", () => {
  const list = [
    session("one", "running", true),
    session("two", "idle", false),
    session("three", "sleeping", true),
    session("four", "exited", undefined),
  ];
  assert.deepEqual(
    pinnedSessions(list).map((s) => s.id),
    ["one", "three"],
  );
  assert.deepEqual(pinnedSessions([]), []);
});

test("isSessionAwake treats sleeping and exited as not holding RAM", () => {
  assert.equal(isSessionAwake({ status: "running" }), true);
  assert.equal(isSessionAwake({ status: "idle" }), true);
  assert.equal(isSessionAwake({ status: "blocked" }), true);
  assert.equal(isSessionAwake({ status: "starting" }), true);
  assert.equal(isSessionAwake({ status: "sleeping" }), false);
  assert.equal(isSessionAwake({ status: "exited" }), false);
});

test("pinnedAwakeMemoryMb sums only pinned sessions that are awake", () => {
  const list = [
    session("pinned-awake", "running", true, 300.4),
    session("pinned-idle", "idle", true, 100.3),
    session("pinned-asleep", "sleeping", true, 999),
    session("unpinned", "running", false, 500),
  ];
  assert.equal(pinnedAwakeMemoryMb(list), 401);
  assert.equal(pinnedAwakeMemoryMb([]), 0);
});

test("auto-hibernate presets end with 0 (Never) and are otherwise ascending", () => {
  assert.equal(HIBERNATE_PRESETS[HIBERNATE_PRESETS.length - 1], 0);
  const minutes = HIBERNATE_PRESETS.slice(0, -1);
  assert.ok(minutes.every((m) => m > 0));
  assert.deepEqual([...minutes].sort((a, b) => a - b), minutes);
});
