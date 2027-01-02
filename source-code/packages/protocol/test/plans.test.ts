import { describe, expect, test } from "bun:test";
import { PLAN_HISTORY_LIMIT, appendPlanHistory, derivePlanActivity } from "../src/plans";
import type { Message, Plan } from "../src/index";

function plan(id: string, createdAt: string, statuses: Array<"pending" | "in_progress" | "done">): Plan {
  return {
    id,
    goal: `Goal ${id}`,
    summary: `Summary ${id}`,
    tasks: statuses.map((status, index) => ({
      id: `t${index + 1}`,
      title: `Task ${index + 1} of ${id}`,
      description: `Description ${index + 1}`,
      status,
      ...(index === 0 ? { files: ["src/a.ts"] } : {}),
    })),
    risks: [],
    createdAt,
    updatedAt: createdAt,
  };
}

function assistant(id: string, createdAt: string, calls: Array<{ id: string; taskId: string; status: string; notes?: string }>): Message {
  return {
    id,
    role: "assistant",
    content: "",
    createdAt,
    toolCalls: calls.map((call) => ({
      id: call.id,
      name: "update_task",
      arguments: JSON.stringify({ taskId: call.taskId, status: call.status, ...(call.notes ? { notes: call.notes } : {}) }),
    })),
  };
}

function toolResult(id: string, toolCallId: string, content: string, createdAt: string, extra: Partial<Message> = {}): Message {
  return { id, role: "tool", toolCallId, toolName: "update_task", content, createdAt, ...extra };
}

describe("derivePlanActivity", () => {
  test("emits a row for each successful done task and a completion entry for the final task", () => {
    const completed = plan("p1", "2026-01-01T00:00:00.000Z", ["done", "done"]);
    const messages: Message[] = [
      assistant("a1", "2026-01-01T00:00:05.000Z", [{ id: "c1", taskId: "t1", status: "done", notes: "Verified" }]),
      toolResult("r1", "c1", 'Task t1 "Task 1 of p1" -> done.', "2026-01-01T00:00:06.000Z"),
      assistant("a2", "2026-01-01T00:00:10.000Z", [{ id: "c2", taskId: "t2", status: "done" }]),
      toolResult("r2", "c2", 'Task t2 "Task 2 of p1" -> done.', "2026-01-01T00:00:11.000Z"),
    ];
    const entries = derivePlanActivity(messages, [completed]);
    expect(entries).toHaveLength(2);
    const [first, final] = entries;
    expect(first.kind).toBe("task_done");
    if (first.kind !== "task_done") throw new Error("expected task_done");
    expect(first.taskIndex).toBe(0);
    expect(first.totalTasks).toBe(2);
    expect(first.title).toBe("Task 1 of p1");
    expect(first.notes).toBe("Verified");
    expect(first.files).toEqual(["src/a.ts"]);
    expect(final.kind).toBe("plan_complete");
    if (final.kind !== "plan_complete") throw new Error("expected plan_complete");
    expect(final.id).toBe("plan-complete:p1");
    expect(final.plan.tasks).toHaveLength(2);
  });

  test("keeps rows for a running plan and ignores non-done, failed, cancelled, and unrelated updates", () => {
    const active = plan("p2", "2026-01-01T00:00:00.000Z", ["done", "in_progress"]);
    const messages: Message[] = [
      assistant("a1", "2026-01-01T00:00:05.000Z", [
        { id: "c1", taskId: "t1", status: "in_progress" },
        { id: "c2", taskId: "t1", status: "done" },
        { id: "c3", taskId: "t2", status: "done" },
      ]),
      toolResult("r1", "c1", 'Task t1 "Task 1 of p2" -> in_progress.', "2026-01-01T00:00:06.000Z"),
      toolResult("r2", "c2", 'Task t1 "Task 1 of p2" -> done.', "2026-01-01T00:00:07.000Z"),
      toolResult("r3", "c3", "update_task failed: nope", "2026-01-01T00:00:08.000Z", { isError: true }),
      assistant("a2", "2026-01-01T00:00:12.000Z", [{ id: "c4", taskId: "t2", status: "done" }]),
      toolResult("r4", "c4", 'Task t2 "Task 2 of p2" -> done.', "2026-01-01T00:00:13.000Z", { interrupted: "cancelled" }),
      { id: "a3", role: "assistant", content: "", createdAt: "2026-01-01T00:00:14.000Z", toolCalls: [{ id: "c5", name: "submit_plan", arguments: "{}" }] },
    ];
    const entries = derivePlanActivity(messages, [active]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind).toBe("task_done");
    if (entries[0]?.kind === "task_done") {
      expect(entries[0].taskId).toBe("t1");
      expect(entries[0].taskIndex).toBe(0);
      expect(entries[0].notes).toBeUndefined();
    }
  });

  test("associates update_task calls with the plan that existed at that point in the session", () => {
    const first = plan("old", "2026-01-01T00:00:00.000Z", ["done"]);
    const second = plan("new", "2026-01-01T00:01:00.000Z", ["done"]);
    const messages: Message[] = [
      assistant("a1", "2026-01-01T00:00:10.000Z", [{ id: "c1", taskId: "t1", status: "done" }]),
      toolResult("r1", "c1", 'Task t1 "Task 1 of old" -> done.', "2026-01-01T00:00:11.000Z"),
      assistant("a2", "2026-01-01T00:01:10.000Z", [{ id: "c2", taskId: "t1", status: "done" }]),
      toolResult("r2", "c2", 'Task t1 "Task 1 of new" -> done.', "2026-01-01T00:01:11.000Z"),
    ];
    const entries = derivePlanActivity(messages, [second, first]);
    expect(entries.map((entry) => entry.planId)).toEqual(["old", "new"]);
    expect(entries.every((entry) => entry.kind === "plan_complete")).toBe(true);
  });

  test("ignores skipped results, dedupes repeated done calls, and tolerates malformed active plan tasks", () => {
    const active: Plan = {
      id: "p4",
      goal: "Goal",
      summary: "Summary",
      tasks: [
        { id: "t1", title: 42 as unknown as string, description: "Bad title", status: "done" },
        { id: "t2", title: "Second", description: "Second", status: "in_progress" },
      ],
      risks: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const messages: Message[] = [
      assistant("a1", "2026-01-01T00:00:05.000Z", [{ id: "c1", taskId: "t1", status: "done" }]),
      toolResult("r1", "c1", "Tool call skipped because the turn ended before it ran.", "2026-01-01T00:00:06.000Z"),
      assistant("a2", "2026-01-01T00:00:10.000Z", [
        { id: "c2", taskId: "t1", status: "done" },
        { id: "c3", taskId: "t1", status: "done" },
      ]),
      toolResult("r2", "c2", 'Task t1 "from result" -> done.', "2026-01-01T00:00:11.000Z"),
      toolResult("r3", "c3", 'Task t1 "from result" -> done.', "2026-01-01T00:00:12.000Z"),
    ];
    const entries = derivePlanActivity(messages, [active]);
    expect(entries).toHaveLength(1);
    if (entries[0]?.kind === "task_done") {
      expect(entries[0].taskId).toBe("t1");
      expect(entries[0].title).toBe("from result");
    }
  });

  test("does not pair a missing update_task result with an unrelated loose tool message", () => {
    const active = plan("p5", "2026-01-01T00:00:00.000Z", ["done", "in_progress"]);
    const messages: Message[] = [
      assistant("a1", "2026-01-01T00:00:05.000Z", [{ id: "c1", taskId: "t1", status: "done" }]),
      { id: "a2", role: "assistant", content: "next", createdAt: "2026-01-01T00:00:06.000Z" },
      { id: "r1", role: "tool", content: 'Task t1 "loose" -> done.', createdAt: "2026-01-01T00:00:07.000Z" },
    ];
    expect(derivePlanActivity(messages, [active])).toEqual([]);
    const adjacent: Message[] = [
      assistant("a3", "2026-01-01T00:00:05.000Z", [{ id: "c2", taskId: "t1", status: "done" }]),
      { id: "r2", role: "tool", content: 'Task t1 "adjacent" -> done.', createdAt: "2026-01-01T00:00:07.000Z" },
    ];
    const entries = derivePlanActivity(adjacent, [active]);
    expect(entries).toHaveLength(1);
    if (entries[0]?.kind === "task_done") expect(entries[0].title).toBe("Task 1 of p5");
  });

  test("falls back to the tool result title when no plan snapshot is available and skips empty plan lists", () => {
    const messages: Message[] = [
      assistant("a1", "2026-01-01T00:00:05.000Z", [{ id: "c1", taskId: "t1", status: "done" }]),
      toolResult("r1", "c1", 'Task t1 "Recovered title" -> done.', "2026-01-01T00:00:06.000Z"),
    ];
    expect(derivePlanActivity(messages, [])).toEqual([]);
    const entries = derivePlanActivity(messages, [plan("p3", "2026-01-01T00:01:00.000Z", ["in_progress"])]);
    expect(entries).toHaveLength(1);
    if (entries[0]?.kind === "task_done") {
      expect(entries[0].title).toBe("Recovered title");
      expect(entries[0].taskIndex).toBe(-1);
    }
  });
});

describe("appendPlanHistory", () => {
  test("dedupes by plan id and caps the stored history", () => {
    const entries: Plan[] = [];
    for (let index = 0; index < PLAN_HISTORY_LIMIT + 4; index++) {
      entries.push(plan(`p${index}`, new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(), ["done"]));
    }
    let history = appendPlanHistory(undefined, entries[0]);
    expect(history).toHaveLength(1);
    history = appendPlanHistory(history, entries[0]);
    expect(history).toHaveLength(1);
    for (const entry of entries.slice(1)) history = appendPlanHistory(history, entry);
    expect(history).toHaveLength(PLAN_HISTORY_LIMIT);
    expect(history[0]?.id).toBe("p4");
    expect(history[history.length - 1]?.id).toBe(`p${PLAN_HISTORY_LIMIT + 3}`);
  });
});
