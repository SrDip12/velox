import { useCallback, useState } from "react";

/**
 * Per-session "seen" watermarks for the graph's unread badges, persisted in localStorage.
 * A session's messages count as read once you select its node or it is the session you are
 * looking at. `since` is when the graph first ran, so old history never shows up as unread.
 */
const STORAGE_KEY = "velox.graph.seen.v1";
const MAX_ENTRIES = 300;

interface SeenState {
  since: number;
  seenAt: Record<string, number>;
}

function load(): SeenState {
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SeenState>;
      if (typeof parsed.since === "number" && parsed.seenAt && typeof parsed.seenAt === "object") {
        return { since: parsed.since, seenAt: { ...parsed.seenAt } };
      }
    }
  } catch {
    // Corrupt or unavailable storage: start fresh.
  }
  const fresh = { since: now, seenAt: {} };
  save(fresh);
  return fresh;
}

function save(state: SeenState): void {
  try {
    const entries = Object.entries(state.seenAt);
    const seenAt =
      entries.length > MAX_ENTRIES
        ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_ENTRIES))
        : state.seenAt;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ since: state.since, seenAt }));
  } catch {
    // Storage full or blocked: badges just reset next time.
  }
}

export function useSeenMessages() {
  const [state, setState] = useState<SeenState>(load);

  const markSeen = useCallback((sessionId: string) => {
    setState((prev) => {
      const next = { since: prev.since, seenAt: { ...prev.seenAt, [sessionId]: Date.now() } };
      save(next);
      return next;
    });
  }, []);

  return { since: state.since, seenAt: state.seenAt, markSeen };
}
