import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eventsOfType, setupEngine } from "./helpers";

const encoder = new TextEncoder();

function sse(events: unknown[]): ReadableStream<Uint8Array> {
  const payload = events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join("");
  return new ReadableStream({
    start(controller) {
      const bytes = encoder.encode(payload);
      for (let i = 0; i < bytes.length; i += 37) controller.enqueue(bytes.slice(i, i + 37));
      controller.close();
    },
  });
}

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let mode: "ok" | "invalid-key" = "ok";
let chatRequests = 0;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/v1/models") {
        return Response.json({
          data: [
            {
              id: "local-coder",
              name: "Local Coder",
              context_length: 32000,
              input_price_per_million: 1,
              output_price_per_million: 2,
            },
          ],
        });
      }
      if (url.pathname === "/v1/chat/completions") {
        chatRequests += 1;
        const body = JSON.parse(await req.text()) as { messages: Array<{ role: string; content: string }> };
        if (mode === "invalid-key") {
          return new Response(JSON.stringify({ error: { message: "bad key", code: "invalid_api_key" } }), { status: 401 });
        }
        const hasToolResult = body.messages.some((message) => message.role === "tool");
        if (!hasToolResult) {
          return new Response(
            sse([
              { choices: [{ index: 0, delta: { reasoning_content: "I should write the file." } }] },
              { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_http_1", type: "function", function: { name: "write", arguments: "" } }] } }] },
              { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"path":"hello.ts","content":' } }] } }] },
              { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"export const greeting = \'hi\';\\n"}' } }] } }] },
              { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
              { choices: [], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } },
              "[DONE]",
            ]),
            { headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response(
          sse([
            { choices: [{ index: 0, delta: { content: "Created " } }] },
            { choices: [{ index: 0, delta: { content: "hello.ts." } }] },
            { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
            { choices: [], usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } },
            "[DONE]",
          ]),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}/v1`;
});

afterAll(() => {
  server.stop(true);
});

describe("engine with a real HTTP OpenAI-compatible provider", () => {
  test("streams a tool call over HTTP, executes it, reports usage and pricing, and surfaces HTTP errors", async () => {
    const ctx = await setupEngine();
    try {
      const provider = await ctx.engine.createProvider({
        name: "Local HTTP",
        preset: "custom",
        baseUrl,
        apiKey: "",
        defaultModel: "local-coder",
        models: ["local-coder"],
      });
      expect(provider.hasApiKey).toBe(false);
      const models = await ctx.engine.listProviderModels(provider.id);
      expect(models.source).toBe("api");
      expect(models.models[0].contextWindow).toBe(32000);
      expect(models.models[0].inputPrice).toBe(1);
      expect(models.models[0].outputPrice).toBe(2);

      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: provider.id });
      expect(session.modelId).toBe("local-coder");
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const greeting = 'hi';\n");
      const toolAssistant = final.messages[1];
      expect(toolAssistant.toolCalls).toEqual([{ id: "call_http_1", name: "write", arguments: '{"path":"hello.ts","content":"export const greeting = \'hi\';\\n"}' }]);
      expect(toolAssistant.reasoning).toBe("I should write the file.");
      expect(toolAssistant.providerMeta?.finishReason).toBe("tool_calls");
      expect(toolAssistant.usage).toEqual({ inputTokens: 100, outputTokens: 50, totalTokens: 150, costUsd: 0.0002 });
      expect(final.messages[2].content).toContain("Wrote 30 bytes to hello.ts.");
      expect(final.messages[3].content).toBe("Created hello.ts.");
      expect(final.messages[3].usage?.costUsd).toBe(0.0002);
      expect(final.usage.inputTokens).toBe(200);
      expect(final.usage.outputTokens).toBe(100);
      expect(final.usage.totalTokens).toBe(300);
      expect(final.usage.costUsd).toBeCloseTo(0.0004, 10);
      expect(eventsOfType(ctx.events, "message.delta").map((e) => e.delta).join("").length).toBeGreaterThan(0);
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      expect(chatRequests).toBe(2);

      mode = "invalid-key";
      const errorsBefore = eventsOfType(ctx.events, "error").length;
      const completionsBefore = eventsOfType(ctx.events, "run.completed").length;
      await ctx.engine.sendMessage(session.id, { text: "Try again" });
      await ctx.engine.waitForIdle(session.id);
      const failed = ctx.engine.getSession(session.id);
      expect(failed.status).toBe("error");
      expect(failed.lastError).toContain("HTTP 401");
      expect(failed.lastError).toContain("bad key");
      const errorEvents = eventsOfType(ctx.events, "error");
      expect(errorEvents.length).toBe(errorsBefore + 1);
      expect(errorEvents[errorEvents.length - 1].code).toBe("invalid_api_key");
      const completions = eventsOfType(ctx.events, "run.completed");
      expect(completions.length).toBe(completionsBefore + 1);
      expect(completions[completions.length - 1].status).toBe("error");
      expect(failed.messages.length).toBe(5);
    } finally {
      mode = "ok";
      await ctx.cleanup();
    }
  });
});
