// == Lane S == "Always awake" toggle shared by the sidebar row, context menu, palette and settings.
// The result is broadcast to `useSessions` (and errors to its banner), so none of those surfaces
// needs a callback threaded through the sidebar. In Tauri the backend also emits
// `session-updated`; upserting the same record twice is harmless.
import { t } from "../i18n";
import type { SessionRecord } from "../types/ipc";
import { getErrorMessage } from "./errors";
import { veloxApi } from "./tauri";

export type KeepAwakeEvent = { session: SessionRecord } | { error: string };

const listeners = new Set<(ev: KeepAwakeEvent) => void>();

export function onKeepAwakeEvent(cb: (ev: KeepAwakeEvent) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function emit(ev: KeepAwakeEvent) {
  for (const cb of listeners) cb(ev);
}

/** Pins (or unpins) a session as always awake. Never throws: failures go to the error banner. */
export async function setKeepAwake(sessionId: string, keepAwake: boolean): Promise<void> {
  try {
    const session = await veloxApi.setSessionKeepAwake(sessionId, keepAwake);
    emit({ session });
  } catch (err) {
    emit({ error: t("keepAwake.error", { error: getErrorMessage(err, "?") }) });
  }
}
