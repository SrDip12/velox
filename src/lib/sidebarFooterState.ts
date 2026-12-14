import type { LocalMessageEvent } from "../types/ipc";

export type LocalMessagesSummaryTone = "danger" | "warning" | "success";

export interface LocalMessagesSummary {
  total: number;
  queued: number;
  failed: number;
  tone: LocalMessagesSummaryTone;
}

/** Summarizes inter-session traffic for the collapsible single-line sidebar footer pill. */
export function summarizeLocalMessages(
  messages: readonly Pick<LocalMessageEvent, "status">[],
): LocalMessagesSummary {
  let queued = 0;
  let failed = 0;
  for (const msg of messages) {
    if (msg.status === "queued") queued += 1;
    else if (msg.status === "failed") failed += 1;
  }
  const tone: LocalMessagesSummaryTone =
    failed > 0 ? "danger" : queued > 0 ? "warning" : "success";
  return { total: messages.length, queued, failed, tone };
}
