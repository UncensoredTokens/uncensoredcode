import type {
  CompactionRecord,
  Message,
  MessageInterruption,
  Plan,
  Session,
  UncensoredCodeEvent,
  SwarmState,
  Usage,
} from "@uncensoredcode/protocol";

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
  | { kind: "plan"; id: string; plan: Plan; createdAt: string };

export function itemsFromSession(session: Session): TimelineItem[] {
  const items: TimelineItem[] = [];
  const messages = session.messages;
  const consumedToolMessages = new Set<number>();
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === "user") {
      items.push({ kind: "user", id: message.id, text: message.content, createdAt: message.createdAt });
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
          createdAt: message.createdAt,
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
  if (session.plan) {
    items.push({ kind: "plan", id: `plan:${session.plan.id}`, plan: session.plan, createdAt: session.plan.createdAt });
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

export function hydrateTimeline(existing: TimelineItem[], session: Session): TimelineItem[] {
  const persisted = itemsFromSession(session);
  const notices = existing.filter((item) => item.kind === "notice");
  const hasLiveContent = existing.some((item) => item.kind !== "notice");
  if (persisted.length === 0 && hasLiveContent) return existing;
  if (notices.length === 0) return persisted;
  return [...persisted, ...notices];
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
      const notices = items.filter((item) => item.kind === "notice");
      const persisted = itemsFromSession(event.session);
      return notices.length > 0 ? [...persisted, ...notices] : persisted;
    }
    case "run.started": {
      let changed = false;
      const next = items.map((item) => {
        if (item.kind === "user" && item.optimistic) {
          changed = true;
          return { ...item, optimistic: false };
        }
        return item;
      });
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
      return upsertNotice(items, `notice:${event.id}`, event.level, event.message, event.ts || nowIso);
    }
    case "error": {
      const text = event.code ? `${event.message} (${event.code})` : event.message;
      return upsertNotice(items, `notice:${event.id}`, "error", text, event.ts || nowIso);
    }
    case "compaction.completed": {
      return upsertCompaction(items, event.compaction);
    }
    case "plan.updated": {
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

export function activeToolCount(items: TimelineItem[]): number {
  let count = 0;
  for (const item of items) {
    if (item.kind === "tool" && item.status === "running") count += 1;
  }
  return count;
}
