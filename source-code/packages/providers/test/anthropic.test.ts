import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ProviderConfig } from "@uncensoredcode/protocol";
import {
  ANTHROPIC_VERSION,
  ProviderError,
  buildAnthropicRequestBody,
  createAnthropicAdapter,
  createProviderAdapter,
  mapAnthropicFinishReason,
  parseAnthropicStream,
  type ChatRequest,
  type ProviderStreamEvent,
} from "../src";

function makeConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: "claude",
    name: "Anthropic",
    kind: "anthropic",
    preset: "anthropic",
    baseUrl: "http://127.0.0.1:1/v1",
    apiKey: "sk-ant-test",
    models: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRequest(overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    model: "claude-sonnet-4-5",
    messages: [
      { role: "system", content: "You are a coding agent." },
      { role: "user", content: "Fix the bug" },
    ],
    tools: [
      {
        name: "read",
        description: "Read a file",
        parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      },
    ],
    ...overrides,
  };
}

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join("");
}

function streamBody(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(text);
  return new ReadableStream({
    start(controller) {
      const half = Math.floor(bytes.length / 2);
      controller.enqueue(bytes.slice(0, half));
      controller.enqueue(bytes.slice(half));
      controller.close();
    },
  });
}

async function collect(iterable: AsyncIterable<ProviderStreamEvent>): Promise<ProviderStreamEvent[]> {
  const events: ProviderStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

const streamEvents: Array<Record<string, unknown>> = [
  {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-4-5",
      content: [],
      stop_reason: null,
      usage: { input_tokens: 42, output_tokens: 1, cache_read_input_tokens: 12 },
    },
  },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Check the file." } },
  { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Reading " } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "now." } },
  { type: "content_block_stop", index: 1 },
  { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_1", name: "read", input: {} } },
  { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"path":' } },
  { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"README.md"}' } },
  { type: "content_block_stop", index: 2 },
  { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 31 } },
  { type: "message_stop" },
];

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let scenario = "stream";
let lastRequest: { path: string; headers: Headers; body: Record<string, unknown> | undefined } | undefined;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const text = req.method === "POST" ? await req.text() : "";
      lastRequest = { path: url.pathname + url.search, headers: req.headers, body: text ? (JSON.parse(text) as Record<string, unknown>) : undefined };
      if (url.pathname === "/v1/models") {
        if (scenario === "models-error") {
          return Response.json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, { status: 401 });
        }
        if (url.searchParams.get("after_id") === "claude-two") {
          return Response.json({ data: [{ id: "claude-three", display_name: "Claude Three", type: "model" }], has_more: false, last_id: "claude-three" });
        }
        return Response.json({
          data: [
            { id: "claude-one", display_name: "Claude One", type: "model", context_window: 200000 },
            { id: "claude-two", display_name: "Claude Two", type: "model" },
          ],
          has_more: true,
          last_id: "claude-two",
        });
      }
      if (url.pathname === "/v1/messages") {
        if (scenario === "stream") {
          return new Response(streamBody(sse(streamEvents)), { headers: { "Content-Type": "text/event-stream" } });
        }
        if (scenario === "error") {
          return Response.json({ type: "error", error: { type: "rate_limit_error", message: "slow down" } }, { status: 429 });
        }
        if (scenario === "stream-error") {
          return new Response(
            `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } })}\n\n`,
            { headers: { "Content-Type": "text/event-stream" } },
          );
        }
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}/v1`;
});

afterAll(() => {
  server.stop(true);
});

describe("Anthropic request mapping", () => {
  test("maps system, tools, tool use and grouped tool results", () => {
    const body = buildAnthropicRequestBody({
      model: "claude-sonnet-4-5",
      maxOutputTokens: 2048,
      temperature: 0.2,
      tools: makeRequest().tools,
      messages: [
        { role: "system", content: "System A" },
        { role: "system", content: "System B" },
        { role: "user", content: "Inspect files" },
        {
          role: "assistant",
          content: "Reading.",
          toolCalls: [
            { id: "toolu_1", name: "read", arguments: '{"path":"a.ts"}' },
            { id: "toolu_2", name: "read", arguments: '{"path":"b.ts"}' },
          ],
        },
        { role: "tool", toolCallId: "toolu_1", toolName: "read", content: "A" },
        { role: "tool", toolCallId: "toolu_2", toolName: "read", content: "failed", isError: true },
      ],
    });
    expect(body.model).toBe("claude-sonnet-4-5");
    expect(body.max_tokens).toBe(2048);
    expect(body.temperature).toBe(0.2);
    expect(body.stream).toBe(true);
    expect(body.system).toBe("System A\n\nSystem B");
    expect(body.tool_choice).toEqual({ type: "auto" });
    expect(body.tools).toEqual([
      {
        name: "read",
        description: "Read a file",
        input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      },
    ]);
    expect(body.messages).toEqual([
      { role: "user", content: "Inspect files" },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Reading." },
          { type: "tool_use", id: "toolu_1", name: "read", input: { path: "a.ts" } },
          { type: "tool_use", id: "toolu_2", name: "read", input: { path: "b.ts" } },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: "A" },
          { type: "tool_result", tool_use_id: "toolu_2", content: "failed", is_error: true },
        ],
      },
    ]);
  });

  test("uses a safe default max_tokens and omits empty system prompts", () => {
    const body = buildAnthropicRequestBody({ model: "claude", messages: [{ role: "user", content: "Hi" }], tools: [] });
    expect(body.max_tokens).toBeGreaterThan(0);
    expect("system" in body).toBe(false);
    expect("tools" in body).toBe(false);
    expect(body.messages).toEqual([{ role: "user", content: "Hi" }]);
  });

  test("maps stop reasons to agent finish reasons", () => {
    expect(mapAnthropicFinishReason("tool_use")).toBe("tool_calls");
    expect(mapAnthropicFinishReason("max_tokens")).toBe("length");
    expect(mapAnthropicFinishReason("refusal")).toBe("content_filter");
    expect(mapAnthropicFinishReason("end_turn")).toBe("stop");
    expect(mapAnthropicFinishReason(undefined)).toBe("stop");
  });
});

describe("Anthropic adapter", () => {
  test("streams reasoning, text, tool calls, usage and finish reason", async () => {
    scenario = "stream";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    expect(adapter.config.kind).toBe("anthropic");
    const events = await collect(adapter.stream(makeRequest()));
    expect(events).toEqual([
      { type: "reasoning_delta", delta: "Check the file." },
      { type: "text_delta", delta: "Reading " },
      { type: "text_delta", delta: "now." },
      { type: "tool_call_delta", index: 0, id: "toolu_1", name: "read" },
      { type: "tool_call_delta", index: 0, argumentsDelta: '{"path":' },
      { type: "tool_call_delta", index: 0, argumentsDelta: '"README.md"}' },
      {
        type: "usage",
        usage: { inputTokens: 42, outputTokens: 31, totalTokens: 73, cachedInputTokens: 12 },
      },
      {
        type: "done",
        finishReason: "tool_calls",
        providerMeta: { finishReason: "tool_calls", provider: "anthropic" },
        usage: { inputTokens: 42, outputTokens: 31, totalTokens: 73, cachedInputTokens: 12 },
      },
    ]);
    expect(lastRequest?.path).toBe("/v1/messages");
    expect(lastRequest?.headers.get("x-api-key")).toBe("sk-ant-test");
    expect(lastRequest?.headers.get("anthropic-version")).toBe(ANTHROPIC_VERSION);
    expect(lastRequest?.headers.get("authorization")).toBeNull();
  });

  test("lists models across pages with Anthropic headers", async () => {
    scenario = "models";
    const adapter = createAnthropicAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.source).toBe("api");
    expect(result.models.map((model) => model.id)).toEqual(["claude-one", "claude-two", "claude-three"]);
    expect(result.models[0].name).toBe("Claude One");
    expect(result.models[0].contextWindow).toBe(200000);
    expect(result.models[0].capabilities).toEqual({ tools: true, reasoning: true, vision: true, streaming: true });
    expect(lastRequest?.path).toContain("after_id=claude-two");
  });

  test("falls back to configured models and reports test results", async () => {
    scenario = "models-error";
    const fallback = createAnthropicAdapter(makeConfig({ baseUrl, models: ["claude-custom"] }));
    const listed = await fallback.listModels();
    expect(listed.source).toBe("preset");
    expect(listed.warning).toContain("401");
    expect(listed.models.map((model) => model.id)).toEqual(["claude-custom"]);
    const tested = await fallback.test();
    expect(tested.ok).toBe(false);
    expect(tested.message).toContain("invalid x-api-key");
  });

  test("reports success from test() when models are available", async () => {
    scenario = "models";
    const tested = await createAnthropicAdapter(makeConfig({ baseUrl })).test();
    expect(tested.ok).toBe(true);
    expect(tested.models?.length).toBe(3);
    expect(tested.message).toContain("3 models");
  });

  test("surfaces HTTP and stream errors as ProviderError", async () => {
    scenario = "error";
    const adapter = createAnthropicAdapter(makeConfig({ baseUrl }));
    let httpError: unknown;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      httpError = err;
    }
    expect(httpError).toBeInstanceOf(ProviderError);
    expect((httpError as ProviderError).status).toBe(429);

    scenario = "stream-error";
    let streamError: unknown;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      streamError = err;
    }
    expect(streamError).toBeInstanceOf(ProviderError);
    expect((streamError as ProviderError).message).toContain("Overloaded");
  });

  test("rejects invalid SSE payloads gracefully and finishes", async () => {
    const body = new Response("data: not-json\n\n", { headers: { "Content-Type": "text/event-stream" } }).body;
    if (!body) throw new Error("missing body");
    const events = await collect(parseAnthropicStream(body));
    expect(events).toEqual([{ type: "done", finishReason: "stop", providerMeta: { finishReason: "stop", provider: "anthropic" } }]);
  });
});
