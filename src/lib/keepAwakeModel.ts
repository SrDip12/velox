// == Lane S == Pure helpers for "always awake" sessions (no Tauri imports, unit-tested).
import type { SessionRecord } from "../types/ipc";

/** Auto-hibernate choices in Settings, in minutes; 0 means "Never" and goes last. */
export const HIBERNATE_PRESETS: readonly number[] = [10, 20, 30, 60, 0];

export function isKeepAwake(session: Pick<SessionRecord, "keepAwake"> | null | undefined): boolean {
  return session?.keepAwake === true;
}

/** Sessions pinned as always awake, in sidebar order. */
export function pinnedSessions(sessions: readonly SessionRecord[]): SessionRecord[] {
  return sessions.filter((s) => isKeepAwake(s));
}

/** Whether a session currently holds a live process (and so RAM). */
export function isSessionAwake(session: Pick<SessionRecord, "status">): boolean {
  return session.status !== "sleeping" && session.status !== "exited";
}

/** RAM held right now by the pinned sessions that are awake (MB, rounded). */
export function pinnedAwakeMemoryMb(sessions: readonly SessionRecord[]): number {
  let total = 0;
  for (const s of sessions) {
    if (isKeepAwake(s) && isSessionAwake(s)) total += s.memoryMb;
  }
  return Math.round(total);
}
