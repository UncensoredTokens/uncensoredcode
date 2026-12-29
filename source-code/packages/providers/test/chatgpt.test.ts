import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ProviderConfig } from "@uncensoredcode/protocol";
import { createChatGptAdapter, type ProviderStreamEvent } from "../src";

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let requests: Array<{ path: string; auth: string | null; body: unknown }> = [];
let mode: "text" | "tool" | "limit" | "unauthorized" = "text";
let unauthorizedCalls = 0;

function sse(events: Record<string, unknown>[]): Response {
  const body = `${events.map((event) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`).join("")}`;
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const text = request.method === "POST" ? await request.text() : "";
      requests.push({
        path: url.pathname,
        auth: request.headers.get("authorization"),
        body: text ? JSON.parse(text) : undefined,
      });
      if (url.pathname === "/v1/models") {
        return Response.json({
          models: [
            {
              slug: "gpt-6.1-sol",
              display_name: "GPT-6.1 Sol",
              visibility: "list",
              supported_in_api: true,
              context_window: 272000,
              input_modalities: ["text", "image"],
              supported_reasoning_levels: [{ effort: "medium" }, { effort: "high" }],
            },
            { slug: "hidden-model", display_name: "Hidden", visibility: "hide", supported_in_api: true },
            { slug: "api-only", display_name: "API only", visibility: "list", supported_in_api: false },
          ],
        });
      }
      if (url.pathname === "/v1/responses") {
        if (mode === "limit") {
          return Response.json(
            {
              error: {
                code: "subscription_sharing_usage_limit_exceeded",
                type: "invalid_request_error",
                message: "limit reached",
              },
            },
            { status: 429 },
          );
        }
        if (mode === "unauthorized" && unauthorizedCalls === 0) {
          unauthorizedCalls += 1;
          return Response.json({ error: { code: "invalid_token", message: "expired" } }, { status: 401 });
        }
        if (mode === "unauthorized") {
          return sse([
            { type: "response.created", response: { id: "resp_retry" } },
            { type: "response.output_text.delta", delta: "Recovered" },
            {
              type: "response.completed",
              response: {
                id: "resp_retry",
                usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
              },
            },
          ]);
        }
        if (mode === "tool") {
          return sse([
            { type: "response.created", response: { id: "resp_tool" } },
            { type: "response.reasoning_summary_text.delta", delta: "Checking files" },
            {
              type: "response.output_item.done",
              item: { type: "function_call", id: "fc_1", call_id: "call_1", name: "read", arguments: '{"path":"README.md"}' },
            },
            {
              type: "response.completed",
              response: {
                id: "resp_tool",
                usage: {
                  input_tokens: 100,
                  output_tokens: 20,
                  total_tokens: 120,
                  input_tokens_details: { cached_tokens: 40 },
                  output_tokens_details: { reasoning_tokens: 10 },
                },
              },
            },
          ]);
        }
        return sse([
          { type: "response.created", response: { id: "resp_text" } },
          { type: "response.output_text.delta", delta: "Hello " },
          { type: "response.output_text.delta", delta: "world" },
          {
            type: "response.completed",
            response: {
              id: "resp_text",
              usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
            },
          },
        ]);
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}/v1`;
});

afterAll(() => {
  server.stop(true);
});

function config(): ProviderConfig {
  return {
    id: "chatgpt",
    name: "ChatGPT Plan",
    kind: "openai-chatgpt",
    preset: "chatgpt",
    baseUrl,
    models: [],
    createdAt: "",
    updatedAt: "",
  };
}

async function collect(iterable: AsyncIterable<ProviderStreamEvent>): Promise<ProviderStreamEvent[]> {
  const events: ProviderStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

describe("ChatGPT plan adapter", () => {
  test("lists the account models and filters hidden or non-API models", async () => {
    requests = [];
    const adapter = createChatGptAdapter(config(), { getAccessToken: async () => "token-1" });
    const result = await adapter.listModels();
    expect(result.source).toBe("api");
    expect(result.models.map((model) => model.id)).toEqual(["gpt-6.1-sol"]);
    expect(result.models[0]?.name).toBe("GPT-6.1 Sol");
    expect(result.models[0]?.contextWindow).toBe(272000);
    expect(result.models[0]?.capabilities).toMatchObject({ tools: true, reasoning: true, vision: true, streaming: true });
    expect(result.models[0]?.inputPrice).toBeUndefined();
    expect(requests[0]?.auth).toBe("Bearer token-1");
  });

  test("streams Responses text and usage with plan-safe request fields", async () => {
    requests = [];
    mode = "text";
    const adapter = createChatGptAdapter(config(), { getAccessToken: async () => "token-2" });
    const events = await collect(
      adapter.stream({
        model: "gpt-6.1-sol",
        messages: [
          { role: "system", content: "You are a coding agent." },
          { role: "user", content: "Say hello" },
        ],
        tools: [],
        temperature: 0.2,
        maxOutputTokens: 100,
        reasoningEffort: "high",
      }),
    );
    expect(events.filter((event) => event.type === "text_delta").map((event) => (event as { delta: string }).delta).join("")).toBe("Hello world");
    const done = events.find((event) => event.type === "done") as Extract<ProviderStreamEvent, { type: "done" }>;
    expect(done.finishReason).toBe("stop");
    expect(done.usage).toMatchObject({ inputTokens: 12, outputTokens: 3, totalTokens: 15 });
    expect(done.providerMeta?.generationId).toBe("resp_text");
    const body = requests.find((item) => item.path === "/v1/responses")?.body as Record<string, unknown>;
    expect(body.store).toBe(false);
    expect(body.stream).toBe(true);
    expect(body.instructions).toBe("You are a coding agent.");
    expect(body.reasoning).toEqual({ effort: "high" });
    expect(body.temperature).toBeUndefined();
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.input).toEqual([{ role: "user", content: "Say hello" }]);
  });

  test("uses additional_tools and maps function calls, reasoning and usage details", async () => {
    requests = [];
    mode = "tool";
    const adapter = createChatGptAdapter(config(), { getAccessToken: async () => "token-3" });
    const events = await collect(
      adapter.stream({
        model: "gpt-6.1-sol",
        messages: [{ role: "user", content: "Read the readme" }],
        tools: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } } } }],
      }),
    );
    const call = events.find((event) => event.type === "tool_call_delta") as Extract<ProviderStreamEvent, { type: "tool_call_delta" }>;
    expect(call).toMatchObject({ id: "call_1", name: "read", argumentsDelta: '{"path":"README.md"}' });
    expect(events.filter((event) => event.type === "reasoning_delta").map((event) => (event as { delta: string }).delta).join("")).toBe("Checking files");
    const done = events.find((event) => event.type === "done") as Extract<ProviderStreamEvent, { type: "done" }>;
    expect(done.usage).toMatchObject({
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
      cachedInputTokens: 40,
      reasoningTokens: 10,
    });
    const body = requests.find((item) => item.path === "/v1/responses")?.body as { input: Record<string, unknown>[] };
    expect(body.input[0]).toMatchObject({
      type: "additional_tools",
      tools: [{ type: "function", name: "read", description: "Read a file" }],
    });
  });

  test("reports plan usage limits without retrying", async () => {
    requests = [];
    mode = "limit";
    const adapter = createChatGptAdapter(config(), { getAccessToken: async () => "token-4" });
    let error: unknown;
    try {
      await collect(adapter.stream({ model: "gpt-6.1-sol", messages: [{ role: "user", content: "hi" }], tools: [] }));
    } catch (caught) {
      error = caught;
    }
    expect((error as { code?: string }).code).toBe("subscription_sharing_usage_limit_exceeded");
    expect((error as Error).message).toContain("https://chatgpt.com/settings/usage");
    expect(requests.filter((item) => item.path === "/v1/responses")).toHaveLength(1);
  });

  test("refreshes once and retries after a 401 before the stream starts", async () => {
    requests = [];
    mode = "unauthorized";
    unauthorizedCalls = 0;
    const refreshes: Array<{ force?: boolean; rejected?: string }> = [];
    const adapter = createChatGptAdapter(config(), {
      getAccessToken: async (options) => {
        refreshes.push({ force: options?.forceRefresh, rejected: options?.rejectedToken });
        return options?.forceRefresh ? "fresh-token" : "stale-token";
      },
    });
    const events = await collect(adapter.stream({ model: "gpt-6.1-sol", messages: [{ role: "user", content: "hi" }], tools: [] }));
    expect(events.some((event) => event.type === "text_delta")).toBe(true);
    expect(refreshes).toEqual([
      { force: false, rejected: undefined },
      { force: true, rejected: "stale-token" },
    ]);
    const responses = requests.filter((item) => item.path === "/v1/responses");
    expect(responses).toHaveLength(2);
    expect(responses[1]?.auth).toBe("Bearer fresh-token");
  });
});
