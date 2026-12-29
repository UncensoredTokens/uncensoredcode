import { describe, expect, test } from "bun:test";
import type { ProviderConfig } from "@uncensoredcode/protocol";
import {
  COMPACT_MARKER,
  MOCK_MODEL_ID,
  PLAN_MODE_MARKER,
  ProviderError,
  SWARM_PLAN_MARKER,
  createProviderAdapter,
  createMockAdapter,
  type ChatMessage,
  type ChatRequest,
  type ChatTool,
  type ProviderStreamEvent,
} from "../src";

const config: ProviderConfig = {
  id: "demo",
  name: "UncensoredCode Demo",
  kind: "mock",
  preset: "mock",
  baseUrl: "mock://demo",
  models: ["uncensoredcode-demo"],
  defaultModel: "uncensoredcode-demo",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const baseTools: ChatTool[] = [
  { name: "read", description: "read", parameters: { type: "object" } },
  { name: "write", description: "write", parameters: { type: "object" } },
  { name: "edit", description: "edit", parameters: { type: "object" } },
  { name: "glob", description: "glob", parameters: { type: "object" } },
  { name: "grep", description: "grep", parameters: { type: "object" } },
  { name: "bash", description: "bash", parameters: { type: "object" } },
  { name: "update_task", description: "update", parameters: { type: "object" } },
];

const planTools: ChatTool[] = [
  { name: "read", description: "read", parameters: { type: "object" } },
  { name: "glob", description: "glob", parameters: { type: "object" } },
  { name: "grep", description: "grep", parameters: { type: "object" } },
  { name: "submit_plan", description: "submit", parameters: { type: "object" } },
];

interface Assembled {
  events: ProviderStreamEvent[];
  text: string;
  reasoning: string;
  calls: Array<{ id: string; name: string; arguments: string }>;
  usage: ProviderStreamEvent | undefined;
  done: Extract<ProviderStreamEvent, { type: "done" }> | undefined;
  toolDeltas: number;
}

async function run(adapter: ReturnType<typeof createProviderAdapter>, request: ChatRequest, signal?: AbortSignal): Promise<Assembled> {
  const events: ProviderStreamEvent[] = [];
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  let text = "";
  let reasoning = "";
  let usage: ProviderStreamEvent | undefined;
  let done: Extract<ProviderStreamEvent, { type: "done" }> | undefined;
  let toolDeltas = 0;
  for await (const event of adapter.stream(request, signal)) {
    events.push(event);
    if (event.type === "text_delta") text += event.delta;
    else if (event.type === "reasoning_delta") reasoning += event.delta;
    else if (event.type === "tool_call_delta") {
      toolDeltas += 1;
      const current = calls.get(event.index) ?? { id: "", name: "", arguments: "" };
      if (event.id && !current.id) current.id = event.id;
      if (event.name) current.name += event.name;
      if (event.argumentsDelta) current.arguments += event.argumentsDelta;
      calls.set(event.index, current);
    } else if (event.type === "usage") usage = event;
    else if (event.type === "done") done = event;
  }
  return { events, text, reasoning, calls: [...calls.values()], usage, done, toolDeltas };
}

function buildRequest(messages: ChatMessage[], tools: ChatTool[] = baseTools): ChatRequest {
  return { model: MOCK_MODEL_ID, messages, tools };
}

describe("mock adapter metadata", () => {
  test("lists the UncensoredCode Demo model", async () => {
    const adapter = createProviderAdapter(config);
    const result = await adapter.listModels();
    expect(result.source).toBe("mock");
    expect(result.models.length).toBe(1);
    const model = result.models[0];
    expect(model.id).toBe("uncensoredcode-demo");
    expect(model.name).toBe("UncensoredCode Demo");
    expect(model.contextWindow).toBe(128000);
    expect(model.capabilities).toEqual({ tools: true, reasoning: true, vision: false, streaming: true });
    const tested = await adapter.test();
    expect(tested.ok).toBe(true);
    expect(tested.message).toContain("offline");
  });
});

describe("mock adapter behavior", () => {
  test("returns swarm plan JSON for markers", async () => {
    const adapter = createMockAdapter(config);
    const result = await run(
      adapter,
      buildRequest([
        { role: "system", content: "planner" },
        { role: "user", content: `${SWARM_PLAN_MARKER}\nGoal: build hello module and tests` },
      ]),
    );
    expect(result.calls.length).toBe(0);
    const plan = JSON.parse(result.text) as { tasks: Array<Record<string, unknown>> };
    expect(plan.tasks.length).toBeGreaterThanOrEqual(2);
    expect(plan.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(plan.tasks[0].files).toEqual(["hello.ts"]);
    expect(plan.tasks[1].files).toEqual(["hello.test.ts"]);
    expect(plan.tasks[1].dependsOn).toEqual(["t1"]);
    expect(result.done?.finishReason).toBe("stop");
    expect(result.toolDeltas).toBe(0);
  });

  test("submits a plan via submit_plan in plan mode", async () => {
    const adapter = createMockAdapter(config);
    const result = await run(
      adapter,
      buildRequest(
        [
          { role: "system", content: `You are UncensoredCode\n${PLAN_MODE_MARKER}\nPLAN MODE` },
          { role: "user", content: "Add a greeting module to hello.ts with tests" },
        ],
        planTools,
      ),
    );
    expect(result.calls.length).toBe(1);
    expect(result.calls[0].name).toBe("submit_plan");
    expect(result.calls[0].id).toBe("call_demo_plan");
    expect(result.text).toBe("");
    expect(result.done?.finishReason).toBe("tool_calls");
    const args = JSON.parse(result.calls[0].arguments) as { goal: string; summary: string; tasks: Array<Record<string, unknown>>; risks: string[] };
    expect(args.goal).toContain("hello.ts");
    expect(args.summary.length).toBeGreaterThan(10);
    expect(args.tasks.length).toBeGreaterThanOrEqual(2);
    expect(args.tasks[0].id).toBe("t1");
    expect(args.tasks[0].dependsOn).toEqual([]);
    expect(args.tasks[1].files).toEqual(["hello.ts"]);
    expect(Array.isArray(args.risks)).toBe(true);
    expect(result.toolDeltas).toBeGreaterThan(2);
  });

  test("writes a sensible file when asked to create something", async () => {
    const adapter = createMockAdapter(config);
    const result = await run(
      adapter,
      buildRequest([
        { role: "system", content: "build mode" },
        { role: "user", content: "Please create hello.ts with a greeting function" },
      ]),
    );
    expect(result.calls.length).toBe(1);
    expect(result.calls[0].name).toBe("write");
    const args = JSON.parse(result.calls[0].arguments) as { path: string; content: string };
    expect(args.path).toBe("hello.ts");
    expect(args.content).toContain("export function greet");
    expect(result.done?.finishReason).toBe("tool_calls");
    expect(result.usage?.type).toBe("usage");
  });

  test("writes a matching test file when asked for hello.test.ts", async () => {
    const adapter = createMockAdapter(config);
    const result = await run(
      adapter,
      buildRequest([
        { role: "system", content: "build mode" },
        { role: "user", content: "Files you own: hello.test.ts\n\nCreate and implement this task: Create hello.test.ts" },
      ]),
    );
    expect(result.calls.length).toBe(1);
    const args = JSON.parse(result.calls[0].arguments) as { path: string; content: string };
    expect(args.path).toBe("hello.test.ts");
    expect(args.content).toContain('from "bun:test"');
    expect(args.content).toContain("greet");
  });

  test("summarizes after a tool result instead of calling tools again", async () => {
    const adapter = createMockAdapter(config);
    const result = await run(
      adapter,
      buildRequest([
        { role: "system", content: "build mode" },
        { role: "user", content: "create hello.ts" },
        { role: "assistant", content: "", toolCalls: [{ id: "call_demo_write", name: "write", arguments: "{}" }] },
        { role: "tool", content: "Wrote 128 bytes to hello.ts.", toolCallId: "call_demo_write", toolName: "write" },
      ]),
    );
    expect(result.calls.length).toBe(0);
    expect(result.text).toContain("hello.ts");
    expect(result.text).toContain("128 bytes");
    expect(result.done?.finishReason).toBe("stop");
  });

  test("reads README.md or package.json for inspection requests", async () => {
    const adapter = createMockAdapter(config);
    const readme = await run(adapter, buildRequest([{ role: "system", content: "build" }, { role: "user", content: "Read README.md and explain the project" }]));
    expect(readme.calls.length).toBe(1);
    expect(readme.calls[0].name).toBe("read");
    expect(JSON.parse(readme.calls[0].arguments)).toEqual({ path: "README.md" });
    const pkg = await run(adapter, buildRequest([{ role: "system", content: "build" }, { role: "user", content: "Inspect package.json" }]));
    expect(pkg.calls.length).toBe(1);
    expect(pkg.calls[0].name).toBe("read");
    expect(JSON.parse(pkg.calls[0].arguments)).toEqual({ path: "package.json" });
  });

  test("finishes with text when the read tool result is an error", async () => {
    const adapter = createMockAdapter(config);
    const result = await run(
      adapter,
      buildRequest([
        { role: "system", content: "build" },
        { role: "user", content: "read README.md" },
        { role: "assistant", content: "", toolCalls: [{ id: "call_demo_read", name: "read", arguments: '{"path":"README.md"}' }] },
        { role: "tool", content: "Error: File not found: README.md", toolCallId: "call_demo_read", toolName: "read", isError: true },
      ]),
    );
    expect(result.calls.length).toBe(0);
    expect(result.text.toLowerCase()).toContain("couldn't read");
    expect(result.done?.finishReason).toBe("stop");
  });

  test("answers simple greetings and questions without tools", async () => {
    const adapter = createMockAdapter(config);
    const hello = await run(adapter, buildRequest([{ role: "system", content: "build" }, { role: "user", content: "hello" }]));
    expect(hello.calls.length).toBe(0);
    expect(hello.text.length).toBeGreaterThan(10);
    expect(hello.reasoning.length).toBeGreaterThan(5);
    const question = await run(adapter, buildRequest([{ role: "system", content: "build" }, { role: "user", content: "What is the meaning of life?" }]));
    expect(question.calls.length).toBe(0);
    expect(question.text.length).toBeGreaterThan(10);
  });

  test("returns a compaction summary JSON for compaction prompts", async () => {
    const adapter = createMockAdapter(config);
    const prompt = [
      COMPACT_MARKER,
      "Summarize the earlier conversation.",
      "Messages to summarize: 12",
      "Goal or topic: Build hello.ts",
      "Transcript:",
      "[user] create hello.ts",
      "[assistant] (tool call call_1: write({\"path\":\"hello.ts\"}))",
    ].join("\n");
    const result = await run(adapter, buildRequest([{ role: "system", content: "compact" }, { role: "user", content: prompt }], []));
    expect(result.calls.length).toBe(0);
    const summary = JSON.parse(result.text) as Record<string, unknown>;
    expect(summary.goal).toBe("Build hello.ts");
    expect(summary.files).toContain("hello.ts");
    expect(String((summary.keyFacts as string[])[0])).toContain("12");
  });

  test("is deterministic and always emits usage and done", async () => {
    const adapter = createMockAdapter(config);
    const request = buildRequest([{ role: "system", content: "build" }, { role: "user", content: "create hello.ts" }]);
    const first = await run(adapter, request);
    const second = await run(adapter, request);
    expect(first.events).toEqual(second.events);
    expect(first.usage?.type).toBe("usage");
    expect(first.done?.type).toBe("done");
    expect(first.done?.usage?.totalTokens).toBeGreaterThan(0);
    expect(first.done?.usage?.totalTokens).toBe((first.done?.usage?.inputTokens ?? 0) + (first.done?.usage?.outputTokens ?? 0));
    expect(first.done?.providerMeta?.provider).toBe("uncensoredcode-demo");
    expect(first.done?.providerMeta?.finishReason).toBe("tool_calls");
  });

  test("respects an aborted signal before and during streaming", async () => {
    const adapter = createMockAdapter(config);
    const request = buildRequest([{ role: "system", content: "build" }, { role: "user", content: "create hello.ts" }]);
    const pre = new AbortController();
    pre.abort();
    let error: unknown;
    try {
      await run(adapter, request, pre.signal);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("aborted");

    const mid = new AbortController();
    const events: ProviderStreamEvent[] = [];
    error = undefined;
    try {
      for await (const event of adapter.stream(request, mid.signal)) {
        events.push(event);
        if (events.length === 2) mid.abort();
      }
    } catch (err) {
      error = err;
    }
    expect(events.length).toBe(2);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("aborted");
  });
});
