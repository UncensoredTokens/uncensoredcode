import { describe, expect, test } from "bun:test";
import { eventsOfType, setupFakeEngine } from "./helpers";

describe("build verification gate", () => {
  test("requires a verifier subagent after changes and accepts VERDICT: PASS", async () => {
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          const system = request.messages[0].content;
          if (system.includes("You are an UncensoredCode verifier subagent")) return { text: "VERDICT: PASS\nRan bun test." };
          const tools = request.messages.filter((message) => message.role === "tool");
          const writes = tools.filter((message) => message.toolName === "write").length;
          const verifications = tools.filter((message) => message.toolName === "subagent").length;
          if (writes === 0) return { toolCalls: [{ name: "write", arguments: '{"path":"x.txt","content":"ok"}' }] };
          if (verifications === 0) {
            return {
              toolCalls: [
                {
                  name: "subagent",
                  arguments: JSON.stringify({ title: "Verify x.txt", task: "Verify x.txt and run checks", access: "verify" }),
                },
              ],
            };
          }
          return { text: "Done and verified." };
        },
      },
      "fake",
      { verificationGate: true },
    );
    try {
      ctx.engine.updateConfig({ permissions: { write: "allow" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Create x.txt", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.lastError).toBeUndefined();
      expect(final.subagents.some((agent) => agent.access === "verify" && agent.status === "done")).toBe(true);
      const verifierRequests = ctx.adapter.requests.filter((request) => request.messages[0].content.includes("You are an UncensoredCode verifier subagent"));
      expect(verifierRequests.length).toBe(1);
      expect(verifierRequests[0].messages[0].content).toContain("OWASP Top 10:2025 verification gates");
      expect(verifierRequests[0].tools.map((tool) => tool.name)).toEqual(["read", "glob", "grep", "bash", "web_search", "web_fetch"]);
      expect(verifierRequests[0].tools.some((tool) => tool.name === "write" || tool.name === "edit")).toBe(false);
      expect(eventsOfType(ctx.events, "run.completed").at(-1)?.status).toBe("completed");
    } finally {
      await ctx.cleanup();
    }
  });

  test("blocks completion until verification runs and stops after bounded attempts", async () => {
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          const tools = request.messages.filter((message) => message.role === "tool");
          if (!tools.some((message) => message.toolName === "write")) {
            return { toolCalls: [{ name: "write", arguments: '{"path":"y.txt","content":"ok"}' }] };
          }
          return { text: "Done without verification." };
        },
      },
      "fake",
      { verificationGate: true },
    );
    try {
      ctx.engine.updateConfig({ permissions: { write: "allow" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Create y.txt", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("error");
      expect(final.lastError).toContain("Verification failed after 3 attempts");
      expect(eventsOfType(ctx.events, "run.completed").at(-1)?.status).toBe("error");
      const nudges = ctx.adapter.requests.filter((request) => request.messages.some((message) => message.role === "user" && message.content.includes("Verification is required before finishing")));
      expect(nudges.length).toBeGreaterThanOrEqual(2);
    } finally {
      await ctx.cleanup();
    }
  });

  test("a FAIL verdict requires fixing and re-verifying before completion", async () => {
    let verifierRuns = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          const system = request.messages[0].content;
          if (system.includes("You are an UncensoredCode verifier subagent")) {
            verifierRuns += 1;
            return { text: verifierRuns === 1 ? "VERDICT: FAIL\nx.txt needs a fix." : "VERDICT: PASS\nChecks pass." };
          }
          const tools = request.messages.filter((message) => message.role === "tool");
          const writes = tools.filter((message) => message.toolName === "write").length;
          const verifications = tools.filter((message) => message.toolName === "subagent").length;
          if (writes === 0) return { toolCalls: [{ name: "write", arguments: '{"path":"z.txt","content":"first"}' }] };
          if (verifications === 0) {
            return {
              toolCalls: [
                { name: "subagent", arguments: JSON.stringify({ title: "Verify", task: "Verify z.txt", access: "verify" }) },
              ],
            };
          }
          if (verifierRuns === 1 && writes < 2) {
            return { toolCalls: [{ name: "write", arguments: '{"path":"z.txt","content":"fixed"}' }] };
          }
          if (verifications < 2) {
            return {
              toolCalls: [
                { name: "subagent", arguments: JSON.stringify({ title: "Re-verify", task: "Verify z.txt again", access: "verify" }) },
              ],
            };
          }
          return { text: "Fixed and verified." };
        },
      },
      "fake",
      { verificationGate: true },
    );
    try {
      ctx.engine.updateConfig({ permissions: { write: "allow" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Create z.txt", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(verifierRuns).toBe(2);
      expect(final.subagents.filter((agent) => agent.access === "verify")).toHaveLength(2);
      expect(eventsOfType(ctx.events, "run.completed").at(-1)?.status).toBe("completed");
    } finally {
      await ctx.cleanup();
    }
  });

  test("step wrap-up takes priority over a pending verification nudge and asks for remaining verification in the summary", async () => {
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          if (request.tools && request.tools.length === 0) {
            return { text: "Wrote w.txt. Verification is still needed." };
          }
          const tools = request.messages.filter((message) => message.role === "tool");
          if (!tools.some((message) => message.toolName === "write")) {
            return { toolCalls: [{ name: "write", arguments: '{"path":"w.txt","content":"ok"}' }] };
          }
          return { text: "Done without verification." };
        },
      },
      "fake",
      { verificationGate: true, stepLimits: { build: 1 } },
    );
    try {
      ctx.engine.updateConfig({ permissions: { write: "allow" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Create w.txt", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.at(-1)?.content).toBe("Wrote w.txt. Verification is still needed.");
      expect(ctx.adapter.callCount()).toBe(2);
      expect(ctx.adapter.requests[1]?.tools).toEqual([]);
      const wrapNudge = ctx.adapter.requests[1]?.messages.at(-1)?.content ?? "";
      expect(wrapNudge).toContain("Step budget reached");
      expect(wrapNudge).toContain("verification still needed");
      expect(
        ctx.adapter.requests.some((request) =>
          request.messages.some((message) => message.role === "user" && message.content.includes("Verification is required before finishing")),
        ),
      ).toBe(false);
      expect(final.subagents).toHaveLength(0);
    } finally {
      await ctx.cleanup();
    }
  });
});
