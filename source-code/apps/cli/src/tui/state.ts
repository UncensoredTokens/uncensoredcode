import type {
  CompactionRecord,
  Message,
  MessageInterruption,
  Plan,
  RunStats,
  Session,
  UncensoredCodeEvent,
  SwarmState,
  Usage,
} from "@uncensoredcode/protocol";
import { derivePlanActivity, isPlanComplete } from "@uncensoredcode/protocol";

export type TimelineItem =
  | { kind: "user"; id: string; text: string; createdAt: string; optimistic?: boolean }
  | {
      kind: "assistant";
      id: string;
      text: string;
      reasoning: string;
      streaming: boolean;
      interrupted?: MessageInterruption;
      model?: string;
      provider?: string;
      usage?: Usage;
      runStats?: RunStats;
      createdAt: string;
    }
  | {
      kind: "tool";
      id: string;
      toolCallId: string;
      name: string;
      args: string;
      summary?: string;
      status: "running" | "done" | "error" | "cancelled";
      result?: string;
      createdAt: string;
    }
  | {
      kind: "notice";
      id: string;
      level: "info" | "success" | "warning" | "error";
      text: string;
      createdAt: string;
      ephemeral: true;
    }
  | { kind: "swarm"; id: string; swarm: SwarmState; createdAt: string }
  | { kind: "compaction"; id: string; record: CompactionRecord; createdAt: string }
  | { kind: "plan"; id: string; plan: Plan; createdAt: string }
  | {
      kind: "task_done";
      id: string;
      taskId: string;
      taskIndex: number;
      totalTasks: number;
      title: string;
      notes?: string;
      files?: string[];
      createdAt: string;
    }
  | { kind: "plan_complete"; id: string; plan: Plan; createdAt: string };

export function itemsFromSession(session: Session): TimelineItem[] {
  const items: TimelineItem[] = [];
  const messages = session.messages;
  const consumedToolMessages = new Set<number>();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === "user") {
      const text = message.content.trim().length > 0 ? message.content : message.images?.length ? "[image attached]" : "";
      items.push({ kind: "user", id: message.id, text, createdAt: message.createdAt });
      continue;
    }
    if (message.role === "assistant") {
      items.push({
        kind: "assistant",
        id: message.id,
        text: message.content,
        reasoning: message.reasoning ?? "",
        streaming: false,
        interrupted: message.interrupted,
        model: message.model,
        provider: message.providerMeta?.provider,
        usage: message.usage,
        runStats: message.runStats,
        createdAt: message.createdAt,
      });
      (message.toolCalls ?? []).forEach((call, callIndex) => {
        let result: Message | undefined;
        for (let next = index + 1; next < messages.length; next++) {
          const candidate = messages[next];
          if (candidate.role === "assistant") break;
          if (candidate.role !== "tool" || consumedToolMessages.has(next)) continue;
          if (candidate.toolCallId === call.id || candidate.toolCallId === undefined) {
            result = candidate;
            consumedToolMessages.add(next);
            break;
          }
        }
        items.push({
          kind: "tool",
          id: `tool:${message.id}:${call.id}:${callIndex}`,
          toolCallId: call.id,
          name: call.name,
          args: call.arguments,
          status: result ? (result.interrupted === "cancelled" ? "cancelled" : result.isError ? "error" : "done") : "cancelled",
          result: result?.content,
          createdAt: result?.createdAt ?? message.createdAt,
        });
      });
      continue;
    }
    if (consumedToolMessages.has(index)) continue;
    const key = message.toolCallId ?? message.id;
    items.push({
      kind: "tool",
      id: `tool:${message.id}`,
      toolCallId: key,
      name: message.toolName ?? "tool",
      args: "{}",
      status: message.interrupted === "cancelled" ? "cancelled" : message.isError ? "error" : "done",
      result: message.content,
      createdAt: message.createdAt,
    });
  }
  for (const record of session.compactions) {
    items.push({ kind: "compaction", id: `compaction:${record.id}`, record, createdAt: record.createdAt });
  }
  if (session.swarm) {
    items.push({ kind: "swarm", id: `swarm:${session.swarm.id}`, swarm: session.swarm, createdAt: session.swarm.startedAt });
  }
  if (session.plan && !isPlanComplete(session.plan)) {
    items.push({ kind: "plan", id: `plan:${session.plan.id}`, plan: session.plan, createdAt: session.plan.createdAt });
  }
  const history = Array.isArray(session.planHistory) ? session.planHistory : [];
  const plans = session.plan ? [session.plan, ...history] : history;
  for (const entry of derivePlanActivity(messages, plans)) {
    if (entry.kind === "plan_complete") {
      items.push({ kind: "plan_complete", id: entry.id, plan: entry.plan, createdAt: entry.createdAt });
    } else {
      items.push({
        kind: "task_done",
        id: entry.id,
        taskId: entry.taskId,
        taskIndex: entry.taskIndex,
        totalTasks: entry.totalTasks,
        title: entry.title,
        ...(entry.notes ? { notes: entry.notes } : {}),
        ...(entry.files ? { files: entry.files } : {}),
        createdAt: entry.createdAt,
      });
    }
  }
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ta = Date.parse(a.item.createdAt);
      const tb = Date.parse(b.item.createdAt);
      const diff = (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0);
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map((entry) => entry.item);
}

const MAX_NOTICES = 3;

function itemTimestamp(item: TimelineItem): number {
  const value = Date.parse(item.createdAt);
  return Number.isFinite(value) ? value : 0;
}

function sortTimeline(items: TimelineItem[]): TimelineItem[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const diff = itemTimestamp(left.item) - itemTimestamp(right.item);
      return diff !== 0 ? diff : left.index - right.index;
    })
    .map((entry) => entry.item);
}

export function limitNotices(items: TimelineItem[], max = MAX_NOTICES): TimelineItem[] {
  const notices = items.filter((item) => item.kind === "notice");
  if (notices.length <= max) return items;
  const drop = new Set(notices.slice(0, notices.length - max).map((item) => item.id));
  return items.filter((item) => !drop.has(item.id));
}

function latestTimestamp(items: TimelineItem[]): number {
  let latest = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    const stamp = itemTimestamp(item);
    if (stamp > latest) latest = stamp;
  }
  return latest;
}

function recentNotices(items: TimelineItem[], minStamp: number): TimelineItem[] {
  return items.filter((item) => {
    if (item.kind !== "notice") return false;
    const stamp = Date.parse(item.createdAt);
    return Number.isFinite(stamp) && stamp >= minStamp;
  });
}

export function hydrateTimeline(existing: TimelineItem[], session: Session): TimelineItem[] {
  const persisted = itemsFromSession(session);
  if (persisted.length === 0) return limitNotices(existing);
  const persistedIds = new Set(persisted.map((item) => item.id));
  const persistedToolStamps = new Map<string, number>();
  for (const item of persisted) {
    if (item.kind !== "tool") continue;
    const stamp = itemTimestamp(item);
    const current = persistedToolStamps.get(item.toolCallId);
    if (current === undefined || stamp > current) persistedToolStamps.set(item.toolCallId, stamp);
  }
  const live = existing.filter((item) => {
    if (item.kind === "notice" || persistedIds.has(item.id)) return false;
    if (item.kind === "user") {
      const local = Boolean(item.optimistic) || item.id.startsWith("local-user-");
      if (!local) return false;
      const stamp = itemTimestamp(item);
      return !persisted.some((entry) => entry.kind === "user" && entry.text === item.text && itemTimestamp(entry) >= stamp);
    }
    if (item.kind === "tool") {
      const persistedStamp = persistedToolStamps.get(item.toolCallId);
      if (persistedStamp === undefined) return true;
      if (item.status !== "running") return false;
      return persistedStamp < itemTimestamp(item);
    }
    return true;
  });
  const notices = recentNotices(existing, latestTimestamp(persisted));
  if (live.length === 0 && notices.length === 0) return persisted;
  return limitNotices(sortTimeline([...persisted, ...live, ...notices]));
}

function upsertNotice(
  items: TimelineItem[],
  id: string,
  level: "info" | "success" | "warning" | "error",
  text: string,
  createdAt: string,
): TimelineItem[] {
  const existingIndex = items.findIndex((item) => item.id === id);
  const notice: TimelineItem = { kind: "notice", id, level, text, createdAt, ephemeral: true };
  if (existingIndex !== -1) {
    const next = [...items];
    next[existingIndex] = notice;
    return next;
  }
  return [...items, notice];
}

export function makeNotice(
  level: "info" | "success" | "warning" | "error",
  text: string,
  id?: string,
  createdAt = new Date().toISOString(),
): TimelineItem {
  return {
    kind: "notice",
    id: id ?? `notice:local:${Math.random().toString(36).slice(2, 10)}`,
    level,
    text,
    createdAt,
    ephemeral: true,
  };
}

export function makeUserItem(text: string, id?: string): TimelineItem {
  return {
    kind: "user",
    id: id ?? `local-user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text,
    createdAt: new Date().toISOString(),
    optimistic: true,
  };
}

export function upsertCompaction(items: TimelineItem[], record: CompactionRecord): TimelineItem[] {
  const id = `compaction:${record.id}`;
  const existingIndex = items.findIndex((item) => item.id === id);
  const entry: TimelineItem = { kind: "compaction", id, record, createdAt: record.createdAt };
  if (existingIndex !== -1) {
    const next = [...items];
    next[existingIndex] = entry;
    return next;
  }
  return [...items, entry];
}

export function applyTimelineEvent(items: TimelineItem[], event: UncensoredCodeEvent, nowIso = new Date().toISOString()): TimelineItem[] {
  switch (event.type) {
    case "session.rewound": {
      const persisted = itemsFromSession(event.session);
      const notices = recentNotices(items, latestTimestamp(persisted));
      return notices.length > 0 ? limitNotices(sortTimeline([...persisted, ...notices])) : persisted;
    }
    case "run.started": {
      let changed = false;
      const next: TimelineItem[] = [];
      for (const item of items) {
        if (item.kind === "notice") {
          changed = true;
          continue;
        }
        if (item.kind === "user" && item.optimistic) {
          changed = true;
          next.push({ ...item, optimistic: false });
          continue;
        }
        next.push(item);
      }
      return changed ? next : items;
    }
    case "message.started": {
      const index = items.findIndex((item) => item.kind === "assistant" && item.id === event.messageId);
      if (index === -1) {
        return [
          ...items,
          {
            kind: "assistant",
            id: event.messageId,
            text: "",
            reasoning: "",
            streaming: true,
            createdAt: event.ts || nowIso,
          },
        ];
      }
      const current = items[index];
      if (current.kind !== "assistant") return items;
      const next = [...items];
      next[index] = { ...current, streaming: true };
      return next;
    }
    case "message.delta": {
      const index = items.findIndex((item) => item.kind === "assistant" && item.id === event.messageId);
      if (index === -1) {
        return [
          ...items,
          {
            kind: "assistant",
            id: event.messageId,
            text: event.delta,
            reasoning: "",
            streaming: true,
            createdAt: event.ts || nowIso,
          },
        ];
      }
      const current = items[index];
      if (current.kind !== "assistant") return items;
      const next = [...items];
      next[index] = { ...current, streaming: true, text: current.text + event.delta };
      return next;
    }
    case "reasoning.delta": {
      const index = items.findIndex((item) => item.kind === "assistant" && item.id === event.messageId);
      if (index === -1) {
        return [
          ...items,
          {
            kind: "assistant",
            id: event.messageId,
            text: "",
            reasoning: event.delta,
            streaming: true,
            createdAt: event.ts || nowIso,
          },
        ];
      }
      const current = items[index];
      if (current.kind !== "assistant") return items;
      const next = [...items];
      next[index] = { ...current, streaming: true, reasoning: current.reasoning + event.delta };
      return next;
    }
    case "message.completed": {
      const message = event.message;
      if (message.role === "assistant") {
        const index = items.findIndex((item) => item.kind === "assistant" && item.id === message.id);
        if (index === -1) {
          if (!message.content && !message.reasoning && !message.interrupted) return items;
          return [
            ...items,
            {
              kind: "assistant",
              id: message.id,
              text: message.content,
              reasoning: message.reasoning ?? "",
              streaming: false,
              interrupted: message.interrupted,
              model: message.model,
              provider: message.providerMeta?.provider,
              usage: message.usage,
              runStats: message.runStats,
              createdAt: message.createdAt || event.ts || nowIso,
            },
          ];
        }
        const current = items[index];
        if (current.kind !== "assistant") return items;
        const next = [...items];
        next[index] = {
          ...current,
          text: message.content ? message.content : current.text,
          reasoning: message.reasoning !== undefined && message.reasoning !== "" ? message.reasoning : current.reasoning,
          streaming: false,
          interrupted: message.interrupted ?? current.interrupted,
          model: message.model ?? current.model,
          provider: message.providerMeta?.provider ?? current.provider,
          usage: message.usage ?? current.usage,
          runStats: message.runStats ?? current.runStats,
        };
        return next;
      }
      if (message.role === "tool") {
        const key = message.toolCallId ?? message.id;
        const status = message.interrupted === "cancelled" ? "cancelled" : message.isError ? "error" : "done";
        const runningIndex = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === key && item.status === "running");
        if (runningIndex !== -1) {
          const current = items[runningIndex];
          if (current.kind !== "tool") return items;
          const next = [...items];
          next[runningIndex] = {
            ...current,
            name: message.toolName ?? current.name,
            status,
            result: message.content,
          };
          return next;
        }
        const lastIndex = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === key);
        if (lastIndex !== -1) {
          const current = items[lastIndex];
          if (current.kind === "tool" && current.result === message.content && current.status === status) return items;
        }
        return [
          ...items,
          {
            kind: "tool",
            id: `tool:${key}:${message.id}`,
            toolCallId: key,
            name: message.toolName ?? "tool",
            args: "",
            status,
            result: message.content,
            createdAt: message.createdAt || event.ts || nowIso,
          },
        ];
      }
      const existingIndex = items.findIndex((item) => item.kind === "user" && item.id === message.id);
      if (existingIndex !== -1) {
        const current = items[existingIndex];
        if (current.kind !== "user") return items;
        const next = [...items];
        next[existingIndex] = { ...current, text: message.content || current.text, createdAt: message.createdAt || current.createdAt, optimistic: false };
        return next;
      }
      const optimisticIndex = items.findIndex(
        (item) => item.kind === "user" && item.optimistic === true && item.text === message.content,
      );
      if (optimisticIndex !== -1) {
        const current = items[optimisticIndex];
        if (current.kind !== "user") return items;
        const next = [...items];
        next[optimisticIndex] = { ...current, id: message.id, createdAt: message.createdAt || current.createdAt, optimistic: false };
        return next;
      }
      return [...items, { kind: "user", id: message.id, text: message.content, createdAt: message.createdAt || event.ts || nowIso }];
    }
    case "tool.started": {
      const index = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === event.toolCallId && item.status === "running");
      if (index === -1) {
        return [
          ...items,
          {
            kind: "tool",
            id: `tool:${event.toolCallId}:${event.id}`,
            toolCallId: event.toolCallId,
            name: event.name,
            args: event.arguments,
            summary: event.summary,
            status: "running",
            createdAt: event.ts || nowIso,
          },
        ];
      }
      const current = items[index];
      if (current.kind !== "tool") return items;
      const next = [...items];
      next[index] = {
        ...current,
        name: event.name,
        args: event.arguments,
        summary: event.summary ?? current.summary,
        status: "running",
        result: undefined,
      };
      return next;
    }
    case "tool.delta": {
      const runningIndex = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === event.toolCallId && item.status === "running");
      if (runningIndex === -1) return items;
      const current = items[runningIndex];
      if (current.kind !== "tool") return items;
      const result = `${current.result ?? ""}${event.delta}`;
      const next = [...items];
      next[runningIndex] = { ...current, result: result.length > 24000 ? result.slice(-24000) : result };
      return next;
    }
    case "tool.completed": {
      const status = event.interrupted === "cancelled" ? "cancelled" : event.isError ? "error" : "done";
      const runningIndex = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === event.toolCallId && item.status === "running");
      if (runningIndex !== -1) {
        const current = items[runningIndex];
        if (current.kind !== "tool") return items;
        const next = [...items];
        next[runningIndex] = {
          ...current,
          name: event.name || current.name,
          status,
          result: event.result,
        };
        return next;
      }
      const lastIndex = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === event.toolCallId);
      if (lastIndex !== -1) {
        const current = items[lastIndex];
        if (current.kind === "tool" && current.result === event.result && current.status === status) return items;
      }
      return [
        ...items,
        {
          kind: "tool",
          id: `tool:${event.toolCallId}:${event.id}`,
          toolCallId: event.toolCallId,
          name: event.name,
          args: "",
          status,
          result: event.result,
          createdAt: event.ts || nowIso,
        },
      ];
    }
    case "notice": {
      return limitNotices(upsertNotice(items, `notice:${event.id}`, event.level, event.message, event.ts || nowIso));
    }
    case "error": {
      const text = event.code ? `${event.message} (${event.code})` : event.message;
      return limitNotices(upsertNotice(items, `notice:${event.id}`, "error", text, event.ts || nowIso));
    }
    case "compaction.completed": {
      return upsertCompaction(items, event.compaction);
    }
    case "plan.cleared": {
      const rest = items.filter((item) => item.kind !== "plan" && !(item.kind === "plan_complete" && item.plan.id === event.plan.id));
      const entry: TimelineItem = {
        kind: "plan_complete",
        id: `plan-complete:${event.plan.id}`,
        plan: event.plan,
        createdAt: event.ts || nowIso,
      };
      return sortTimeline([...rest, entry]);
    }
    case "run.completed": {
      if (!event.messageId || !event.stats) return items;
      const index = items.findIndex((item) => item.kind === "assistant" && item.id === event.messageId);
      if (index === -1) return items;
      const current = items[index];
      if (current.kind !== "assistant") return items;
      const next = [...items];
      next[index] = { ...current, runStats: event.stats };
      return next;
    }
    case "plan.updated": {
      if (isPlanComplete(event.plan)) return items.filter((item) => item.kind !== "plan");
      const id = `plan:${event.plan.id}`;
      const index = items.findIndex((item) => item.id === id);
      const entry: TimelineItem = { kind: "plan", id, plan: event.plan, createdAt: event.plan.createdAt || event.ts || nowIso };
      if (index === -1) {
        // Insert at the plan's chronological position rather than always appending.
        const stamp = Date.parse(entry.createdAt);
        const insertAt = items.findIndex((item) => {
          if (item.kind === "notice") return false;
          const t = Date.parse(item.createdAt);
          return Number.isFinite(stamp) && Number.isFinite(t) && t > stamp;
        });
        if (insertAt === -1) return [...items, entry];
        const next = [...items];
        next.splice(insertAt, 0, entry);
        return next;
      }
      const next = [...items];
      next[index] = entry;
      return next;
    }
    case "swarm.updated": {
      const index = items.findIndex((item) => item.kind === "swarm");
      const entry: TimelineItem = {
        kind: "swarm",
        id: `swarm:${event.swarm.id}`,
        swarm: event.swarm,
        createdAt: event.swarm.startedAt || event.ts || nowIso,
      };
      if (index === -1) return [...items, entry];
      const next = [...items];
      next[index] = entry;
      return next;
    }
    default:
      return items;
  }
}

export function visiblePlan(session: Session): Plan | undefined {
  if (session.plan && !isPlanComplete(session.plan)) return session.plan;
  const history = Array.isArray(session.planHistory) ? session.planHistory : [];
  return history.length > 0 ? history[history.length - 1] : undefined;
}

export function activeToolCount(items: TimelineItem[]): number {
  let count = 0;
  for (const item of items) {
    if (item.kind === "tool" && item.status === "running") count += 1;
  }
  return count;
}
