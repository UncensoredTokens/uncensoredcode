import type { Message, ModelInfo, Session, SessionSummary } from "@uncensoredcode/protocol";
import { clamp } from "./format";

export interface ContextEstimate {
  usedTokens: number;
  windowTokens: number;
  percent: number;
  remainingTokens: number;
  estimated: boolean;
}

// Matches the engine's FALLBACK_CONTEXT_WINDOW when a model's catalog entry has no context window.
export const DEFAULT_CONTEXT_WINDOW = 128_000;

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function estimateMessageTokens(messages: Message[]): number {
  let total = 0;
  for (const message of messages) {
    total += 8 + estimateTokensFromText(message.content) + estimateTokensFromText(message.reasoning ?? "");
    if (message.toolCalls) {
      for (const call of message.toolCalls) total += 12 + estimateTokensFromText(call.arguments);
    }
  }
  return total;
}

export function contextWindowFor(
  modelInfo: Record<string, { models: ModelInfo[] }>,
  providerId?: string | null,
  modelId?: string | null,
): number {
  if (!providerId || !modelId) return DEFAULT_CONTEXT_WINDOW;
  const list = modelInfo[providerId]?.models ?? [];
  const found = list.find((model) => model.id === modelId);
  return found?.contextWindow && found.contextWindow > 0 ? found.contextWindow : DEFAULT_CONTEXT_WINDOW;
}

/**
 * Current context-window occupancy. The engine tracks `contextTokens` as the size of
 * the latest request + its response; `session.usage` is lifetime billed usage and must
 * never be used here (it grows with every tool step and every run).
 */
export function estimateContext(session: Session | SessionSummary | null, windowTokens: number): ContextEstimate {
  const window = windowTokens > 0 ? windowTokens : DEFAULT_CONTEXT_WINDOW;
  const tracked = typeof session?.contextTokens === "number" && session.contextTokens > 0 ? session.contextTokens : 0;
  let used = tracked;
  let estimated = false;

  // Legacy sessions (or data saved before the engine tracked context) fall back to a transcript estimate.
  if (tracked === 0 && session && "messages" in session) {
    const full = session as Session;
    used = estimateMessageTokens(full.messages) + 900;
    estimated = true;
  }

  const percent = clamp(used / window, 0, 1);
  return {
    usedTokens: Math.round(used),
    windowTokens: window,
    percent,
    remainingTokens: Math.max(0, Math.round(window - used)),
    estimated,
  };
}

export function swarmProgress(swarm: { workers: { status: string }[] }): { done: number; total: number; running: number; failed: number } {
  let done = 0;
  let running = 0;
  let failed = 0;
  for (const worker of swarm.workers) {
    if (worker.status === "done") done++;
    else if (worker.status === "running") running++;
    else if (worker.status === "failed" || worker.status === "conflict" || worker.status === "blocked") failed++;
  }
  return { done, total: swarm.workers.length, running, failed };
}
