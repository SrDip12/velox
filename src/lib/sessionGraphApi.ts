/**
 * Lane U graph orchestration IPC wrappers: direct local session messaging and
 * worker spawning (reusing Velox's `send_local_message` and `session_spawn` / SpawnInbox).
 * Falls back to registered dev mock handlers when running outside Tauri (`pnpm dev`).
 */
import { invoke } from "@tauri-apps/api/core";
import type { LocalMessageStatus } from "../types/ipc";

export interface SendLocalSessionMessageParams {
  toSessionId: string;
  text: string;
  fromSessionId?: string | null;
}

export interface LocalMessageReceipt {
  messageId: string;
  fromSessionId: string | null;
  fromTitle: string;
  toSessionId: string;
  toTitle: string;
  status: LocalMessageStatus;
  wokeUp: boolean;
  detail?: string | null;
}

export interface SpawnGraphWorkerParams {
  leaderSessionId: string;
  task: string;
  preset?: string | null;
  branch?: string | null;
  title?: string | null;
}

export interface SpawnGraphWorkerResult {
  requestId: string;
  status: string;
  sessionId?: string | null;
  title: string;
  branch: string;
  worktreePath?: string | null;
}

export interface GraphMockOrchestrationHandlers {
  sendLocalSessionMessage: (
    params: SendLocalSessionMessageParams,
  ) => Promise<LocalMessageReceipt>;
  spawnGraphWorker: (params: SpawnGraphWorkerParams) => Promise<SpawnGraphWorkerResult>;
}

let mockHandlers: GraphMockOrchestrationHandlers | null = null;

/** Called by `createMockSessionGraph` in browser dev mode so the graph works without Tauri. */
export function registerGraphMockOrchestration(handlers: GraphMockOrchestrationHandlers): void {
  mockHandlers = handlers;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function sendLocalSessionMessage(
  params: SendLocalSessionMessageParams,
): Promise<LocalMessageReceipt> {
  if (!isTauriRuntime()) {
    if (mockHandlers) return mockHandlers.sendLocalSessionMessage(params);
    throw new Error("Messaging unavailable outside Velox runtime");
  }
  return invoke<LocalMessageReceipt>("send_local_session_message", {
    toSessionId: params.toSessionId,
    text: params.text,
    fromSessionId: params.fromSessionId ?? null,
  });
}

export async function spawnGraphWorker(
  params: SpawnGraphWorkerParams,
): Promise<SpawnGraphWorkerResult> {
  if (!isTauriRuntime()) {
    if (mockHandlers) return mockHandlers.spawnGraphWorker(params);
    throw new Error("Worker spawn unavailable outside Velox runtime");
  }
  return invoke<SpawnGraphWorkerResult>("spawn_graph_worker", {
    leaderSessionId: params.leaderSessionId,
    task: params.task,
    preset: params.preset ?? null,
    branch: params.branch ?? null,
    title: params.title ?? null,
  });
}
