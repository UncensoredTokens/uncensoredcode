import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import type { Plan } from "@uncensoredcode/protocol";
import { PLAN_STEP_BUDGET, isPlanSmallTalk } from "../src/prompts/plan";
import { normalizeSessionRecord } from "../src/store";
import { eventsOfType, setupFakeEngine } from "./helpers";

describe("plan mode without approval gates", () => {
  test("presents a plan, stays idle, and uses it as context on the next Build message", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.some((tool) => tool.name === "submit_plan")) {
          return {
            toolCalls: [
              {
                name: "submit_plan",
                arguments: JSON.stringify({
                  goal: "Add a greeting helper in hello.ts",
                  summary: "Create and export greet",
                  tasks: [
                    { id: "t1", title: "Create hello.ts", description: "Write greet", files: ["hello.ts"], acceptance: ["exports greet"] },
                    { id: "t2", title: "Verify hello.ts", description: "Check export", dependsOn: ["t1"] },
                  ],
                  risks: ["None"],
                }),
              },
            ],
          };
        }
        return { text: "Implemented from the current plan." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Add a greeting helper in hello.ts", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const planned = ctx.engine.getSession(session.id);
      expect(planned.mode).toBe("plan");
      expect(planned.status).toBe("idle");
      expect(planned.plan).toBeDefined();
      const plan = planned.plan as Plan;
      expect(plan.goal).toContain("greeting helper");
      expect(plan.tasks.map((task) => task.id)).toEqual(["t1", "t2"]);
      expect(plan.tasks.every((task) => task.status === "pending")).toBe(true);
      expect(planned.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"]);
      expect(planned.messages[1].toolCalls?.[0].name).toBe("submit_plan");
      expect(planned.messages[2].toolName).toBe("submit_plan");
      expect(planned.messages[2].content).toContain("Plan submitted");
      expect(eventsOfType(ctx.events, "session.updated").some((event) => event.session.status === "waiting")).toBe(false);
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      expect(planned.messages.some((message) => message.content.includes("approved"))).toBe(false);

      await ctx.engine.sendMessage(session.id, { text: "Implement the current plan", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const built = ctx.engine.getSession(session.id);
      expect(built.mode).toBe("build");
      expect(built.status).toBe("idle");
      expect(built.plan?.id).toBe(plan.id);
      const buildRequest = ctx.adapter.requests.find((request) => request.tools.some((tool) => tool.name === "write"));
      expect(buildRequest).toBeDefined();
      const system = buildRequest!.messages[0].content;
      expect(system).toContain("Current plan from Plan mode");
      expect(system).toContain("t1: Create hello.ts");
      expect(system).not.toContain("Approved plan");
      expect(buildRequest!.messages.some((message) => message.role === "user" && message.content.includes("Plan approved"))).toBe(false);
      expect(eventsOfType(ctx.events, "run.started").map((event) => event.mode)).toEqual(["plan", "build"]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("a second Plan message replaces the current plan without approval or waiting", async () => {
    let planNumber = 0;
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (!request.tools.some((tool) => tool.name === "submit_plan")) return { text: "unused" };
        planNumber += 1;
        return {
          toolCalls: [
            {
              name: "submit_plan",
              arguments: JSON.stringify({
                goal: `Plan ${planNumber}`,
                summary: "Summary",
                tasks: [{ id: "t1", title: `Task ${planNumber}`, description: "Do it" }],
              }),
            },
          ],
        };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "First plan", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const first = ctx.engine.getSession(session.id);
      expect(first.status).toBe("idle");
      expect(first.plan?.goal).toBe("Plan 1");
      await ctx.engine.sendMessage(session.id, { text: "Revise it", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const second = ctx.engine.getSession(session.id);
      expect(second.status).toBe("idle");
      expect(second.mode).toBe("plan");
      expect(second.plan?.goal).toBe("Plan 2");
      expect(eventsOfType(ctx.events, "plan.updated").length).toBe(2);
      expect(eventsOfType(ctx.events, "run.completed").every((event) => event.status === "completed")).toBe(true);
      expect(eventsOfType(ctx.events, "session.updated").some((event) => event.session.status === "waiting")).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan prompt is research-focused, includes OWASP Top 10:2025, and exposes only plan tools", async () => {
    const ctx = await setupFakeEngine({
      steps: [
        { toolCalls: [{ id: "c1", name: "write", arguments: '{"path":"x.txt","content":"no"}' }] },
        {
          toolCalls: [
            {
              id: "c2",
              name: "submit_plan",
              arguments: JSON.stringify({
                goal: "Implement feature X",
                summary: "Add module and tests",
                tasks: [
                  { id: "a", title: "First", description: "Do first", dependsOn: ["b", "missing", "a"], files: ["src/a.ts"], acceptance: ["works"] },
                  { title: "Second", description: "Do second" },
                  { id: "a", title: "Duplicate id", description: "Should get a new id" },
                  { id: "b", description: "Third task" },
                ],
                risks: ["Low risk"],
              }),
            },
          ],
        },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Build feature X", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const firstRequest = ctx.adapter.requests[0];
      expect(firstRequest.tools.map((tool) => tool.name)).toEqual(["read", "glob", "grep", "web_search", "web_fetch", "subagent", "submit_plan"]);
      const system = firstRequest.messages[0].content;
      expect(system).toContain("[UNCENSOREDCODE_PLAN_MODE]");
      expect(PLAN_STEP_BUDGET).toBe(1000);
      expect(system).toContain(`up to ${PLAN_STEP_BUDGET} main-model steps`);
      expect(system).toContain("For planning requests, call submit_plan exactly once");
      expect(system).toContain("For greetings, thanks, small talk, or general questions");
      expect(system).toContain("You never modify files");
      expect(system).toContain("OWASP Top 10:2025");
      expect(system).toContain("A01:2025 Broken Access Control");
      expect(system).toContain("A10:2025 Mishandling of Exceptional Conditions");
      expect(system).not.toContain("approve or reject");
      expect(system).not.toContain("wait for the user to approve");
      const final = ctx.engine.getSession(session.id);
      expect(final.mode).toBe("plan");
      expect(final.status).toBe("idle");
      expect(final.plan?.goal).toBe("Implement feature X");
      expect(final.plan?.tasks.map((task) => task.id)).toEqual(["a", "t1", "t2", "b"]);
      expect(final.plan?.tasks[0].dependsOn).toEqual(["b"]);
      expect(final.plan?.tasks[1].dependsOn).toBeUndefined();
      const toolMessages = final.messages.filter((message) => message.role === "tool");
      expect(toolMessages).toHaveLength(2);
      expect(toolMessages[0].isError).toBe(true);
      expect(toolMessages[0].content).toContain("not available in plan mode");
      expect(toolMessages[1].isError).toBeUndefined();
      expect(existsSync(path.join(ctx.workspace, "x.txt"))).toBe(false);
      expect(ctx.adapter.callCount()).toBe(2);
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan small-talk detection only matches greetings and acknowledgements", () => {
    for (const text of ["hi", "Hello there!", "hey", "thanks", "Thank you.", "ok", "how are you?", "good morning", "bye"]) {
      expect(isPlanSmallTalk(text)).toBe(true);
    }
    for (const text of ["hi, can you plan the login flow?", "fix the bug in engine.ts", "hello world program", "plan the refactor", "thanks, now add tests"]) {
      expect(isPlanSmallTalk(text)).toBe(false);
    }
  });

  test("plan mode answers small talk without offering any tools", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "Hello! How can I help?" }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "hi", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.at(-1)?.content).toBe("Hello! How can I help?");
      expect(ctx.adapter.callCount()).toBe(1);
      expect(ctx.adapter.requests[0]?.tools).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan mode wraps up at the step limit by asking for the plan with only submit_plan", async () => {
    let calls = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          calls += 1;
          const onlyPlanTool = request.tools?.length === 1 && request.tools[0]?.name === "submit_plan";
          if (onlyPlanTool) {
            return {
              toolCalls: [
                {
                  name: "submit_plan",
                  arguments: JSON.stringify({ goal: "Budget plan", summary: "Plan from the 5 files read", tasks: [{ id: "t1", title: "Do it", description: "d" }] }),
                },
              ],
            };
          }
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: calls, limit: 1 }) }] };
        },
      },
      "fake",
      { stepLimits: { plan: 5 } },
    );
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan a complex feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.plan?.goal).toBe("Budget plan");
      expect(ctx.adapter.callCount()).toBe(6);
      expect(ctx.adapter.requests[4]?.tools?.map((tool) => tool.name)).toEqual(["read", "glob", "grep", "web_search", "web_fetch", "subagent", "submit_plan"]);
      expect(ctx.adapter.requests[5]?.tools?.map((tool) => tool.name)).toEqual(["submit_plan"]);
      expect(ctx.adapter.requests[5]?.messages.at(-1)?.content).toContain("Research budget reached");
      expect(eventsOfType(ctx.events, "notice").some((event) => event.message.includes("Research budget reached"))).toBe(true);
      expect(eventsOfType(ctx.events, "run.completed")[0]?.status).toBe("completed");
      expect(eventsOfType(ctx.events, "error")).toHaveLength(0);
      expect(final.messages.filter((message) => message.role === "tool").map((message) => message.toolName)).toEqual([
        "read",
        "read",
        "read",
        "read",
        "read",
        "submit_plan",
      ]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan mode hard-stops at the step limit if the model ignores the wrap-up request", async () => {
    let calls = 0;
    const ctx = await setupFakeEngine(
      {
        steps: () => {
          calls += 1;
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: calls, limit: 1 }) }] };
        },
      },
      "fake",
      { stepLimits: { plan: 3 } },
    );
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan a complex feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("error");
      expect(final.lastError).toContain("step limit (3) and did not finish the wrap-up request");
      expect(ctx.adapter.callCount()).toBe(4);
      expect(final.messages.filter((message) => message.role === "tool")).toHaveLength(3);
      expect(eventsOfType(ctx.events, "error").some((event) => event.code === "step_limit")).toBe(true);
      expect(eventsOfType(ctx.events, "run.completed")[0]).toMatchObject({ status: "error" });
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan mode hard-stops with a clear error when submit_plan is invalid during the wrap-up request", async () => {
    let calls = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          calls += 1;
          const onlyPlanTool = request.tools?.length === 1 && request.tools[0]?.name === "submit_plan";
          if (onlyPlanTool) {
            // Missing goal and tasks: submit_plan rejects this and the turn cannot continue.
            return { toolCalls: [{ name: "submit_plan", arguments: '{"summary":"incomplete"}' }] };
          }
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: calls, limit: 1 }) }] };
        },
      },
      "fake",
      { stepLimits: { plan: 3 } },
    );
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan a complex feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("error");
      expect(final.lastError).toContain("step limit (3) and did not finish the wrap-up request");
      expect(ctx.adapter.callCount()).toBe(4);
      const submitResult = final.messages.find((message) => message.role === "tool" && message.toolName === "submit_plan");
      expect(submitResult?.isError).toBe(true);
      expect(submitResult?.content).toContain("submit_plan failed");
      expect(final.plan).toBeUndefined();
      expect(eventsOfType(ctx.events, "error").some((event) => event.code === "step_limit")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("repeating the same tool call triggers a wrap-up request that still delivers the plan", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        const onlyPlanTool = request.tools?.length === 1 && request.tools[0]?.name === "submit_plan";
        if (onlyPlanTool) {
          return {
            toolCalls: [
              {
                name: "submit_plan",
                arguments: JSON.stringify({ goal: "Recovered plan", summary: "s", tasks: [{ id: "t1", title: "Do it", description: "d" }] }),
              },
            ],
          };
        }
        return { toolCalls: [{ name: "read", arguments: '{"path":"README.md"}' }] };
      },
    });
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), "hello\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan the feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.plan?.goal).toBe("Recovered plan");
      expect(ctx.adapter.callCount()).toBe(4);
      expect(ctx.adapter.requests[3]?.tools?.map((tool) => tool.name)).toEqual(["submit_plan"]);
      expect(ctx.adapter.requests[3]?.messages.at(-1)?.content).toContain("repeating the same tool calls");
      expect(final.messages.filter((message) => message.role === "tool").map((message) => message.toolName)).toEqual(["read", "read", "submit_plan"]);
      const assistants = final.messages.filter((message) => message.role === "assistant");
      expect(assistants).toHaveLength(4);
      expect(assistants[2]?.interrupted).toBe("error");
      expect(assistants[2]?.toolCalls).toBeUndefined();
      expect(assistants[2]?.usage?.outputTokens).toBeGreaterThan(0);
      expect(final.usage.totalTokens).toBeGreaterThanOrEqual(3 * 50);
      expect(eventsOfType(ctx.events, "notice").some((event) => event.message.includes("Repeated tool calls detected"))).toBe(true);
      expect(eventsOfType(ctx.events, "run.completed")[0]?.status).toBe("completed");
      expect(eventsOfType(ctx.events, "error")).toHaveLength(0);
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan mode hard-stops with tool_loop when the model repeats a call even after the wrap-up request", async () => {
    const ctx = await setupFakeEngine({
      steps: [{ toolCalls: [{ name: "read", arguments: '{"path":"README.md"}' }] }],
    });
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), "hello\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan the feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("error");
      expect(final.lastError).toContain("repeated the same tool call");
      expect(ctx.adapter.callCount()).toBe(4);
      expect(final.messages.filter((message) => message.role === "tool")).toHaveLength(2);
      expect(eventsOfType(ctx.events, "run.completed")[0]).toMatchObject({ status: "error" });
      expect(eventsOfType(ctx.events, "error").some((event) => event.code === "tool_loop")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("a repeating two-tool cycle wraps up and accepts a prose answer from the final request", async () => {
    let calls = 0;
    const ctx = await setupFakeEngine({
      steps: (request) => {
        calls += 1;
        const onlyPlanTool = request.tools?.length === 1 && request.tools[0]?.name === "submit_plan";
        if (onlyPlanTool) {
          return { text: "I could not finish researching; here is what I found so far and what remains unknown." };
        }
        const call =
          calls % 2 === 1
            ? { name: "read", arguments: '{"path":"README.md"}' }
            : { name: "glob", arguments: '{"pattern":"*.md"}' };
        return { toolCalls: [call] };
      },
    });
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), "hello\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan something", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.at(-1)?.content).toContain("what I found so far");
      expect(ctx.adapter.callCount()).toBe(7);
      expect(ctx.adapter.requests[6]?.tools?.map((tool) => tool.name)).toEqual(["submit_plan"]);
      expect(ctx.adapter.requests[6]?.messages.at(-1)?.content).toContain("repeating the same tool calls");
      expect(final.messages.filter((message) => message.role === "tool")).toHaveLength(5);
      expect(eventsOfType(ctx.events, "run.completed")[0]?.status).toBe("completed");
      expect(eventsOfType(ctx.events, "error")).toHaveLength(0);
    } finally {
      await ctx.cleanup();
    }
  });

  test("research subagents stop when they repeat the same tool call", async () => {
    let subCalls = 0;
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.some((tool) => tool.name === "submit_plan")) {
          const delegated = request.messages.some((message) => message.role === "tool" && message.toolName === "subagent");
          if (!delegated) {
            return {
              toolCalls: [
                {
                  name: "subagent",
                  arguments: JSON.stringify({ title: "Stuck reader", task: "Read README.md forever", access: "research" }),
                },
              ],
            };
          }
          return { text: "The research helper got stuck, so here is what I know." };
        }
        subCalls += 1;
        return { toolCalls: [{ name: "read", arguments: '{"path":"README.md"}' }] };
      },
    });
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), "hello\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan the feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(subCalls).toBe(3);
      expect(final.subagents[0]?.status).toBe("failed");
      expect(final.subagents[0]?.error).toContain("repeated the same tool calls");
      const subagentResult = final.messages.find((message) => message.role === "tool" && message.toolName === "subagent");
      expect(subagentResult?.isError).toBe(true);
      expect(final.messages.at(-1)?.content).toBe("The research helper got stuck, so here is what I know.");
      expect(eventsOfType(ctx.events, "error").some((event) => event.code === "tool_loop")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("research subagents stop at their step budget and report failure to the planner", async () => {
    let subCalls = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          if (request.tools.some((tool) => tool.name === "submit_plan")) {
            const delegated = request.messages.some((message) => message.role === "tool" && message.toolName === "subagent");
            if (!delegated) {
              return {
                toolCalls: [
                  {
                    name: "subagent",
                    arguments: JSON.stringify({ title: "Deep read", task: "Read README.md until told to stop", access: "research" }),
                  },
                ],
              };
            }
            return {
              toolCalls: [
                {
                  name: "submit_plan",
                  arguments: JSON.stringify({ goal: "g", summary: "s", tasks: [{ id: "t1", title: "t", description: "d" }] }),
                },
              ],
            };
          }
          subCalls += 1;
          return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "README.md", offset: subCalls, limit: 1 }) }] };
        },
      },
      "fake",
      { stepLimits: { planSubagent: 5 } },
    );
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), Array.from({ length: 60 }, (_, index) => `line ${index + 1}`).join("\n"), "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan the feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.mode).toBe("plan");
      expect(final.plan?.goal).toBe("g");
      expect(subCalls).toBe(5);
      expect(final.subagents).toHaveLength(1);
      expect(final.subagents[0]?.status).toBe("failed");
      expect(final.subagents[0]?.error).toContain("after 5 steps without finishing");
      expect(
        eventsOfType(ctx.events, "error").some((event) => event.code === "step_limit" && event.message.includes("Subagent stopped")),
      ).toBe(true);
      const subagentResult = final.messages.find((message) => message.role === "tool" && message.toolName === "subagent");
      expect(subagentResult?.isError).toBe(true);
      expect(subagentResult?.content).toContain("steps without finishing");
    } finally {
      await ctx.cleanup();
    }
  });

  test("build prompt carries OWASP gates and verification requirements", async () => {
    const ctx = await setupFakeEngine({ steps: [{ text: "Answer only." }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "hello", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const system = ctx.adapter.requests[0].messages[0].content;
      expect(system).toContain("Build mode");
      expect(system).toContain("OWASP Top 10:2025 review gates");
      expect(system).toContain("A05:2025 Injection");
      expect(system).toContain("Verification is mandatory");
      expect(system).toContain('access "verify"');
      expect(system).toContain("Never finish with an unchecked failing test");
      expect(system).not.toContain("Plan approved");
    } finally {
      await ctx.cleanup();
    }
  });

  test("build mode can update the latest plan without an approval action", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.some((tool) => tool.name === "submit_plan")) {
          return {
            toolCalls: [
              {
                name: "submit_plan",
                arguments: JSON.stringify({
                  goal: "Write greeting",
                  summary: "One task",
                  tasks: [{ id: "t1", title: "Write hello.ts", description: "Create the file", files: ["hello.ts"] }],
                }),
              },
            ],
          };
        }
        const toolNames = request.messages.filter((message) => message.role === "tool").map((message) => message.toolName);
        if (!toolNames.includes("update_task")) {
          return {
            toolCalls: [
              { id: "u1", name: "update_task", arguments: JSON.stringify({ taskId: "t1", status: "in_progress" }) },
              { id: "u2", name: "update_task", arguments: JSON.stringify({ taskId: "missing", status: "done" }) },
              { id: "u3", name: "update_task", arguments: JSON.stringify({ taskId: "t1", status: "bogus" }) },
              { id: "u4", name: "submit_plan", arguments: JSON.stringify({ goal: "x", summary: "y", tasks: [{ title: "z" }] }) },
            ],
          };
        }
        const updates = toolNames.filter((name) => name === "update_task").length;
        if (updates < 4) return { toolCalls: [{ id: "u5", name: "update_task", arguments: JSON.stringify({ taskId: "t1", status: "done", notes: "Implemented and verified" }) }] };
        return { text: "All tasks are done." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Add a greeting feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Build it", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.mode).toBe("build");
      expect(final.plan).toBeUndefined();
      const toolResults = final.messages.filter((message) => message.role === "tool");
      expect(toolResults.some((message) => message.content.includes('Task t1 "Write hello.ts" -> done.'))).toBe(true);
      expect(toolResults.some((message) => message.content.includes("Notes: Implemented and verified"))).toBe(true);
      expect(toolResults.some((message) => message.content.includes("current plan has been cleared"))).toBe(true);
      expect(toolResults.some((message) => message.content.includes('Task t1 "Write hello.ts" -> in_progress.'))).toBe(true);
      expect(eventsOfType(ctx.events, "plan.cleared")).toHaveLength(1);
      const cleared = eventsOfType(ctx.events, "plan.cleared")[0];
      expect(cleared?.plan.goal).toBe("Write greeting");
      expect(cleared?.plan.tasks[0]?.status).toBe("done");
      expect(cleared?.plan.tasks[0]?.notes).toBe("Implemented and verified");
      expect(final.planHistory).toHaveLength(1);
      expect(final.planHistory?.[0]?.id).toBe(cleared?.plan.id);
      expect(final.planHistory?.[0]?.tasks.every((task) => task.status === "done")).toBe(true);
      const buildRequest = ctx.adapter.requests.find((request) => request.tools.some((tool) => tool.name === "update_task"));
      expect(buildRequest?.messages[0].content).toContain("Current plan from Plan mode");
      expect(buildRequest?.messages[0].content).not.toContain("Approved plan");
    } finally {
      await ctx.cleanup();
    }
  });

  test("update_task without a plan returns a tool error", async () => {
    const ctx = await setupFakeEngine({
      steps: [
        { toolCalls: [{ id: "u1", name: "update_task", arguments: '{"taskId":"t1","status":"done"}' }] },
        { text: "No plan to update." },
      ],
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "do a task" });
      await ctx.engine.waitForIdle(session.id);
      const toolMessage = ctx.engine.getSession(session.id).messages.find((message) => message.role === "tool");
      expect(toolMessage?.isError).toBe(true);
      expect(toolMessage?.content).toContain("no plan");
      expect(ctx.engine.getSession(session.id).plan).toBeUndefined();
    } finally {
      await ctx.cleanup();
    }
  });

  test("legacy waiting plan sessions load as idle with their plan preserved", async () => {
    const { UncensoredCodeEngine } = await import("../src");
    const root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-plan-migration-"));
    const home = path.join(root, "home");
    const workspace = path.join(root, "workspace");
    mkdirSync(home, { recursive: true });
    mkdirSync(workspace, { recursive: true });
    const engine = new UncensoredCodeEngine({ homeDir: home, verificationGate: false });
    await engine.init();
    try {
      await engine.createProvider({ id: "demo", kind: "mock", models: ["uncensoredcode-demo"], defaultModel: "uncensoredcode-demo" });
      const session = await engine.createSession({ workspace });
      engine["store"].save({
        ...session,
        status: "waiting",
        mode: "plan",
        plan: {
          id: "plan_old",
          goal: "Old plan",
          summary: "Old summary",
          tasks: [{ id: "t1", title: "Old task", description: "Old", status: "pending" }],
          risks: [],
          approved: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as unknown as Plan,
      });
      await engine.close();
      const reloaded = new UncensoredCodeEngine({ homeDir: home, verificationGate: false });
      await reloaded.init();
      try {
        const loaded = reloaded.getSession(session.id);
        expect(loaded.status).toBe("idle");
        expect(loaded.plan?.goal).toBe("Old plan");
      } finally {
        await reloaded.close();
      }
    } finally {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        void 0;
      }
    }
  });

  test("first plan in a non-empty project requires a completed research subagent", async () => {
    let mainCalls = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request) => {
          if (!request.tools.some((tool) => tool.name === "submit_plan")) {
            return { text: "Discovery report: the project has a README and one entry module." };
          }
          mainCalls += 1;
          if (mainCalls === 1) {
            return {
              toolCalls: [
                {
                  id: "c1",
                  name: "submit_plan",
                  arguments: JSON.stringify({ goal: "Ship feature Y", summary: "Summary", tasks: [{ id: "t1", title: "Task", description: "Do it" }] }),
                },
              ],
            };
          }
          if (mainCalls === 2) {
            return {
              toolCalls: [
                {
                  id: "c2",
                  name: "subagent",
                  arguments: JSON.stringify({ title: "Discover project", task: "Inspect the project structure and tests.", access: "research" }),
                },
              ],
            };
          }
          return {
            toolCalls: [
              {
                id: "c3",
                name: "submit_plan",
                arguments: JSON.stringify({ goal: "Ship feature Y", summary: "Summary", tasks: [{ id: "t1", title: "Task", description: "Do it" }] }),
              },
            ],
          };
        },
      },
      "fake",
      { files: { "README.md": "# Project\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan feature Y", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      const toolResults = final.messages.filter((message) => message.role === "tool");
      expect(toolResults[0]?.isError).toBe(true);
      expect(toolResults[0]?.content).toContain("submit_plan rejected");
      expect(toolResults[0]?.content).toContain("research subagent");
      expect(toolResults.some((message) => message.toolName === "subagent" && !message.isError)).toBe(true);
      expect(final.plan?.goal).toBe("Ship feature Y");
      expect(final.plan?.tasks[0]?.status).toBe("pending");
      expect(final.subagents.some((agent) => agent.access === "research" && agent.status === "done")).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("plan history keeps only valid completed snapshots and skips the legacy active plan", () => {
    const createdAt = "2026-01-01T00:00:00.000Z";
    const completed: Plan = {
      id: "plan_hist",
      goal: "Historic goal",
      summary: "Historic summary",
      tasks: [{ id: "t1", title: "Done task", description: "Done", status: "done", files: ["a.ts"], notes: "ok" }],
      risks: ["risk"],
      createdAt,
      updatedAt: createdAt,
    };
    const record = normalizeSessionRecord({
      id: "ses-history",
      workspace: "/work/demo",
      plan: { ...completed, id: "plan_legacy" },
      planHistory: [
        completed,
        { ...completed, id: "plan_running", tasks: [{ ...completed.tasks[0], status: "in_progress" }] },
        { id: "plan_bad", tasks: "nope" },
        { ...completed, tasks: [{ id: 1 }] },
        { ...completed },
      ],
      messages: [],
    });
    expect(record?.plan).toBeUndefined();
    expect(record?.planHistory?.map((plan) => plan.id)).toEqual(["plan_hist"]);
    expect(record?.planHistory?.[0]?.tasks[0]?.files).toEqual(["a.ts"]);
    expect(record?.planHistory?.[0]?.risks).toEqual(["risk"]);
    expect(normalizeSessionRecord({ id: "ses-empty", workspace: "/work/demo", planHistory: [{ id: "x" }] })?.planHistory).toBeUndefined();
    const active = normalizeSessionRecord({
      id: "ses-active",
      workspace: "/work/demo",
      plan: {
        id: "plan_active",
        goal: "Active",
        summary: "Active",
        tasks: [{ id: "t1", title: "Pending", description: "Work", status: "pending", files: ["a.ts"] }],
        risks: [],
        createdAt,
        updatedAt: createdAt,
      },
    });
    expect(active?.plan?.tasks[0]?.status).toBe("pending");
    expect(active?.plan?.tasks[0]?.files).toEqual(["a.ts"]);
    const malformed = normalizeSessionRecord({
      id: "ses-malformed",
      workspace: "/work/demo",
      plan: { id: "plan_bad", tasks: [{ id: "t1", title: 5, status: "pending" }] },
    });
    expect(malformed?.plan).toBeUndefined();
    const checkpoint = { id: "cp1", label: "checkpoint", beforeSha: "aaa", messageIndex: 0, createdAt };
    const legacyUndone = normalizeSessionRecord({
      id: "ses-undone-legacy",
      workspace: "/work/demo",
      undone: [{ checkpoint, afterSha: "bbb", messages: [], undoneAt: createdAt, compactedUpTo: 0 }],
    });
    expect(legacyUndone?.undone[0]?.planState).toBeUndefined();
    const snapshotted = normalizeSessionRecord({
      id: "ses-undone-new",
      workspace: "/work/demo",
      undone: [{ checkpoint, afterSha: "bbb", messages: [], undoneAt: createdAt, compactedUpTo: 0, planState: true, plan: completed, planHistory: [completed] }],
    });
    expect(snapshotted?.undone[0]?.planState).toBe(true);
    expect(snapshotted?.undone[0]?.plan?.id).toBe("plan_hist");
    expect(snapshotted?.undone[0]?.planHistory?.[0]?.id).toBe("plan_hist");
  });

  test("retracting build turns reverts active progress and restores a plan that was just completed", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.some((tool) => tool.name === "submit_plan")) {
          return {
            toolCalls: [
              {
                name: "submit_plan",
                arguments: JSON.stringify({
                  goal: "Two step feature",
                  summary: "Two tasks",
                  tasks: [
                    { id: "t1", title: "First task", description: "Do first" },
                    { id: "t2", title: "Second task", description: "Do second" },
                  ],
                }),
              },
            ],
          };
        }
        const lastUserIndex = request.messages.findLastIndex((message) => message.role === "user");
        const userText = lastUserIndex >= 0 ? request.messages[lastUserIndex].content : "";
        const turnTools = request.messages
          .slice(lastUserIndex + 1)
          .filter((message) => message.role === "tool")
          .map((message) => message.toolName);
        if (turnTools.includes("update_task")) return { text: "Finished." };
        if (userText.includes("complete all")) {
          return {
            toolCalls: [
              { id: `u-${request.messages.length}-1`, name: "update_task", arguments: JSON.stringify({ taskId: "t1", status: "done", notes: "t1 done" }) },
              { id: `u-${request.messages.length}-2`, name: "update_task", arguments: JSON.stringify({ taskId: "t2", status: "done", notes: "t2 done" }) },
            ],
          };
        }
        if (userText.includes("do first")) {
          return {
            toolCalls: [
              { id: `u-${request.messages.length}-1`, name: "update_task", arguments: JSON.stringify({ taskId: "t1", status: "done", notes: "first done" }) },
            ],
          };
        }
        return { text: "Nothing to do." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Plan a two step feature", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "do first task", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      let current = ctx.engine.getSession(session.id);
      expect(current.plan?.tasks.map((task) => task.status)).toEqual(["done", "pending"]);
      const firstBuildUser = current.messages.filter((message) => message.role === "user").at(-1);
      if (!firstBuildUser) throw new Error("missing first build user message");
      await ctx.engine.retractMessage(session.id, { messageId: firstBuildUser.id });
      current = ctx.engine.getSession(session.id);
      expect(current.plan?.tasks.map((task) => task.status)).toEqual(["pending", "pending"]);
      expect(current.plan?.tasks[0]?.notes).toBeUndefined();
      expect(current.planHistory).toEqual([]);

      await ctx.engine.sendMessage(session.id, { text: "complete all tasks", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      current = ctx.engine.getSession(session.id);
      expect(current.plan).toBeUndefined();
      expect(current.planHistory).toHaveLength(1);
      expect(current.planHistory?.[0]?.updatedAt).toBeTruthy();
      const secondBuildUser = current.messages.filter((message) => message.role === "user").at(-1);
      if (!secondBuildUser) throw new Error("missing second build user message");
      await ctx.engine.retractMessage(session.id, { messageId: secondBuildUser.id });
      current = ctx.engine.getSession(session.id);
      expect(current.plan?.tasks.map((task) => task.status)).toEqual(["pending", "pending"]);
      expect(current.plan?.tasks[0]?.notes).toBeUndefined();
      expect(current.planHistory).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("legacy all-done plans and Ask access are migrated away on load", async () => {
    const { UncensoredCodeEngine } = await import("../src");
    const root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-plan-done-migration-"));
    const home = path.join(root, "home");
    const workspace = path.join(root, "workspace");
    mkdirSync(home, { recursive: true });
    mkdirSync(workspace, { recursive: true });
    writeFileSync(path.join(workspace, "README.md"), "hello\n", "utf8");
    const engine = new UncensoredCodeEngine({ homeDir: home, verificationGate: false });
    await engine.init();
    try {
      await engine.createProvider({ id: "demo", kind: "mock", models: ["uncensoredcode-demo"], defaultModel: "uncensoredcode-demo" });
      const session = await engine.createSession({ workspace });
      engine["store"].save({
        ...session,
        status: "idle",
        mode: "plan",
        access: "ask",
        plan: {
          id: "plan_done",
          goal: "Old finished plan",
          summary: "Finished",
          tasks: [{ id: "t1", title: "Done task", description: "Done", status: "done" }],
          risks: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });
      await engine.close();
      const reloaded = new UncensoredCodeEngine({ homeDir: home, verificationGate: false });
      await reloaded.init();
      try {
        const loaded = reloaded.getSession(session.id);
        expect(loaded.plan).toBeUndefined();
        expect(loaded.access).toBe("full");
        expect(loaded.mode).toBe("plan");
      } finally {
        await reloaded.close();
      }
    } finally {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      } catch {
        void 0;
      }
    }
  });
});
