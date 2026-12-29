import type { CompactionSummary, Message, Plan, ToolCall } from "@uncensoredcode/protocol";
import type { ChatTool } from "@uncensoredcode/providers";
import { extractJson, toStringArray, truncateText } from "./util";

export interface TokenizableMessage {
  role: string;
  content: string;
  toolCalls?: ToolCall[];
}

export function estimateContextTokens(messages: TokenizableMessage[], tools: ChatTool[]): number {
  let tokens = 16;
  for (const message of messages) {
    tokens += 6;
    tokens += Math.ceil((message.content?.length ?? 0) / 4);
    if (message.toolCalls && message.toolCalls.length > 0) {
      tokens += Math.ceil(JSON.stringify(message.toolCalls.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments }))).length / 4);
    }
  }
  if (tools.length > 0) tokens += 8 + Math.ceil(JSON.stringify(tools).length / 4);
  return tokens;
}

export const COMPACTION_TAIL_MESSAGES = 4;

export function computeCompactionCut(messages: Message[]): number {
  const length = messages.length;
  if (length < 2) return 0;
  let start = length <= COMPACTION_TAIL_MESSAGES ? 1 : length - COMPACTION_TAIL_MESSAGES;
  let lastUser = -1;
  for (let i = length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUser = i;
      break;
    }
  }
  if (lastUser >= 0 && lastUser < start) start = lastUser;
  if (start <= 0) return 0;
  let adjusted = start;
  while (adjusted < length && messages[adjusted].role === "tool") adjusted += 1;
  if (adjusted >= length) return 0;
  return adjusted;
}

export function emptySummary(goal = "Continue the session"): CompactionSummary {
  return {
    goal,
    constraints: [],
    decisions: [],
    files: [],
    changes: [],
    tests: [],
    openTasks: [],
    keyFacts: [],
  };
}

export function parseCompactionSummary(text: string): CompactionSummary | undefined {
  const raw = extractJson(text);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const known = ["goal", "constraints", "decisions", "files", "changes", "tests", "openTasks", "keyFacts", "open_tasks", "key_facts"];
  if (!known.some((key) => key in obj)) return undefined;
  const goal = typeof obj.goal === "string" && obj.goal.trim() ? truncateText(obj.goal.trim(), 300) : "";
  return {
    goal,
    constraints: toStringArray(obj.constraints).slice(0, 20),
    decisions: toStringArray(obj.decisions).slice(0, 20),
    files: toStringArray(obj.files).slice(0, 40),
    changes: toStringArray(obj.changes).slice(0, 30),
    tests: toStringArray(obj.tests).slice(0, 20),
    openTasks: toStringArray(obj.openTasks ?? obj.open_tasks).slice(0, 20),
    keyFacts: toStringArray(obj.keyFacts ?? obj.key_facts).slice(0, 30),
  };
}

export function mergeCompactionSummaries(primary: CompactionSummary | undefined, fallback: CompactionSummary): CompactionSummary {
  if (!primary) return fallback;
  const pick = (a: string[], b: string[]) => (a.length > 0 ? a : b);
  return {
    goal: primary.goal || fallback.goal,
    constraints: pick(primary.constraints, fallback.constraints),
    decisions: pick(primary.decisions, fallback.decisions),
    files: pick(primary.files, fallback.files),
    changes: pick(primary.changes, fallback.changes),
    tests: pick(primary.tests, fallback.tests),
    openTasks: pick(primary.openTasks, fallback.openTasks),
    keyFacts: pick(primary.keyFacts, fallback.keyFacts),
  };
}

function firstLine(text: string, max: number): string {
  return truncateText(text.replace(/\s+/g, " ").trim(), max);
}

function parseArguments(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    void 0;
  }
  return undefined;
}

const TEST_COMMAND_PATTERN = /\b(test|tests|vitest|jest|pytest|typecheck|lint|check|build)\b/i;

export function fallbackCompactionSummary(prefix: Message[], plan: Plan | undefined, _pinnedFacts: string[]): CompactionSummary {
  const userTexts = prefix
    .filter((message) => message.role === "user" && message.content && !message.content.startsWith("[UNCENSOREDCODE_"))
    .map((message) => message.content);
  const goal = userTexts.length > 0 ? firstLine(userTexts[0], 200) : plan?.goal ?? "Continue the session";
  const constraints: string[] = [];
  for (const text of userTexts.slice(1, 5)) {
    const cleaned = firstLine(text, 160);
    if (cleaned && !constraints.includes(cleaned)) constraints.push(cleaned);
  }
  const decisions: string[] = [];
  for (const message of prefix) {
    if (message.role !== "assistant") continue;
    const text = (message.content ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const line = truncateText(text, 180);
    if (!decisions.includes(line)) decisions.push(line);
    if (decisions.length >= 6) break;
  }
  const toolResults = new Map<string, Message>();
  for (const message of prefix) {
    if (message.role === "tool" && message.toolCallId) toolResults.set(message.toolCallId, message);
  }
  const files: string[] = [];
  const changes: string[] = [];
  const tests: string[] = [];
  const addUnique = (list: string[], value: string, cap: number) => {
    if (value && !list.includes(value) && list.length < cap) list.push(value);
  };
  for (const message of prefix) {
    if (message.role !== "assistant" || !message.toolCalls) continue;
    for (const call of message.toolCalls) {
      const args = parseArguments(call.arguments);
      if (!args) continue;
      if (call.name === "read" || call.name === "write" || call.name === "edit") {
        if (typeof args.path === "string" && args.path.trim()) addUnique(files, args.path.trim(), 30);
        if (call.name === "write") addUnique(changes, `Wrote ${String(args.path)}`, 20);
        if (call.name === "edit") addUnique(changes, `Edited ${String(args.path)}`, 20);
      } else if (call.name === "bash" && typeof args.command === "string" && TEST_COMMAND_PATTERN.test(args.command)) {
        const result = toolResults.get(call.id);
        const status = result ? (result.isError ? "failed" : "passed") : "result unknown";
        addUnique(tests, `${firstLine(args.command, 100)} (${status})`, 10);
      }
    }
  }
  if (plan) {
    for (const task of plan.tasks) {
      for (const file of task.files ?? []) addUnique(files, file, 30);
    }
  }
  const openTasks = plan ? plan.tasks.filter((task) => task.status !== "done" && task.status !== "cancelled").map((task) => `${task.id}: ${task.title} (${task.status})`) : [];
  const keyFacts: string[] = [`${prefix.length} earlier messages were summarized.`];
  for (const message of prefix) {
    if (message.role === "tool" && message.isError) {
      addUnique(keyFacts, `${message.toolName ?? "tool"} error: ${firstLine(message.content ?? "", 140)}`, 8);
    }
  }
  if (plan?.goal) addUnique(keyFacts, `Plan goal: ${plan.goal}`, 12);
  return { goal, constraints, decisions, files, changes, tests, openTasks, keyFacts };
}
