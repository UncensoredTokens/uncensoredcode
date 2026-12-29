import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import type { CompactionSummary, Plan } from "@uncensoredcode/protocol";
import type { ChatRequest } from "@uncensoredcode/providers";
import {
  buildCompactionHandoff,
  buildSystemPrompt,
  computeCompactionCut,
  estimateContextTokens,
  fallbackCompactionSummary,
  mergeCompactionSummaries,
  parseCompactionSummary,
} from "../src";
import { buildSubagentSystemPrompt, buildSwarmWorkerSystemPrompt } from "../src/prompt";
import { eventsOfType, setupEngine, setupFakeEngine, waitForEventType, type FakeStep } from "./helpers";

function lastUserText(request: ChatRequest): string {
  for (let i = request.messages.length - 1; i >= 0; i--) {
    if (request.messages[i].role === "user") return request.messages[i].content;
  }
  return "";
}

const SUMMARY_JSON: CompactionSummary = {
  goal: "Ship notes.txt",
  constraints: ["Keep it short"],
  decisions: ["Store notes in notes.txt"],
  files: ["notes.txt"],
  changes: ["Created notes.txt"],
  tests: ["Manual check passed"],
  openTasks: ["Write more notes"],
  keyFacts: ["The file says hello"],
};

describe("compaction helpers", () => {
  test("estimateContextTokens grows with messages, tool calls, and tool schemas", () => {
    const tools = [{ name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } }];
    const base = estimateContextTokens([{ role: "user", content: "hello" }], []);
    const withTools = estimateContextTokens([{ role: "user", content: "hello" }], tools);
    const withMore = estimateContextTokens(
      [
        { role: "user", content: "hello" },
        { role: "assistant", content: "x".repeat(400), toolCalls: [{ id: "c1", name: "read", arguments: '{"path":"a.txt"}' }] },
      ],
      tools,
    );
    expect(base).toBeGreaterThan(0);
    expect(withTools).toBeGreaterThan(base);
    expect(withMore).toBeGreaterThan(withTools + 100);
  });

  test("computeCompactionCut keeps a recent tail, the latest user turn, and never splits tool calls", () => {
    const message = (role: "user" | "assistant" | "tool", content: string, extra: Record<string, unknown> = {}) => ({
      id: `m_${Math.random()}`,
      role,
      content,
      createdAt: new Date().toISOString(),
      ...extra,
    }) as never;
    const conversation = [
      message("user", "u1"),
      message("assistant", "a1"),
      message("user", "u2"),
      message("assistant", "", { toolCalls: [{ id: "c1", name: "read", arguments: "{}" }] }),
      message("tool", "result", { toolCallId: "c1", toolName: "read" }),
      message("assistant", "a2"),
      message("user", "u3"),
      message("assistant", "a3"),
    ];
    const cut = computeCompactionCut(conversation);
    expect(cut).toBe(5);
    expect(conversation[cut].role).not.toBe("tool");
    expect(conversation.slice(cut).length).toBeLessThanOrEqual(4);
    expect(conversation.slice(cut).some((m) => m.content === "u3")).toBe(true);
    expect(computeCompactionCut([message("user", "only")])).toBe(0);
    expect(computeCompactionCut([])).toBe(0);
    const toolAtStart = [
      message("user", "u1"),
      message("assistant", "", { toolCalls: [{ id: "c1", name: "read", arguments: "{}" }] }),
      message("assistant", "a1"),
      message("user", "u2"),
      message("assistant", "a2"),
      message("user", "u3"),
      message("assistant", "a3"),
    ];
    const toolCut = computeCompactionCut(toolAtStart);
    expect(toolAtStart[toolCut].role).not.toBe("tool");
    const longUserAtStart = [
      message("user", "the only user turn"),
      message("assistant", "a1"),
      message("user", "u2"),
      message("assistant", "a2"),
      message("user", "u3"),
      message("assistant", "a3"),
      message("assistant", "a4"),
      message("user", "u4"),
    ];
    const cutLong = computeCompactionCut(longUserAtStart);
    expect(cutLong === 0 || longUserAtStart[cutLong].role !== "tool").toBe(true);
  });

  test("parseCompactionSummary handles fenced and embedded JSON and rejects non-summaries", () => {
    const fenced = parseCompactionSummary(`Here you go:\n\`\`\`json\n${JSON.stringify(SUMMARY_JSON)}\n\`\`\`\nThanks`);
    expect(fenced).toEqual(SUMMARY_JSON);
    const partial = parseCompactionSummary('prefix {"goal":"G","files":"a.ts","keyFacts":["f1",3]} suffix');
    expect(partial?.goal).toBe("G");
    expect(partial?.files).toEqual(["a.ts"]);
    expect(partial?.keyFacts).toEqual(["f1", "3"]);
    expect(parseCompactionSummary("not json at all")).toBeUndefined();
    expect(parseCompactionSummary('{"unrelated":true}')).toBeUndefined();
    expect(parseCompactionSummary("[1,2,3]")).toBeUndefined();
  });

  test("mergeCompactionSummaries fills missing pieces from the fallback", () => {
    const fallback: CompactionSummary = { ...SUMMARY_JSON, goal: "Fallback goal", constraints: ["fallback"], tests: [] };
    const merged = mergeCompactionSummaries({ ...SUMMARY_JSON, goal: "", constraints: [], tests: [] }, fallback);
    expect(merged.goal).toBe("Fallback goal");
    expect(merged.constraints).toEqual(["fallback"]);
    expect(merged.decisions).toEqual(["Store notes in notes.txt"]);
    expect(merged.files).toEqual(["notes.txt"]);
    const mergedFallback = mergeCompactionSummaries({ ...SUMMARY_JSON, files: [], tests: [] }, fallback);
    expect(mergedFallback.files).toEqual(["notes.txt"]);
    expect(mergedFallback.tests).toEqual([]);
    expect(mergeCompactionSummaries(undefined, fallback)).toEqual(fallback);
  });

  test("fallbackCompactionSummary derives facts from tool calls and results", () => {
    const now = new Date().toISOString();
    const messages = [
      { id: "1", role: "user" as const, content: "Create src/a.ts and test it", createdAt: now },
      {
        id: "2",
        role: "assistant" as const,
        content: "",
        toolCalls: [{ id: "c1", name: "write", arguments: '{"path":"src/a.ts","content":"x"}' }],
        createdAt: now,
      },
      { id: "3", role: "tool" as const, content: "Wrote 1 bytes to src/a.ts.", toolCallId: "c1", toolName: "write", createdAt: now },
      { id: "4", role: "assistant" as const, content: "Created src/a.ts.", createdAt: now },
      {
        id: "5",
        role: "assistant" as const,
        content: "",
        toolCalls: [{ id: "c2", name: "bash", arguments: '{"command":"bun test"}' }],
        createdAt: now,
      },
      { id: "6", role: "tool" as const, content: "Error: failed", toolCallId: "c2", toolName: "bash", isError: true, createdAt: now },
    ];
    const plan: Plan = {
      id: "p1",
      goal: "Improve a.ts",
      summary: "s",
      approved: true,
      createdAt: now,
      updatedAt: now,
      risks: [],
      tasks: [
        { id: "t1", title: "Write a.ts", description: "d", status: "done", files: ["src/a.ts"] },
        { id: "t2", title: "Run tests", description: "d", status: "pending" },
      ],
    };
    const summary = fallbackCompactionSummary(messages, plan, ["pin"]);
    expect(summary.goal).toBe("Create src/a.ts and test it");
    expect(summary.decisions).toContain("Created src/a.ts.");
    expect(summary.files).toContain("src/a.ts");
    expect(summary.changes).toContain("Wrote src/a.ts");
    expect(summary.tests).toEqual(["bun test (failed)"]);
    expect(summary.openTasks).toEqual(["t2: Run tests (pending)"]);
    expect(summary.keyFacts.some((fact) => fact.includes("bash error"))).toBe(true);
    expect(summary.keyFacts.some((fact) => fact.includes("Plan goal: Improve a.ts"))).toBe(true);
  });

  test("buildCompactionHandoff includes summary lists, pinned facts, and approved plans", () => {
    const plan: Plan = {
      id: "p1",
      goal: "Do the thing",
      summary: "Plan summary",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      risks: [],
      tasks: [{ id: "t1", title: "First task", description: "desc", status: "in_progress" }],
    };
    const handoff = buildCompactionHandoff(SUMMARY_JSON, ["Always run tests"], plan);
    expect(handoff).toContain("[UNCENSOREDCODE_COMPACTION_SUMMARY]");
    expect(handoff).toContain("Goal: Ship notes.txt");
    expect(handoff).toContain("- Store notes in notes.txt");
    expect(handoff).toContain("- Manual check passed");
    expect(handoff).toContain("Pinned facts:\n- Always run tests");
    expect(handoff).toContain("Current plan:");
    expect(handoff).toContain("- [in_progress] t1: First task");
    expect(handoff).toContain("[/UNCENSOREDCODE_COMPACTION_SUMMARY]");
    expect(buildCompactionHandoff(SUMMARY_JSON, [])).not.toContain("Current plan:");
    const planPrompt = buildSystemPrompt("plan", "/tmp/ws");
    expect(planPrompt).toContain("[UNCENSOREDCODE_PLAN_MODE]");
    expect(planPrompt).toContain("You never modify files");
    expect(planPrompt).toContain("OWASP Top 10:2025");
    expect(planPrompt).not.toContain("`ls -l`");
    const buildPrompt = buildSystemPrompt("build", "/tmp/ws");
    expect(buildPrompt).toContain("Build standards");
    expect(buildPrompt).toContain("OWASP Top 10:2025 review gates");
    expect(buildPrompt).toContain("Verification is mandatory");
    expect(buildPrompt).toContain("Never invent directory or file names");
    const researchPrompt = buildSubagentSystemPrompt({ title: "Probe", task: "probe the folder", access: "research", workspace: "/tmp/ws", mode: "plan" });
    expect(researchPrompt).toContain("locate it first with glob");
    const workspacePrompt = buildSubagentSystemPrompt({ title: "Probe", task: "probe the folder", access: "workspace", workspace: "/tmp/ws", mode: "build" });
    expect(workspacePrompt).toContain("`ls -l`");
    const workerPrompt = buildSwarmWorkerSystemPrompt(
      { id: "t1", title: "Probe", description: "", role: "implementer", files: [], acceptance: [], dependsOn: [] },
      "/tmp/wt",
      "goal",
    );
    expect(workerPrompt).toContain("`ls -l`");
  });
});

describe("manual compaction", () => {
  test("summarizes earlier messages with the provider, shrinks context, and keeps working", async () => {
    let chatCalls = 0;
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.length === 0) return { text: JSON.stringify(SUMMARY_JSON) };
        const last = request.messages[request.messages.length - 1];
        const userText = lastUserText(request);
        if (last.role === "user") {
          if (userText.includes("Create notes")) {
            return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "notes.txt", content: "hello\n" }) }] };
          }
          if (userText.includes("Read notes")) {
            return { toolCalls: [{ name: "read", arguments: JSON.stringify({ path: "notes.txt" }) }] };
          }
          chatCalls += 1;
          return { text: `Acknowledged: ${userText.slice(0, 40)}` };
        }
        if (last.toolName === "write") return { text: "Created notes.txt with a short greeting." };
        return { text: "notes.txt contains the word hello." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.updateSession(session.id, { pinnedFacts: ["Pin: never delete notes.txt"] });
      await ctx.engine.sendMessage(session.id, { text: `Create notes.txt and write it down. ${"Extra context for the first run. ".repeat(25)}`, autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Read notes.txt and summarize it", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Give me a status update", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const before = ctx.engine.getSession(session.id);
      expect(before.messages.length).toBe(10);
      expect(existsSync(path.join(ctx.workspace, "notes.txt"))).toBe(true);

      const eventsBefore = ctx.events.length;
      const { compaction, session: compacted } = await ctx.engine.compact(session.id, { instructions: "Focus on files and tests" });
      expect(compaction.reason).toBe("manual");
      expect(compaction.summary).toEqual(SUMMARY_JSON);
      expect(compaction.removedMessageCount).toBe(7);
      expect(compaction.beforeTokens).toBeGreaterThan(0);
      expect(compaction.afterTokens).toBeLessThan(compaction.beforeTokens);
      expect(compacted.messages.length).toBe(10);
      expect(compacted.compactions.length).toBe(1);
      expect(compacted.compactions[0].id).toBe(compaction.id);

      const compactionEvents = ctx.events.slice(eventsBefore);
      const startedEvent = compactionEvents.find((e) => e.type === "compaction.started");
      expect(startedEvent && startedEvent.type === "compaction.started" ? startedEvent.reason : "").toBe("manual");
      expect(startedEvent && startedEvent.type === "compaction.started" ? startedEvent.beforeTokens : 0).toBe(compaction.beforeTokens);
      const completedEvent = compactionEvents.find((e) => e.type === "compaction.completed");
      expect(completedEvent && completedEvent.type === "compaction.completed" ? completedEvent.compaction.id : "").toBe(compaction.id);

      const compactionRequest = ctx.adapter.requests.find((r) => r.tools.length === 0);
      expect(compactionRequest).toBeDefined();
      if (compactionRequest) {
        expect(compactionRequest.messages[0].role).toBe("system");
        expect(compactionRequest.messages[0].content).toContain("compact conversation history");
        const prompt = compactionRequest.messages[1].content;
        expect(prompt).toContain("[UNCENSOREDCODE_COMPACT]");
        expect(prompt).toContain("Messages to summarize: 7");
        expect(prompt).toContain("Focus on files and tests");
        expect(prompt).toContain("Transcript:");
        expect(prompt).toContain("[user]");
        expect(prompt).toContain("Create notes.txt and write it down");
        expect(prompt).toContain("Read notes.txt and summarize it");
        expect(prompt).not.toContain("Give me a status update");
      }

      await ctx.engine.sendMessage(session.id, { text: "Final check please", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const finalRequest = ctx.adapter.requests[ctx.adapter.requests.length - 1];
      const finalEstimate = estimateContextTokens(finalRequest.messages, finalRequest.tools);
      const finalSession = ctx.engine.getSession(session.id);
      const uncompactedMessages = [
        { role: "system", content: finalRequest.messages[0].content },
        ...finalSession.messages.slice(0, 11).map((m) => ({ role: m.role, content: m.content, toolCalls: m.toolCalls })),
      ];
      expect(finalEstimate).toBeLessThan(estimateContextTokens(uncompactedMessages, finalRequest.tools));
      expect(finalRequest.messages[0].role).toBe("system");
      expect(finalRequest.messages[1].role).toBe("user");
      const handoff = finalRequest.messages[1].content;
      expect(handoff).toContain("[UNCENSOREDCODE_COMPACTION_SUMMARY]");
      expect(handoff).toContain("Goal: Ship notes.txt");
      expect(handoff).toContain("- Store notes in notes.txt");
      expect(handoff).toContain("- The file says hello");
      expect(handoff).toContain("Pinned facts:");
      expect(handoff).toContain("Pin: never delete notes.txt");
      expect(finalRequest.messages.length).toBe(1 + 1 + (10 - compaction.removedMessageCount) + 1);
      expect(finalRequest.messages[2].content).toBe(before.messages[compaction.removedMessageCount].content);
      expect(finalRequest.messages[2].role).toBe("assistant");
      expect(finalRequest.messages[2].content).toBe("notes.txt contains the word hello.");
      expect(finalRequest.messages.every((m) => !m.content.includes("Created notes.txt with a short greeting."))).toBe(true);
      expect(finalRequest.messages.every((m) => !m.content.includes("Create notes.txt and write it down"))).toBe(true);
      expect(finalRequest.messages[finalRequest.messages.length - 1].content).toBe("Final check please");
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.length).toBe(12);
      expect(final.messages[final.messages.length - 1].content).toContain("Acknowledged: Final check please");
      expect(final.compactions.length).toBe(1);
    } finally {
      await ctx.cleanup();
    }
  });

  test("includes the current plan state in the handoff after compaction", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.length === 0) return { text: JSON.stringify({ ...SUMMARY_JSON, goal: "Plan work summary" }) };
        const last = request.messages[request.messages.length - 1];
        if (request.tools.some((t) => t.name === "submit_plan") && last.role === "user") {
          return {
            toolCalls: [
              {
                name: "submit_plan",
                arguments: JSON.stringify({
                  goal: "Plan the work",
                  summary: "A single task",
                  tasks: [{ id: "t1", title: "Do the work", description: "Complete the work", files: ["work.txt"] }],
                }),
              },
            ],
          };
        }
        if (last.role === "user") return { text: "Working on the approved plan." };
        return { text: "Plan submitted." };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Please plan the work", mode: "plan" });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.updateSession(session.id, { pinnedFacts: ["Always use Bun"] });
      expect(ctx.engine.getSession(session.id).status).toBe("idle");
      await ctx.engine.sendMessage(session.id, { text: "Implement the current plan", mode: "build" });
      await ctx.engine.waitForIdle(session.id);
      const afterBuild = ctx.engine.getSession(session.id);
      expect(afterBuild.plan?.goal).toBe("Plan the work");
      expect(afterBuild.messages.length).toBe(5);
      await ctx.engine.sendMessage(session.id, { text: "One more thing", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const compaction = await ctx.engine.compact(session.id);
      expect(compaction.compaction.summary.goal).toBe("Plan work summary");
      await ctx.engine.sendMessage(session.id, { text: "Continue the plan", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const request = ctx.adapter.requests[ctx.adapter.requests.length - 1];
      const handoff = request.messages[1].content;
      expect(handoff).toContain("[UNCENSOREDCODE_COMPACTION_SUMMARY]");
      expect(handoff).toContain("Pinned facts:");
      expect(handoff).toContain("Always use Bun");
      expect(handoff).toContain("Current plan:");
      expect(handoff).toContain("Plan: Plan the work");
      expect(handoff).toContain("- [pending] t1: Do the work");
      expect(handoff).toContain("[/UNCENSOREDCODE_COMPACTION_SUMMARY]");
    } finally {
      await ctx.cleanup();
    }
  });

  test("falls back to a deterministic summary when the model does not return JSON", async () => {
    let chatCalls = 0;
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.length === 0) return { text: "I am sorry, I cannot produce JSON right now." };
        chatCalls += 1;
        if (chatCalls === 1) return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "src/a.ts", content: "export const a = 1;\n" }) }] };
        if (chatCalls === 2) return { text: "Created src/a.ts." };
        if (chatCalls === 3) return { toolCalls: [{ name: "bash", arguments: JSON.stringify({ command: "echo test passed" }) }] };
        if (chatCalls === 4) return { text: "All tests pass." };
        return { text: "Sounds good." };
      },
    });
    try {
      ctx.engine.updateConfig({ permissions: { bash: "allow" } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Create src/a.ts and test it", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Run the tests now", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Summarize what happened", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const before = ctx.engine.getSession(session.id);
      expect(before.messages.length).toBe(10);
      const result = await ctx.engine.compact(session.id);
      const summary = result.compaction.summary;
      expect(result.compaction.removedMessageCount).toBe(7);
      expect(summary.goal).toBe("Create src/a.ts and test it");
      expect(summary.files).toContain("src/a.ts");
      expect(summary.changes).toContain("Wrote src/a.ts");
      expect(summary.decisions.some((decision) => decision.includes("Created src/a.ts."))).toBe(true);
      expect(summary.tests).toEqual(["echo test passed (passed)"]);
      expect(summary.keyFacts.some((fact) => fact.includes("earlier messages were summarized"))).toBe(true);
      expect(result.compaction.afterTokens).toBeLessThan(result.compaction.beforeTokens);
    } finally {
      await ctx.cleanup();
    }
  });

  test("works with the mock provider using its JSON summary response", async () => {
    const ctx = await setupEngine();
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts with a greeting", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Explain README.md", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const before = ctx.engine.getSession(session.id);
      expect(before.messages.length).toBe(8);
      const { compaction, session: compacted } = await ctx.engine.compact(session.id);
      expect(compaction.reason).toBe("manual");
      expect(compaction.summary.goal).toContain("Create hello.ts");
      expect(compaction.summary.files).toContain("hello.ts");
      expect(compaction.removedMessageCount).toBe(4);
      expect(compacted.compactions.length).toBe(1);
      expect(compaction.afterTokens).toBeLessThan(compaction.beforeTokens);
      await ctx.engine.sendMessage(session.id, { text: "hello", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages[final.messages.length - 1].content).toContain("UncensoredCode Demo");
      expect(eventsOfType(ctx.events, "compaction.completed").length).toBe(1);
    } finally {
      await ctx.cleanup();
    }
  });

  test("errors when there is nothing to compact or the session is busy", async () => {
    const ctx = await setupFakeEngine({ steps: [{ hang: true }] });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await expect(ctx.engine.compact(session.id)).rejects.toMatchObject({ code: "nothing_to_compact", status: 400 });
      await ctx.engine.sendMessage(session.id, { text: "hang" });
      await waitForEventType(ctx.events, "run.started");
      await expect(ctx.engine.compact(session.id)).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await ctx.engine.cancel(session.id);
      await expect(ctx.engine.compact(session.id)).rejects.toMatchObject({ code: "nothing_to_compact" });
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("auto-compaction", () => {
  test("compacts automatically before a provider call when the context window threshold is exceeded", async () => {
    let chatCalls = 0;
    const steps = (request: ChatRequest): FakeStep => {
      if (request.tools.length === 0) {
        return {
          text: JSON.stringify({
            goal: "Auto compacted work",
            constraints: [],
            decisions: ["Auto decision recorded"],
            files: [],
            changes: [],
            tests: [],
            openTasks: [],
            keyFacts: ["Auto fact from summary"],
          }),
        };
      }
      chatCalls += 1;
      return { text: `Answer number ${chatCalls} to the user with a few words.` };
    };
    const ctx = await setupFakeEngine({ steps, contextWindow: 1000 });
    try {
      ctx.engine.updateConfig({ compaction: { enabled: false, threshold: 0.5, reservedOutputTokens: 512 } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      const longMessage = `Long opening request: ${"context ".repeat(600)}`;
      await ctx.engine.sendMessage(session.id, { text: longMessage });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "second question" });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "third question" });
      await ctx.engine.waitForIdle(session.id);
      expect(ctx.engine.getSession(session.id).messages.length).toBe(6);
      expect(ctx.engine.getSession(session.id).compactions).toEqual([]);
      const requestBefore = ctx.adapter.requests[ctx.adapter.requests.length - 1];
      const estimateBefore = estimateContextTokens(requestBefore.messages, requestBefore.tools);
      expect(estimateBefore).toBeGreaterThan(1000);

      ctx.engine.updateConfig({ compaction: { enabled: true } });
      const callsBefore = ctx.adapter.callCount();
      await ctx.engine.sendMessage(session.id, { text: "fourth question" });
      await ctx.engine.waitForIdle(session.id);
      const auto = ctx.engine.getSession(session.id);
      expect(auto.status).toBe("idle");
      expect(auto.compactions.length).toBe(1);
      const record = auto.compactions[0];
      expect(record.reason).toBe("auto");
      expect(record.removedMessageCount).toBe(3);
      expect(record.summary.goal).toBe("Auto compacted work");
      expect(record.afterTokens).toBeLessThan(record.beforeTokens);
      const startedEvents = eventsOfType(ctx.events, "compaction.started");
      expect(startedEvents.length).toBe(1);
      expect(startedEvents[0].reason).toBe("auto");
      expect(startedEvents[0].runId).toBeTruthy();
      expect(startedEvents[0].sessionId).toBe(session.id);
      const completedEvents = eventsOfType(ctx.events, "compaction.completed");
      expect(completedEvents.length).toBe(1);
      expect(completedEvents[0].compaction.id).toBe(record.id);
      expect(ctx.adapter.callCount()).toBe(callsBefore + 2);
      const compactionRequest = ctx.adapter.requests[callsBefore];
      expect(compactionRequest.tools).toEqual([]);
      expect(compactionRequest.messages[1].content).toContain("[UNCENSOREDCODE_COMPACT]");
      expect(compactionRequest.messages[1].content).toContain("Messages to summarize: 3");
      const mainRequest = ctx.adapter.requests[callsBefore + 1];
      expect(mainRequest.tools.length).toBeGreaterThan(0);
      expect(mainRequest.messages[1].content).toContain("[UNCENSOREDCODE_COMPACTION_SUMMARY]");
      expect(mainRequest.messages[1].content).toContain("Auto decision recorded");
      expect(mainRequest.messages[1].content).toContain("Auto fact from summary");
      expect(mainRequest.messages.some((m) => m.content === longMessage)).toBe(false);
      expect(mainRequest.messages[mainRequest.messages.length - 1].content).toBe("fourth question");
      const estimateAfter = estimateContextTokens(mainRequest.messages, mainRequest.tools);
      expect(estimateAfter).toBeLessThan(estimateBefore);
      const messagesAfter = ctx.engine.getSession(session.id).messages;
      expect(messagesAfter.length).toBe(8);
      expect(messagesAfter[0].content).toBe(longMessage);

      await ctx.engine.sendMessage(session.id, { text: "fifth question" });
      await ctx.engine.waitForIdle(session.id);
      const afterSecond = ctx.engine.getSession(session.id);
      expect(afterSecond.compactions.length).toBe(2);
      expect(afterSecond.compactions[1].reason).toBe("auto");
      expect(afterSecond.compactions[1].removedMessageCount).toBe(2);
      expect(afterSecond.compactions[1].summary.goal).toBe("Auto compacted work");
      const lastMainRequest = ctx.adapter.requests[ctx.adapter.requests.length - 1];
      expect(lastMainRequest.messages[1].content).toContain("[UNCENSOREDCODE_COMPACTION_SUMMARY]");
      expect(lastMainRequest.messages[1].content).not.toContain(longMessage);
      expect(lastMainRequest.messages.some((m) => m.content === "second question")).toBe(false);
      expect(lastMainRequest.messages.some((m) => m.content === "third question")).toBe(false);
      expect(lastMainRequest.messages.some((m) => m.content === "fourth question")).toBe(true);
      expect(lastMainRequest.messages[lastMainRequest.messages.length - 1].content).toBe("fifth question");
    } finally {
      await ctx.cleanup();
    }
  });

  test("does not auto-compact below the threshold or with fewer than six messages", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        if (request.tools.length === 0) return { text: "{}" };
        return { text: "short answer" };
      },
      contextWindow: 100000,
    });
    try {
      ctx.engine.updateConfig({ compaction: { enabled: true, threshold: 0.78, reservedOutputTokens: 8192 } });
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      for (const text of ["one", "two", "three", "four"]) {
        await ctx.engine.sendMessage(session.id, { text });
        await ctx.engine.waitForIdle(session.id);
      }
      const state = ctx.engine.getSession(session.id);
      expect(state.messages.length).toBe(8);
      expect(state.compactions).toEqual([]);
      expect(eventsOfType(ctx.events, "compaction.started").length).toBe(0);
      expect(ctx.adapter.requests.every((r) => r.tools.length > 0)).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("clamps compaction state when a run is undone and stays consistent", async () => {
    const ctx = await setupEngine();
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts with a greeting", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.sendMessage(session.id, { text: "Explain README.md", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.compact(session.id);
      expect(ctx.engine.getSession(session.id).compactions.length).toBe(1);
      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(true);
      expect(undone.session.messages.length).toBe(4);
      expect(undone.session.checkpoints.length).toBe(1);
      await ctx.engine.sendMessage(session.id, { text: "hello", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages[final.messages.length - 1].content).toContain("UncensoredCode Demo");
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toContain("greet");
    } finally {
      await ctx.cleanup();
    }
  });
});
