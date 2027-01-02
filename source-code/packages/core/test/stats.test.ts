import { describe, expect, test } from "bun:test";
import { isCompletionRun } from "@uncensoredcode/protocol";
import { eventsOfType, setupFakeEngine } from "./helpers";

describe("run completion stats", () => {
  test("attaches tokens, speed, and duration to the final assistant message and completion event", async () => {
    const ctx = await setupFakeEngine({
      steps: [
        {
          text: "Finished the task.",
          usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150, reasoningTokens: 10 },
        },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Do the task", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      const assistant = final.messages.find((message) => message.role === "assistant");
      expect(assistant?.content).toBe("Finished the task.");
      expect(assistant?.runStats).toBeDefined();
      const stats = assistant!.runStats!;
      expect(stats.inputTokens).toBe(120);
      expect(stats.outputTokens).toBe(30);
      expect(stats.totalTokens).toBe(150);
      expect(stats.reasoningTokens).toBe(10);
      expect(stats.durationMs).toBeGreaterThanOrEqual(0);
      expect(stats.tokensPerSecond).toBeGreaterThan(0);
      expect(Number.isFinite(Date.parse(stats.startedAt))).toBe(true);
      expect(Number.isFinite(Date.parse(stats.finishedAt))).toBe(true);

      const completed = eventsOfType(ctx.events, "run.completed").at(-1)!;
      expect(completed.kind).toBe("agent");
      expect(completed.messageId).toBe(assistant!.id);
      expect(completed.stats).toEqual(stats);
      expect(isCompletionRun(completed.kind, completed.status)).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("does not give failed runs completion stats or a completion chime signal", async () => {
    const ctx = await setupFakeEngine({ steps: [{ error: { message: "provider unavailable", code: "upstream" } }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Do the task", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("error");
      expect(final.messages.every((message) => message.runStats === undefined)).toBe(true);
      const completed = eventsOfType(ctx.events, "run.completed").at(-1)!;
      expect(completed.status).toBe("error");
      expect(completed.messageId).toBeUndefined();
      expect(completed.stats).toBeUndefined();
      expect(isCompletionRun(completed.kind, completed.status)).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  });

  test("managed subagent runs are silent and never marked as user-facing completions", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "Subagent report." }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.startSubagent(session.id, { title: "Inspect", task: "Inspect the README.", access: "research" });
      await ctx.engine.waitForIdle(session.id);
      const completed = eventsOfType(ctx.events, "run.completed").at(-1)!;
      expect(completed.kind).toBe("subagent");
      expect(completed.status).toBe("completed");
      expect(isCompletionRun(completed.kind, completed.status)).toBe(false);
      expect(completed.stats).toBeUndefined();
    } finally {
      await ctx.cleanup();
    }
  });

  test("completion sound preference defaults on and persists", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "ok" }] });
    try {
      expect(ctx.engine.getConfig().config.completionSound).toBe(true);
      const updated = ctx.engine.updateConfig({ completionSound: false });
      expect(updated.completionSound).toBe(false);
      expect(ctx.engine.getConfig().config.completionSound).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  });
});
