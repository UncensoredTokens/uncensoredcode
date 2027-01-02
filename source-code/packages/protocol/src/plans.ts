import { isPlanComplete, type Message, type Plan, type PlanTask } from "./index";

export const PLAN_HISTORY_LIMIT = 20;

export interface PlanTaskDoneEntry {
  kind: "task_done";
  id: string;
  toolCallId: string;
  messageId: string;
  planId?: string;
  taskId: string;
  taskIndex: number;
  totalTasks: number;
  title: string;
  notes?: string;
  files?: string[];
  createdAt: string;
}

export interface PlanCompleteEntry {
  kind: "plan_complete";
  id: string;
  toolCallId: string;
  messageId: string;
  planId: string;
  plan: Plan;
  createdAt: string;
}

export type PlanActivityEntry = PlanTaskDoneEntry | PlanCompleteEntry;

export function appendPlanHistory(history: Plan[] | null | undefined, plan: Plan): Plan[] {
  const list = (Array.isArray(history) ? history : []).filter((item) => item && item.id !== plan.id);
  list.push(plan);
  return list.slice(-PLAN_HISTORY_LIMIT);
}

function parseArguments(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
  return undefined;
}

function parseDoneResult(content: string, taskId: string): string | undefined {
  if (typeof content !== "string") return undefined;
  const prefix = `Task ${taskId} "`;
  if (!content.startsWith(prefix)) return undefined;
  const end = content.indexOf('" -> ', prefix.length);
  if (end === -1) return undefined;
  if (!content.startsWith("done.", end + 5)) return undefined;
  return content.slice(prefix.length, end).trim();
}

function planCreatedStamp(plan: Plan): number {
  return Date.parse(typeof plan.createdAt === "string" ? plan.createdAt : "");
}

function normalizePlans(plans: Plan[]): Plan[] {
  const seen = new Set<string>();
  const out: Array<{ plan: Plan; order: number }> = [];
  let order = 0;
  for (const plan of Array.isArray(plans) ? plans : []) {
    if (!plan || typeof plan.id !== "string" || seen.has(plan.id) || !Array.isArray(plan.tasks)) continue;
    seen.add(plan.id);
    out.push({ plan, order: order++ });
  }
  return out
    .map((entry) => ({ ...entry, stamp: planCreatedStamp(entry.plan) }))
    .sort((left, right) => {
      const ls = Number.isFinite(left.stamp) ? left.stamp : 0;
      const rs = Number.isFinite(right.stamp) ? right.stamp : 0;
      return ls !== rs ? ls - rs : left.order - right.order;
    })
    .map((entry) => entry.plan);
}

function choosePlan(plans: Plan[], messageStamp: number, taskId: string): Plan | undefined {
  const candidates = plans.filter((plan) => {
    const start = planCreatedStamp(plan);
    if (!Number.isFinite(messageStamp) || !Number.isFinite(start)) return true;
    return start <= messageStamp;
  });
  for (let index = candidates.length - 1; index >= 0; index--) {
    const plan = candidates[index];
    if (plan.tasks.some((task) => task && typeof task.id === "string" && task.id === taskId)) return plan;
  }
  return undefined;
}

export function derivePlanActivity(messages: Message[], plans: Plan[]): PlanActivityEntry[] {
  const orderedPlans = normalizePlans(plans);
  if (orderedPlans.length === 0) return [];
  const exactResults = new Map<string, Message>();
  for (const message of messages) {
    if (message.role !== "tool" || !message.toolCallId) continue;
    if (!exactResults.has(message.toolCallId)) exactResults.set(message.toolCallId, message);
  }
  const usedLoose = new Set<string>();
  const seenTasks = new Set<string>();
  const raw: Array<{
    messageId: string;
    toolCallId: string;
    plan?: Plan;
    taskId: string;
    resultTitle: string;
    notes?: string;
    result: Message;
  }> = [];
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex];
    if (message.role !== "assistant" || !message.toolCalls?.length) continue;
    for (const call of message.toolCalls) {
      if (call.name !== "update_task") continue;
      const args = parseArguments(call.arguments);
      if (!args) continue;
      const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
      if (!taskId || args.status !== "done") continue;
      let result = exactResults.get(call.id);
      if (!result) {
        for (let resultIndex = messageIndex + 1; resultIndex < messages.length; resultIndex++) {
          const candidate = messages[resultIndex];
          if (candidate.role !== "tool") break;
          if (candidate.toolCallId || usedLoose.has(candidate.id)) continue;
          if (parseDoneResult(candidate.content, taskId) === undefined) continue;
          usedLoose.add(candidate.id);
          result = candidate;
          break;
        }
      }
      if (!result || result.isError || result.interrupted === "cancelled") continue;
      const resultTitle = parseDoneResult(result.content, taskId);
      if (resultTitle === undefined) continue;
      const messageStamp = Date.parse(typeof message.createdAt === "string" ? message.createdAt : "");
      const plan = choosePlan(orderedPlans, messageStamp, taskId);
      const taskKey = plan ? `${plan.id}:${taskId}` : `call:${call.id}`;
      if (seenTasks.has(taskKey)) continue;
      seenTasks.add(taskKey);
      const notes = typeof args.notes === "string" && args.notes.trim() ? args.notes.trim() : undefined;
      raw.push({ messageId: message.id, toolCallId: call.id, plan, taskId, resultTitle, notes, result });
    }
  }
  const lastDoneByPlan = new Map<string, number>();
  raw.forEach((entry, index) => {
    if (entry.plan && isPlanComplete(entry.plan)) lastDoneByPlan.set(entry.plan.id, index);
  });
  const entries: PlanActivityEntry[] = [];
  raw.forEach((entry, index) => {
    const createdAt = entry.result.createdAt || "";
    const plan = entry.plan;
    if (plan && isPlanComplete(plan) && lastDoneByPlan.get(plan.id) === index) {
      entries.push({
        kind: "plan_complete",
        id: `plan-complete:${plan.id}`,
        toolCallId: entry.toolCallId,
        messageId: entry.messageId,
        planId: plan.id,
        plan,
        createdAt,
      });
      return;
    }
    const task: PlanTask | undefined = plan?.tasks.find((item) => item && item.id === entry.taskId);
    const taskIndex = plan && task ? plan.tasks.indexOf(task) : -1;
    const taskTitle = typeof task?.title === "string" ? task.title.trim() : "";
    const title = taskTitle || entry.resultTitle || entry.taskId;
    const taskNotes = typeof task?.notes === "string" && task.notes.trim() ? task.notes.trim() : undefined;
    const notes = entry.notes ?? taskNotes;
    const taskFiles = Array.isArray(task?.files) ? task.files.filter((file): file is string => typeof file === "string") : [];
    const files = taskFiles.length > 0 ? taskFiles : undefined;
    entries.push({
      kind: "task_done",
      id: `task-done:${entry.toolCallId}`,
      toolCallId: entry.toolCallId,
      messageId: entry.messageId,
      planId: plan?.id,
      taskId: entry.taskId,
      taskIndex,
      totalTasks: plan?.tasks.length ?? 0,
      title,
      ...(notes ? { notes } : {}),
      ...(files ? { files } : {}),
      createdAt,
    });
  });
  return entries;
}
