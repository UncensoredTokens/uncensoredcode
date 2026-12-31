import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import type { ProviderConfig } from "@uncensoredcode/protocol";
import { addFakeProvider, createFakeAdapter, eventsOfType, setupEngine, waitFor, type FakeStep } from "./helpers";

function fakeConfig(id: string): ProviderConfig {
  return {
    id,
    name: "Fake Provider",
    kind: "openai-compatible",
    preset: "custom",
    baseUrl: "http://fake.local/v1",
    models: ["fake-model"],
    defaultModel: "fake-model",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function setupFake(steps: (system: string, messageCount: number, lastUser: string) => FakeStep) {
  const adapter = createFakeAdapter(fakeConfig("fake"), {
    steps: (request) => {
      const system = request.messages[0]?.content ?? "";
      const lastUser = [...request.messages].reverse().find((message) => message.role === "user")?.content ?? "";
      return steps(system, request.messages.length, lastUser);
    },
  });
  const context = await setupEngine({ providerFactory: () => adapter });
  await addFakeProvider(context.engine, "Fake Provider", { id: "fake" });
  return { ...context, adapter };
}

describe("subagents", () => {
  test("delegates with an isolated transcript, blocks writes for research agents, and returns the report to the parent", async () => {
    const ctx = await setupFake((system, messageCount) => {
      if (system.includes("You are an UncensoredCode subagent")) {
        if (messageCount === 2) {
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "notes.txt" }) }] };
        }
        if (messageCount === 4) {
          return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "blocked.txt", content: "nope" }) }] };
        }
        return { text: "Child report: notes contain alpha." };
      }
      if (messageCount <= 2) {
        return {
          toolCalls: [
            {
              name: "subagent",
              arguments: JSON.stringify({ title: "Read notes", task: "Read notes.txt and summarize it. Do not edit files.", access: "research" }),
            },
          ],
        };
      }
      return { text: "Parent used the child report." };
    });
    try {
      writeFileSync(path.join(ctx.workspace, "notes.txt"), "alpha beta\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Delegate the notes investigation." });
      await ctx.engine.waitForIdle(session.id);
      const fresh = ctx.engine.getSession(session.id);
      expect(fresh.status).toBe("idle");
      expect(fresh.subagents).toHaveLength(1);
      expect(fresh.subagents[0]).toMatchObject({ title: "Read notes", access: "research", status: "done" });
      expect(fresh.subagents[0].summary).toContain("notes contain alpha");
      expect(existsSync(path.join(ctx.workspace, "blocked.txt"))).toBe(false);
      expect(readFileSync(path.join(ctx.workspace, "notes.txt"), "utf8")).toContain("alpha");

      const detail = ctx.engine.getSubagent(session.id, fresh.subagents[0].id);
      expect(detail.messages.some((message) => message.role === "assistant" && message.toolCalls?.[0]?.name === "read")).toBe(true);
      expect(detail.messages.some((message) => message.role === "tool" && message.isError && message.content.includes("not available to this research"))).toBe(true);
      expect(detail.messages.at(-1)?.content).toContain("Child report");

      const childRequest = ctx.adapter.requests.find((request) => request.messages[0]?.content.includes("You are an UncensoredCode subagent"));
      expect(childRequest?.messages[1]?.content).toContain("Read notes.txt and summarize it");
      expect(childRequest?.messages.some((message) => message.content.includes("Delegate the notes investigation"))).toBe(false);
      expect(childRequest?.tools?.map((tool) => tool.name)).toEqual(["read", "glob", "grep", "web_search", "web_fetch"]);
      const parentFinal = ctx.adapter.requests.filter((request) => !request.messages[0]?.content.includes("You are an UncensoredCode subagent")).at(-1);
      expect(parentFinal?.messages.some((message) => message.role === "tool" && message.content.includes("Child report"))).toBe(true);
      expect(parentFinal?.messages.some((message) => message.role === "tool" && message.toolName === "read")).toBe(false);
      expect(parentFinal?.messages.some((message) => message.content.includes("not available to this research"))).toBe(false);
      expect(parentFinal?.messages.some((message) => message.content.includes("blocked.txt"))).toBe(false);

      const toolMessages = fresh.messages.filter((message) => message.role === "tool");
      expect(toolMessages[0]?.toolName).toBe("subagent");
      expect(toolMessages[0]?.content).toContain("Child report");
      expect(toolMessages[0]?.isError).toBeFalsy();
      expect(eventsOfType(ctx.events, "subagent.updated").some((event) => event.subagent.status === "done")).toBe(true);
      expect(fresh.messages.at(-1)?.content).toBe("Parent used the child report.");

      expect(fresh.usage.totalTokens).toBeGreaterThan(0);
      await ctx.engine.retractMessage(session.id, { messageId: fresh.messages[0].id });
      const rewound = ctx.engine.getSession(session.id);
      expect(rewound.messages).toEqual([]);
      expect(rewound.subagents).toEqual([]);
      expect(rewound.usage.totalTokens).toBe(0);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("runs a standalone research subagent, cancels it, and keeps the result in the session", async () => {
    const ctx = await setupFake((system) => {
      if (system.includes("You are an UncensoredCode subagent")) return { hang: true };
      return { text: "unused" };
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake", mode: "plan" });
      const started = await ctx.engine.startSubagent(session.id, { title: "Slow scan", task: "Scan the workspace thoroughly.", access: "workspace" });
      expect(started.runId).toBeDefined();
      expect(started.subagent.access).toBe("research");
      await waitFor(
        () => ctx.adapter.requests.some((request) => request.messages[0]?.content.includes("You are an UncensoredCode subagent")),
        4000,
        "child provider request",
      );
      expect(ctx.engine.getSession(session.id).subagents[0]?.status).toBe("running");
      const cancelled = ctx.engine.cancelSubagent(session.id, started.subagent.id);
      expect(cancelled.id).toBe(started.subagent.id);
      await ctx.engine.waitForIdle(session.id, 6000);
      const fresh = ctx.engine.getSession(session.id);
      expect(fresh.subagents[0]?.status).toBe("cancelled");
      expect(fresh.subagents[0]?.error).toBe("Cancelled.");
      expect(fresh.messages.at(-1)?.content).toBe("Subagent cancelled.");
      expect(fresh.messages.some((message) => message.role === "user" && message.content.includes("Scan the workspace thoroughly."))).toBe(true);
      const childRequest = ctx.adapter.requests.find((request) => request.messages[0]?.content.includes("You are an UncensoredCode subagent"));
      expect(childRequest?.tools?.map((tool) => tool.name)).toEqual(["read", "glob", "grep", "web_search", "web_fetch"]);
      expect(eventsOfType(ctx.events, "run.completed").some((event) => event.status === "cancelled")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("cancelling a subagent keeps its partial response in the transcript", async () => {
    const ctx = await setupFake((system) => {
      if (system.includes("You are an UncensoredCode subagent")) return { text: "Partial child report", hangAfterText: true };
      return { text: "unused" };
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake", mode: "plan" });
      const started = await ctx.engine.startSubagent(session.id, { title: "Report writer", task: "Write a report.", access: "workspace" });
      const childRequest = () =>
        ctx.adapter.requests.some((request) => request.messages[0]?.content.includes("You are an UncensoredCode subagent"));
      await waitFor(childRequest, 4000, "child provider request");
      await new Promise((resolve) => setTimeout(resolve, 30));
      ctx.engine.cancelSubagent(session.id, started.subagent.id);
      await ctx.engine.waitForIdle(session.id, 6000);
      const fresh = ctx.engine.getSession(session.id);
      expect(fresh.subagents[0]?.status).toBe("cancelled");
      const detail = ctx.engine.getSubagent(session.id, started.subagent.id);
      const partial = detail.messages.find((message) => message.role === "assistant");
      expect(partial).toMatchObject({ content: "Partial child report", interrupted: "cancelled" });
    } finally {
      await ctx.cleanup();
    }
  }, 20000);
});

describe("run lifecycle and queue safety", () => {
  test("deleting a session while its first checkpoint is pending does not resurrect it", async () => {
    const ctx = await setupFake((_system, _count, lastUser) => ({ text: `done: ${lastUser}` }));
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const sending = ctx.engine.sendMessage(session.id, { text: "delete me during checkpoint" });
      const deleting = ctx.engine.deleteSession(session.id);
      await deleting;
      await expect(sending).rejects.toMatchObject({ code: "cancelled" });
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(ctx.engine.listSessions().some((item) => item.id === session.id)).toBe(false);
      expect(ctx.adapter.requests.some((request) => request.messages.some((message) => message.content.includes("delete me during checkpoint")))).toBe(false);
      await ctx.engine.close();
      const { SessionStore } = await import("../src/store");
      const store = new SessionStore(path.join(ctx.home, "sessions.db"));
      const rows = store.loadAll();
      store.close();
      expect(rows.some((item) => item.id === session.id)).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("cancelling an idle enqueue before dispatch never starts the queued message", async () => {
    const ctx = await setupFake((_system, _count, lastUser) => ({ text: `done: ${lastUser}` }));
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const queued = await ctx.engine.enqueueMessage(session.id, { text: "cancel before start", mode: "build" });
      expect(queued.item.status).toBe("queued");
      await ctx.engine.cancel(session.id);
      await new Promise((resolve) => setTimeout(resolve, 100));
      const fresh = ctx.engine.getSession(session.id);
      expect(fresh.messages).toEqual([]);
      expect(fresh.queue[0]).toMatchObject({ id: queued.item.id, status: "cancelled" });
      expect(fresh.status).toBe("idle");
      expect(ctx.adapter.requests).toHaveLength(0);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("plans do not block queued messages", async () => {
    const ctx = await setupFake((system, _count, lastUser) => {
      if (system.includes("[UNCENSOREDCODE_PLAN_MODE]")) {
        return {
          toolCalls: [
            {
              name: "submit_plan",
              arguments: JSON.stringify({
                goal: "Ship safely",
                summary: "One step",
                tasks: [{ id: "t1", title: "Do it", description: "Make the change", acceptance: ["works"] }],
              }),
            },
          ],
        };
      }
      return { text: `executed: ${lastUser}` };
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake", mode: "plan" });
      await ctx.engine.sendMessage(session.id, { text: "Draft the plan", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const planned = ctx.engine.getSession(session.id);
      expect(planned.status).toBe("idle");
      expect(planned.plan?.goal).toBe("Ship safely");
      const queued = await ctx.engine.enqueueMessage(session.id, { text: "build from the plan", mode: "build" });
      await waitFor(
        () => {
          const current = ctx.engine.getSession(session.id);
          return current.status === "idle" && current.messages.some((message) => message.content === "executed: build from the plan");
        },
        8000,
        "queued message after plan presentation",
      );
      const final = ctx.engine.getSession(session.id);
      expect(final.queue.find((item) => item.id === queued.item.id)?.status).toBe("sent");
      expect(final.mode).toBe("build");
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("queues follow-ups while running and dispatches them FIFO with persistent sent history", async () => {
    const ctx = await setupFake((_system, _count, lastUser) => {
      if (lastUser.includes("first run")) return { text: "first done", delayMs: 35 };
      return { text: `done: ${lastUser}` };
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const first = await ctx.engine.sendMessage(session.id, { text: "first run" });
      const second = await ctx.engine.enqueueMessage(session.id, { text: "second follow-up", mode: "build" });
      const third = await ctx.engine.enqueueMessage(session.id, { text: "third follow-up", mode: "plan" });
      expect(second.item.status).toBe("queued");
      expect(third.item.status).toBe("queued");
      expect(third.item.mode).toBe("plan");
      await waitFor(
        () => {
          const fresh = ctx.engine.getSession(session.id);
          return fresh.status === "idle" && fresh.queue.length === 2 && fresh.queue.every((item) => item.status === "sent") && fresh.messages.filter((m) => m.role === "assistant").length >= 3;
        },
        8000,
        "queue drained",
      );
      const fresh = ctx.engine.getSession(session.id);
      expect(fresh.queue.map((item) => item.text)).toEqual(["second follow-up", "third follow-up"]);
      expect(fresh.queue.every((item) => item.status === "sent" && Boolean(item.runId) && Boolean(item.sentAt))).toBe(true);
      expect(fresh.queue[0].runId).not.toBe(first.runId);
      expect(fresh.messages.filter((message) => message.role === "user").map((message) => message.content)).toEqual(["first run", "second follow-up", "third follow-up"]);
      expect(fresh.messages.filter((message) => message.role === "assistant").map((message) => message.content)).toEqual(["first done", "done: second follow-up", "done: third follow-up"]);
      const statuses = eventsOfType(ctx.events, "queue.updated").flatMap((event) => event.queue.map((item) => item.status));
      expect(statuses).toContain("sending");
      expect(statuses).toContain("sent");

      const cleared = ctx.engine.clearQueue(session.id);
      expect(cleared).toEqual([]);
      expect(ctx.engine.getSession(session.id).queue).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("removes individual queued messages and marks remaining messages cancelled on stop", async () => {
    const ctx = await setupFake((_system, _count, lastUser) => {
      if (lastUser.includes("long job")) return { text: "finished later", delayMs: 55 };
      return { text: "queued reply" };
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "long job" });
      const removable = await ctx.engine.enqueueMessage(session.id, { text: "remove me" });
      const doomed = await ctx.engine.enqueueMessage(session.id, { text: "will be stopped" });
      await ctx.engine.removeQueueItem(session.id, removable.item.id);
      let fresh = ctx.engine.getSession(session.id);
      expect(fresh.queue.map((item) => item.id)).toEqual([doomed.item.id]);
      await ctx.engine.cancel(session.id);
      fresh = ctx.engine.getSession(session.id);
      expect(fresh.queue[0]).toMatchObject({ id: doomed.item.id, status: "cancelled" });
      expect(fresh.queue[0].error).toContain("Stopped");
      expect(ctx.adapter.requests.some((request) => request.messages.some((message) => message.content.includes("will be stopped")))).toBe(false);
      await waitFor(() => ctx.engine.getSession(session.id).status === "idle", 5000, "cancelled idle");

      const retried = await ctx.engine.retryQueueItem(session.id, doomed.item.id);
      expect(retried.item.text).toBe("will be stopped");
      await waitFor(
        () => {
          const current = ctx.engine.getSession(session.id);
          return current.status === "idle" && current.queue.some((item) => item.id === retried.item.id && item.status === "sent") && current.messages.some((message) => message.role === "assistant" && message.content === "queued reply");
        },
        8000,
        "retried queue item dispatched",
      );
      fresh = ctx.engine.getSession(session.id);
      expect(fresh.queue.some((item) => item.id === retried.item.id && item.status === "sent")).toBe(true);
      expect(fresh.messages.some((message) => message.role === "user" && message.content === "will be stopped")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);
});
