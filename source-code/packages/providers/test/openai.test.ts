import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ProviderConfig } from "@uncensoredcode/protocol";
import {
  ProviderError,
  SseParser,
  createProviderAdapter,
  estimateCostUsd,
  parseSseText,
  type ChatRequest,
  type ProviderStreamEvent,
} from "../src";

function makeConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: "local",
    name: "Local Test Server",
    kind: "openai-compatible",
    preset: "custom",
    baseUrl: "http://127.0.0.1:1/v1",
    models: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRequest(overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    model: "test-model",
    messages: [
      { role: "system", content: "You are a test." },
      { role: "user", content: "Hello" },
    ],
    tools: [],
    ...overrides,
  };
}

async function collect(iterable: AsyncIterable<ProviderStreamEvent>): Promise<ProviderStreamEvent[]> {
  const events: ProviderStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

interface CapturedRequest {
  method: string;
  path: string;
  headers: Headers;
  body: Record<string, unknown> | undefined;
}

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let captured: CapturedRequest[] = [];
let scenario = "stream";

function fragments(text: string, size: number): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks;
}

function sseBody(lines: string[], chunkSize: number): ReadableStream<Uint8Array> {
  const payload = lines.join("");
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const piece of fragments(payload, chunkSize)) controller.enqueue(encoder.encode(piece));
      controller.close();
    },
  });
}

const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const streamLines = [
  `: keep-alive comment\n\n`,
  data({ choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "Think " } }] }),
  data({ choices: [{ index: 0, delta: { reasoning_content: "hard" } }] }),
  data({ choices: [{ index: 0, delta: { content: "Hello" } }] }),
  data({ choices: [{ index: 0, delta: { content: " world" } }] }),
  data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "get_", arguments: "" } }] } }] }),
  data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: "weather", arguments: '{"city":' } }] } }] }),
  data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"Paris"}' } }] } }] }),
  data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 1, id: "call_b", function: { name: "read", arguments: '{"path":' } }] } }] }),
  data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 1, function: { arguments: '"README.md"}' } }] } }] }),
  data({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }),
  data({
    choices: [],
    usage: {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
      prompt_tokens_details: { cached_tokens: 10 },
      completion_tokens_details: { reasoning_tokens: 5 },
    },
  }),
  "data: [DONE]\n\n",
];

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      const text = req.method === "POST" ? await req.text() : "";
      let body: Record<string, unknown> | undefined;
      if (text) body = JSON.parse(text) as Record<string, unknown>;
      captured.push({ method: req.method, path: url.pathname + url.search, headers: req.headers, body });
      if (url.pathname === "/v1/models") {
        if (scenario === "models-error") {
          return new Response(JSON.stringify({ error: { message: "models unavailable" } }), { status: 503 });
        }
        return Response.json({
          data: [
            { id: "m1", context_length: 8192 },
            {
              id: "m2",
              name: "Model Two",
              top_provider: { context_length: 64000, max_completion_tokens: 4096 },
              pricing: { prompt: "0.000001", completion: "0.000002" },
              supported_parameters: ["reasoning"],
            },
            "m3",
            { id: "m1", context_length: 1 },
          ],
        });
      }
      if (url.pathname === "/v1/chat/completions") {
        if (scenario === "stream") {
          return new Response(sseBody(streamLines, 7), { headers: { "Content-Type": "text/event-stream" } });
        }
        if (scenario === "stream-options-400") {
          if (body && "stream_options" in body) {
            return new Response(JSON.stringify({ error: { message: "Unrecognized request argument supplied: stream_options" } }), { status: 400 });
          }
          return new Response(sseBody([data({ choices: [{ index: 0, delta: { content: "retried ok" }, finish_reason: "stop" }] }), "data: [DONE]\n\n"], 64), {
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        if (scenario === "error-401") {
          return new Response(JSON.stringify({ error: { message: "Incorrect API key provided", type: "invalid_request_error", code: "invalid_api_key" } }), { status: 401 });
        }
        if (scenario === "error-429") {
          return new Response(JSON.stringify({ error: { message: "Rate limit reached for requests", type: "requests" } }), { status: 429 });
        }
        if (scenario === "error-404-text") {
          return new Response("model not found on this server", { status: 404 });
        }
        if (scenario === "error-500-html") {
          return new Response("<html><body>Internal Server Error</body></html>", { status: 500 });
        }
        if (scenario === "embedded-error") {
          return new Response(sseBody([data({ error: { message: "context length exceeded", code: "context_length_exceeded" } }), "data: [DONE]\n\n"], 64), {
            headers: { "Content-Type": "text/event-stream" },
          });
        }
        if (scenario === "slow") {
          const encoder = new TextEncoder();
          let timer: ReturnType<typeof setInterval> | undefined;
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(data({ choices: [{ index: 0, delta: { content: "tick" } }] })));
              timer = setInterval(() => {
                try {
                  controller.enqueue(encoder.encode(data({ choices: [{ index: 0, delta: { content: "tick" } }] })));
                } catch {
                  if (timer) clearInterval(timer);
                }
              }, 50);
            },
            cancel() {
              if (timer) clearInterval(timer);
            },
          });
          return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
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

describe("SseParser", () => {
  test("parses multi-line data, CRLF, comments, and split chunks", () => {
    const parser = new SseParser();
    const received = [
      ...parser.feed(": comment\r\nevent: message\r\ndata: line1\r\nda"),
      ...parser.feed("ta: line2\r\n\r\ndata: second\n\n"),
      ...parser.flush(),
    ];
    expect(received.length).toBe(2);
    expect(received[0]).toEqual({ event: "message", data: "line1\nline2" });
    expect(received[1]).toEqual({ data: "second" });
  });

  test("handles CRLF split across chunks and flush of unterminated event", () => {
    const parser = new SseParser();
    const first = parser.feed("data: alpha\r");
    expect(first.length).toBe(0);
    const second = parser.feed("\n\r\ndata: beta");
    expect(second).toEqual([{ data: "alpha" }]);
    expect(parser.flush()).toEqual([{ data: "beta" }]);
  });

  test("parseSseText handles multiple events", () => {
    expect(parseSseText("data: a\n\ndata: b\n\n")).toEqual([{ data: "a" }, { data: "b" }]);
  });
});

describe("OpenAI-compatible adapter streaming", () => {
  test("streams content, reasoning, incremental parallel tool calls, usage, and finish reason", async () => {
    captured = [];
    scenario = "stream";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "" }));
    const request = makeRequest({
      messages: [
        { role: "system", content: "You are a test." },
        { role: "user", content: "Weather and readme?" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_prev", name: "read", arguments: '{"path":"a.txt"}' }],
        },
        { role: "tool", content: "file contents", toolCallId: "call_prev", toolName: "read" },
      ],
      tools: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } }],
      temperature: 0.2,
      maxOutputTokens: 512,
    });
    const events = await collect(adapter.stream(request));
    const text = events.filter((e) => e.type === "text_delta").map((e) => (e.type === "text_delta" ? e.delta : "")).join("");
    const reasoning = events.filter((e) => e.type === "reasoning_delta").map((e) => (e.type === "reasoning_delta" ? e.delta : "")).join("");
    expect(text).toBe("Hello world");
    expect(reasoning).toBe("Think hard");
    const toolDeltas = events.filter((e) => e.type === "tool_call_delta");
    expect(toolDeltas.length).toBe(5);
    const calls = new Map<number, { id: string; name: string; args: string }>();
    for (const delta of toolDeltas) {
      if (delta.type !== "tool_call_delta") continue;
      const current = calls.get(delta.index) ?? { id: "", name: "", args: "" };
      if (delta.id && !current.id) current.id = delta.id;
      if (delta.name) current.name += delta.name;
      if (delta.argumentsDelta) current.args += delta.argumentsDelta;
      calls.set(delta.index, current);
    }
    expect(calls.get(0)).toEqual({ id: "call_a", name: "get_weather", args: '{"city":"Paris"}' });
    expect(calls.get(1)).toEqual({ id: "call_b", name: "read", args: '{"path":"README.md"}' });
    const usageEvents = events.filter((e) => e.type === "usage");
    expect(usageEvents.length).toBe(1);
    const done = events[events.length - 1];
    expect(done.type).toBe("done");
    if (done.type === "done") {
      expect(done.finishReason).toBe("tool_calls");
      expect(done.usage).toEqual({
        inputTokens: 100,
        outputTokens: 20,
        totalTokens: 120,
        cachedInputTokens: 10,
        reasoningTokens: 5,
      });
      expect(done.providerMeta?.finishReason).toBe("tool_calls");
    }
    expect(events.filter((e) => e.type === "done").length).toBe(1);

    expect(captured.length).toBe(1);
    const sent = captured[0];
    expect(sent.method).toBe("POST");
    expect(sent.path).toBe("/v1/chat/completions");
    expect(sent.headers.get("authorization")).toBeNull();
    expect(sent.headers.get("content-type")).toContain("application/json");
    expect(sent.body?.model).toBe("test-model");
    expect(sent.body?.stream).toBe(true);
    expect(sent.body?.stream_options).toEqual({ include_usage: true });
    expect(sent.body?.temperature).toBe(0.2);
    expect(sent.body?.max_tokens).toBe(512);
    const messages = sent.body?.messages as Array<Record<string, unknown>>;
    expect(messages[0]).toEqual({ role: "system", content: "You are a test." });
    expect(messages[1]).toEqual({ role: "user", content: "Weather and readme?" });
    expect(messages[2]).toEqual({
      role: "assistant",
      content: "",
      tool_calls: [{ id: "call_prev", type: "function", function: { name: "read", arguments: '{"path":"a.txt"}' } }],
    });
    expect(messages[3]).toEqual({ role: "tool", tool_call_id: "call_prev", content: "file contents" });
    expect(sent.body?.tools).toEqual([
      { type: "function", function: { name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } } },
    ]);
    expect(sent.body?.tool_choice).toBe("auto");
  });

  test("sends Authorization only when an apiKey is present", async () => {
    captured = [];
    scenario = "stream";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "sk-test-key" }));
    await collect(adapter.stream(makeRequest()));
    expect(captured[0].headers.get("authorization")).toBe("Bearer sk-test-key");
  });

  test("retries without stream_options when the server rejects it", async () => {
    captured = [];
    scenario = "stream-options-400";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const events = await collect(adapter.stream(makeRequest()));
    const text = events.filter((e) => e.type === "text_delta").map((e) => (e.type === "text_delta" ? e.delta : "")).join("");
    expect(text).toBe("retried ok");
    expect(captured.length).toBe(2);
    expect("stream_options" in (captured[0].body ?? {})).toBe(true);
    expect("stream_options" in (captured[1].body ?? {})).toBe(false);
    const done = events[events.length - 1];
    expect(done.type === "done" && done.finishReason).toBe("stop");
  });

  test("decodes HTTP errors into ProviderError with status and code", async () => {
    const adapter = createProviderAdapter(makeConfig({ baseUrl, name: "Local Server" }));
    scenario = "error-401";
    let error: unknown;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(401);
    expect((error as ProviderError).code).toBe("invalid_api_key");
    expect((error as ProviderError).message).toContain("HTTP 401");
    expect((error as ProviderError).message).toContain("Incorrect API key provided");
    expect((error as ProviderError).message).toContain("Local Server");

    scenario = "error-429";
    error = undefined;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect((error as ProviderError).status).toBe(429);
    expect((error as ProviderError).code).toBe("rate_limited");
    expect((error as ProviderError).message).toContain("HTTP 429");
    expect((error as ProviderError).message).toContain("Rate limit reached");

    scenario = "error-404-text";
    error = undefined;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect((error as ProviderError).status).toBe(404);
    expect((error as ProviderError).message).toContain("HTTP 404");
    expect((error as ProviderError).message).toContain("model not found on this server");

    scenario = "error-500-html";
    error = undefined;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect((error as ProviderError).status).toBe(500);
    expect((error as ProviderError).code).toBe("server_error");
    expect((error as ProviderError).message).toContain("HTTP 500");
  });

  test("surfaces errors embedded in the SSE stream", async () => {
    scenario = "embedded-error";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    let error: unknown;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("context_length_exceeded");
    expect((error as ProviderError).message).toContain("context length exceeded");
  });

  test("reports network errors cleanly for unreachable servers", async () => {
    const adapter = createProviderAdapter(makeConfig({ baseUrl: "http://127.0.0.1:1/v1", name: "Dead Server" }));
    let error: unknown;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("network_error");
    expect((error as ProviderError).message).toContain("Dead Server");
  });

  test("aborts an in-flight stream through AbortSignal", async () => {
    scenario = "slow";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const controller = new AbortController();
    const received: ProviderStreamEvent[] = [];
    let error: unknown;
    try {
      for await (const event of adapter.stream(makeRequest(), controller.signal)) {
        received.push(event);
        if (received.length === 2) controller.abort();
      }
    } catch (err) {
      error = err;
    }
    expect(received.length).toBe(2);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("aborted");
  });

  test("immediately rejects when the signal is already aborted", async () => {
    scenario = "stream";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const controller = new AbortController();
    controller.abort();
    let error: unknown;
    try {
      await collect(adapter.stream(makeRequest(), controller.signal));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("aborted");
  });
});

describe("OpenAI-compatible adapter models and test()", () => {
  test("listModels maps API shapes with sensible defaults", async () => {
    captured = [];
    scenario = "models";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.source).toBe("api");
    expect(result.warning).toBeUndefined();
    expect(result.models.map((m) => m.id)).toEqual(["m1", "m2", "m3"]);
    const [m1, m2, m3] = result.models;
    expect(m1.contextWindow).toBe(8192);
    expect(m1.capabilities).toEqual({ tools: true, reasoning: false, vision: false, streaming: true });
    expect(m1.providerId).toBe("local");
    expect(m1.providerLabel).toBe("Local Test Server");
    expect(m2.contextWindow).toBe(64000);
    expect(m2.maxOutputTokens).toBe(4096);
    expect(m2.inputPrice).toBe(1);
    expect(m2.outputPrice).toBe(2);
    expect(m2.capabilities.reasoning).toBe(true);
    expect(m3.contextWindow).toBe(32768);
    expect(m3.capabilities.tools).toBe(true);
    expect(m3.capabilities.streaming).toBe(true);
    expect(captured[0].path).toBe("/v1/models");
  });

  test("listModels falls back to preset models with a warning on failure", async () => {
    scenario = "models-error";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, models: ["preset-a", "preset-b"] }));
    const result = await adapter.listModels();
    expect(result.source).toBe("preset");
    expect(result.models.map((m) => m.id)).toEqual(["preset-a", "preset-b"]);
    expect(result.models[0].contextWindow).toBe(32768);
    expect(result.warning).toContain("503");
  });

  test("listModels throws when listing fails and no preset models exist", async () => {
    scenario = "models-error";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    let error: unknown;
    try {
      await adapter.listModels();
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).status).toBe(503);
  });

  test("test() reports success with latency and models", async () => {
    scenario = "models";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.test();
    expect(result.ok).toBe(true);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.models?.length).toBe(3);
    expect(result.message).toContain("3 models");
  });

  test("test() reports failure with a useful message", async () => {
    scenario = "models-error";
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.test();
    expect(result.ok).toBe(false);
    expect(result.message).toContain("failed");
    expect(result.message).toContain("503");
  });
});

describe("estimateCostUsd", () => {
  test("computes cost from per-million prices", () => {
    expect(estimateCostUsd({ inputPrice: 1, outputPrice: 2 }, { inputTokens: 1_000_000, outputTokens: 500_000 })).toBe(2);
    expect(estimateCostUsd({ inputPrice: 0.5 }, { inputTokens: 200_000, outputTokens: 100_000 })).toBe(0.1);
    expect(estimateCostUsd({}, { inputTokens: 10, outputTokens: 10 })).toBeUndefined();
    expect(estimateCostUsd(undefined, { inputTokens: 10, outputTokens: 10 })).toBeUndefined();
  });
});
