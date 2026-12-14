import { useSyncExternalStore } from "react";
import { needsAttention } from "../../lib/connectors";
import type { ConnectorInfo } from "../../lib/connectorsTypes";
import { veloxApi } from "../../lib/tauri";

/**
 * Which connectors "need attention", for the dot on the title-bar button. Fed by the hub
 * whenever it loads, by `connector-runtime` events, and by one deferred load at startup.
 * No polling.
 */
let attention = new Set<string>();
const listeners = new Set<() => void>();
let primed = false;

function emit(next: Set<string>) {
  if (next.size === attention.size && [...next].every((id) => attention.has(id))) return;
  attention = next;
  for (const l of listeners) l();
}

export function publishConnectors(list: readonly ConnectorInfo[]): void {
  emit(new Set(list.filter(needsAttention).map((c) => c.id)));
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Number of connectors needing attention (re-renders only when it changes). */
export function useConnectorsAttentionCount(): number {
  return useSyncExternalStore(subscribe, () => attention.size, () => 0);
}

/**
 * Once per app run: a load a few seconds after startup (so it never competes with the first
 * paint) and a subscription to live runtime events.
 */
export function primeConnectorsAttention(): void {
  if (primed) return;
  primed = true;
  const load = () => {
    veloxApi
      .listConnectors()
      .then((o) => publishConnectors(o.connectors))
      .catch(() => {
        // No connectors backend (or it failed): no dot.
      });
  };
  setTimeout(load, 4000);
  void veloxApi
    .onConnectorRuntime((ev) => {
      const next = new Set(attention);
      if (needsAttention({ state: ev.state, runtime: ev.runtime })) next.add(ev.id);
      else next.delete(ev.id);
      emit(next);
    })
    .catch(() => {
      // Older backends do not emit runtime events.
    });
}
