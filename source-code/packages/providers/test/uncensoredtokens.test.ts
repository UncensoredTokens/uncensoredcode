import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DEFAULT_UNCENSOREDTOKENS_BASE_URL, UNCENSOREDTOKENS_CATALOG_URL, type ProviderConfig } from "@uncensoredcode/protocol";
import {
  ProviderError,
  UT_CATALOG_LIMIT,
  createProviderAdapter,
  decodeUncensoredTokensError,
  filterUtModels,
  mapUtCatalogModel,
  uncensoredTokensCatalogUrl,
  type ChatRequest,
  type ProviderStreamEvent,
} from "../src";

function makeConfig(overrides: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id: "ut",
    name: "UncensoredTokens",
    kind: "uncensoredtokens",
    preset: "uncensoredtokens",
    baseUrl: "http://127.0.0.1:1/api/v1",
    models: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeRequest(): ChatRequest {
  return {
    model: "acme/alpha:tee",
    messages: [
      { role: "system", content: "System" },
      { role: "user", content: "Hi" },
    ],
    tools: [],
  };
}

async function collect(iterable: AsyncIterable<ProviderStreamEvent>): Promise<ProviderStreamEvent[]> {
  const events: ProviderStreamEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

const catalogPayload = {
  synced_at: "2026-12-27T00:00:00Z",
  total: 3,
  web_search: true,
  models: [
    {
      id: "acme/alpha:tee",
      name: "Alpha TEE",
      provider: "Acme AI",
      context: 131072,
      max_completion_tokens: 8192,
      prompt_per_million: 0.5,
      completion_per_million: 1.5,
      tee: true,
      zdr: true,
      moderated: false,
      supported_parameters: ["tools", "tool_choice", "reasoning"],
      input_modalities: ["text", "image"],
      description: "A private reasoning model.",
      tags: ["reasoning", "fast"],
      available: true,
    },
    {
      id: "beta/basic",
      name: "Beta Basic",
      provider: "Beta Labs",
      context: 32768,
      max_completion_tokens: 4096,
      prompt_per_million: 0,
      completion_per_million: 0,
      tee: false,
      zdr: true,
      moderated: true,
      supported_parameters: ["tools"],
      input_modalities: ["text"],
      available: true,
    },
    {
      id: "gamma/offline",
      name: "Gamma Offline",
      provider: "Gamma",
      context: 8192,
      supported_parameters: ["tools", "tool_choice"],
      input_modalities: ["text"],
      available: false,
    },
  ],
};

const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const encoder = new TextEncoder();

function streamFrom(lines: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(line));
      controller.close();
    },
  });
}

let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let scenario = "ok";
let catalogHits = 0;
let chatHits = 0;
let lastChatBody: Record<string, unknown> | undefined;
let lastAuth: string | null = null;
let lastCatalogUrl = "";
let catalogUrls: string[] = [];

function syntheticModels(prefix: string, count: number): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}/model-${i}`,
    name: `Model ${i}`,
    provider: "Synthetic Provider",
    context: 8192,
    supported_parameters: ["tools", "tool_choice"],
    available: true,
  }));
}

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/v1/catalog/models") {
        catalogHits += 1;
        lastCatalogUrl = url.pathname + url.search;
        catalogUrls.push(lastCatalogUrl);
        if (scenario === "catalog-error") {
          return new Response(JSON.stringify({ error: { message: "catalog down" } }), { status: 503 });
        }
        const limitParam = Number(url.searchParams.get("limit") ?? "500");
        const offsetParam = Number(url.searchParams.get("offset") ?? "0");
        if (scenario === "catalog-paginated" || scenario === "catalog-capped") {
          const all = syntheticModels(scenario === "catalog-capped" ? "capped" : "paginated", 750);
          const effectiveLimit = scenario === "catalog-capped" ? 100 : limitParam;
          return Response.json({
            models: all.slice(offsetParam, offsetParam + effectiveLimit),
            total: all.length,
            synced_at: "2026-12-27T00:00:00Z",
            web_search: false,
          });
        }
        if (scenario === "catalog-stuck") {
          return Response.json({
            models: syntheticModels("stuck", 500),
            total: 600,
            synced_at: "2026-12-27T00:00:00Z",
            web_search: false,
          });
        }
        if (scenario === "catalog-page2-error") {
          if (offsetParam > 0) {
            return new Response(JSON.stringify({ error: { message: "page two unavailable" } }), { status: 503 });
          }
          return Response.json({
            models: syntheticModels("partial", 600).slice(0, 500),
            total: 600,
            synced_at: "2026-12-27T00:00:00Z",
            web_search: false,
          });
        }
        return Response.json(catalogPayload);
      }
      if (url.pathname === "/api/v1/chat/completions") {
        chatHits += 1;
        lastAuth = req.headers.get("authorization");
        lastChatBody = JSON.parse(await req.text()) as Record<string, unknown>;
        if (scenario === "error-401") {
          return new Response(JSON.stringify({ error: { message: "Invalid or revoked API key", code: "invalid_api_key" } }), { status: 401 });
        }
        if (scenario === "error-402-balance") {
          return new Response(JSON.stringify({ error: { message: "Insufficient balance", code: "insufficient_balance" } }), { status: 402 });
        }
        if (scenario === "error-402-budget") {
          return new Response(JSON.stringify({ error: { type: "key_budget_exceeded", message: "Key budget limit reached for this key" } }), { status: 402 });
        }
        if (scenario === "error-402-unknown") {
          return new Response(JSON.stringify({ error: { message: "Payment required" } }), { status: 402 });
        }
        if (scenario === "error-404") {
          return new Response(JSON.stringify({ error: { message: "Model acme/missing not found" } }), { status: 404 });
        }
        if (scenario === "error-413") {
          return new Response(JSON.stringify({ error: { message: "Request body too large" } }), { status: 413 });
        }
        if (scenario === "error-422") {
          return new Response(JSON.stringify({ error: { message: "Invalid parameter temperature" } }), { status: 422 });
        }
        if (scenario === "error-429") {
          return new Response(JSON.stringify({ error: { message: "Too many requests" } }), { status: 429 });
        }
        if (scenario === "ut-full" || scenario === "ut-minimal" || scenario === "budget") {
          const lines = [
            data({ choices: [{ index: 0, delta: { content: "Hi " } }] }),
            data({ choices: [{ index: 0, delta: { content: "there" } }] }),
            data({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read", arguments: '{"path":"a.txt"}' } }] } }] }),
          ];
          if (scenario === "budget") {
            lines.push(data({ choices: [{ index: 0, delta: {}, finish_reason: "budget" }] }));
            lines.push(data({ ut: { generationId: "gen_budget", provider: "acme", privacy_tier: "tee", input_tokens: 11, output_tokens: 7, billed_cost_usd: 0.00042, balance_usd: 2.5 } }));
          } else if (scenario === "ut-full") {
            lines.push(data({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }));
            lines.push(
              data({
                ut: {
                  generationId: "gen_123",
                  provider: "acme",
                  privacy_tier: "tee",
                  input_tokens: 12,
                  output_tokens: 8,
                  reasoning_tokens: 2,
                  billed_cost_usd: 0.00123,
                  balance_usd: 4.5,
                },
              }),
            );
          } else {
            lines.push(data({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }));
            lines.push(data({ ut: { id: "gen_9", cost_usd: "0.002", balance: "1.25" } }));
          }
          lines.push("data: [DONE]\n\n");
          return new Response(streamFrom(lines), { headers: { "Content-Type": "text/event-stream" } });
        }
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://127.0.0.1:${server.port}/api/v1`;
});

afterAll(() => {
  server.stop(true);
});

describe("UncensoredTokens catalog", () => {
  test("builds the catalog URL from the official constant and custom base URLs", () => {
    expect(UT_CATALOG_LIMIT).toBe(500);
    const official = makeConfig({ baseUrl: DEFAULT_UNCENSOREDTOKENS_BASE_URL });
    expect(uncensoredTokensCatalogUrl(official)).toBe(`${UNCENSOREDTOKENS_CATALOG_URL}?limit=500`);
    expect(uncensoredTokensCatalogUrl(official, 0)).toBe(`${UNCENSOREDTOKENS_CATALOG_URL}?limit=500`);
    expect(uncensoredTokensCatalogUrl(official, 500)).toBe(`${UNCENSOREDTOKENS_CATALOG_URL}?limit=500&offset=500`);
    const custom = makeConfig({ baseUrl: "http://localhost:9999/api/v1/" });
    expect(uncensoredTokensCatalogUrl(custom)).toBe("http://localhost:9999/api/v1/catalog/models?limit=500");
    expect(uncensoredTokensCatalogUrl(custom, 500)).toBe("http://localhost:9999/api/v1/catalog/models?limit=500&offset=500");
  });

  test("listModels maps catalog fields and filters unavailable models", async () => {
    scenario = "ok";
    catalogHits = 0;
    catalogUrls = [];
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.source).toBe("catalog");
    expect(result.warning).toBeUndefined();
    expect(lastCatalogUrl).toBe("/api/v1/catalog/models?limit=500");
    expect(catalogHits).toBe(1);
    expect(catalogUrls).toEqual(["/api/v1/catalog/models?limit=500"]);
    expect(result.models.map((m) => m.id)).toEqual(["acme/alpha:tee", "beta/basic"]);
    const [alpha, beta] = result.models;
    expect(alpha).toEqual({
      id: "acme/alpha:tee",
      name: "Alpha TEE",
      providerId: "ut",
      providerLabel: "Acme AI",
      contextWindow: 131072,
      capabilities: { tools: true, reasoning: true, vision: true, streaming: true },
      privacy: { tee: true, zdr: true, moderated: false },
      isFree: false,
      privacyTier: "tee",
      maxOutputTokens: 8192,
      inputPrice: 0.5,
      outputPrice: 1.5,
      description: "A private reasoning model.",
      tags: ["reasoning", "fast"],
    });
    expect(beta.capabilities).toEqual({ tools: false, reasoning: false, vision: false, streaming: true });
    expect(beta.privacy).toEqual({ tee: false, zdr: true, moderated: true });
    expect(beta.inputPrice).toBe(0);
    expect(beta.outputPrice).toBe(0);
    expect(beta.contextWindow).toBe(32768);
  });

  test("mapUtCatalogModel provides defaults for sparse catalog entries", () => {
    const model = mapUtCatalogModel(
      { id: "sparse/model", supported_parameters: ["tools", "tool_choice"], input_modalities: ["text"] },
      makeConfig({ id: "custom-ut", name: "My UT" }),
    );
    expect(model?.contextWindow).toBe(32768);
    expect(model?.name).toBe("sparse/model");
    expect(model?.capabilities).toEqual({ tools: true, reasoning: false, vision: false, streaming: true });
    expect(model?.privacy).toEqual({ tee: false, zdr: false, moderated: false });
    expect(model?.providerId).toBe("custom-ut");
  });

  test("filterUtModels supports query and capability filters", async () => {
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const { models } = await adapter.listModels();
    expect(filterUtModels(models, { query: "alpha" }).map((m) => m.id)).toEqual(["acme/alpha:tee"]);
    expect(filterUtModels(models, { reasoning: true }).map((m) => m.id)).toEqual(["acme/alpha:tee"]);
    expect(filterUtModels(models, { zdr: true, moderated: false }).map((m) => m.id)).toEqual(["acme/alpha:tee"]);
    expect(filterUtModels(models, { tools: true }).length).toBe(1);
  });

  test("listModels falls back to preset models when the catalog is unreachable", async () => {
    scenario = "catalog-error";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, models: ["preset/one"] }));
    const result = await adapter.listModels();
    expect(result.source).toBe("preset");
    expect(result.models.map((m) => m.id)).toEqual(["preset/one"]);
    expect(result.warning).toContain("503");
  });

  test("listModels throws when the catalog is unreachable and no presets exist", async () => {
    scenario = "catalog-error";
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

  test("paginates with offset when the catalog total exceeds the returned page", async () => {
    scenario = "catalog-paginated";
    catalogHits = 0;
    catalogUrls = [];
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.source).toBe("catalog");
    expect(result.models.length).toBe(750);
    expect(result.models[0].id).toBe("paginated/model-0");
    expect(result.models[499].id).toBe("paginated/model-499");
    expect(result.models[500].id).toBe("paginated/model-500");
    expect(result.models[749].id).toBe("paginated/model-749");
    expect(new Set(result.models.map((m) => m.id)).size).toBe(750);
    expect(catalogHits).toBe(2);
    expect(catalogUrls).toEqual(["/api/v1/catalog/models?limit=500", "/api/v1/catalog/models?limit=500&offset=500"]);
  });

  test("recovers the full catalog when the server caps the page below the limit", async () => {
    scenario = "catalog-capped";
    catalogHits = 0;
    catalogUrls = [];
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.models.length).toBe(750);
    expect(result.models[749].id).toBe("capped/model-749");
    expect(catalogHits).toBe(8);
    expect(catalogUrls[0]).toBe("/api/v1/catalog/models?limit=500");
    expect(catalogUrls[1]).toBe("/api/v1/catalog/models?limit=500&offset=100");
    expect(catalogUrls[7]).toBe("/api/v1/catalog/models?limit=500&offset=700");
  });

  test("terminates and deduplicates when the server ignores offset", async () => {
    scenario = "catalog-stuck";
    catalogHits = 0;
    catalogUrls = [];
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.models.length).toBe(500);
    expect(result.models[0].id).toBe("stuck/model-0");
    expect(result.models[499].id).toBe("stuck/model-499");
    expect(catalogHits).toBe(2);
    expect(catalogUrls).toEqual(["/api/v1/catalog/models?limit=500", "/api/v1/catalog/models?limit=500&offset=500"]);
  });

  test("returns the first page when a later page fails", async () => {
    scenario = "catalog-page2-error";
    catalogHits = 0;
    catalogUrls = [];
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.listModels();
    expect(result.source).toBe("catalog");
    expect(result.models.length).toBe(500);
    expect(result.models[0].id).toBe("partial/model-0");
    expect(result.models[499].id).toBe("partial/model-499");
    expect(catalogHits).toBe(2);
    expect(catalogUrls).toEqual(["/api/v1/catalog/models?limit=500", "/api/v1/catalog/models?limit=500&offset=500"]);
  });

  test("does not paginate when the response has no total field", async () => {
    scenario = "catalog-bare-array";
    catalogHits = 0;
    const bareServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        catalogHits += 1;
        return Response.json([{ id: "array/model-a", name: "A" }]);
      },
    });
    try {
      const adapter = createProviderAdapter(makeConfig({ baseUrl: `http://127.0.0.1:${bareServer.port}/api/v1` }));
      const result = await adapter.listModels();
      expect(result.models.map((m) => m.id)).toEqual(["array/model-a"]);
      expect(catalogHits).toBe(1);
    } finally {
      bareServer.stop(true);
    }
  });
});

describe("UncensoredTokens chat", () => {
  test("requires an API key before making any request", async () => {
    chatHits = 0;
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "" }));
    let error: unknown;
    try {
      await collect(adapter.stream(makeRequest()));
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("missing_api_key");
    expect((error as ProviderError).message).toContain("API key");
    expect(chatHits).toBe(0);
  });

  test("sends the bearer key and maps final ut metadata into usage and providerMeta", async () => {
    scenario = "ut-full";
    chatHits = 0;
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "ut_live_secret" }));
    const events = await collect(adapter.stream(makeRequest()));
    expect(chatHits).toBe(1);
    expect(lastAuth).toBe("Bearer ut_live_secret");
    expect(lastChatBody?.model).toBe("acme/alpha:tee");
    const text = events.filter((e) => e.type === "text_delta").map((e) => (e.type === "text_delta" ? e.delta : "")).join("");
    expect(text).toBe("Hi there");
    const toolEvents = events.filter((e) => e.type === "tool_call_delta");
    expect(toolEvents.length).toBe(1);
    const done = events[events.length - 1];
    expect(done.type).toBe("done");
    if (done.type === "done") {
      expect(done.finishReason).toBe("stop");
      expect(done.usage).toEqual({ inputTokens: 12, outputTokens: 8, totalTokens: 20, reasoningTokens: 2, costUsd: 0.00123 });
      expect(done.providerMeta?.generationId).toBe("gen_123");
      expect(done.providerMeta?.provider).toBe("acme");
      expect(done.providerMeta?.privacyTier).toBe("tee");
      expect(done.providerMeta?.billedCostUsd).toBe(0.00123);
      expect(done.providerMeta?.balanceUsd).toBe(4.5);
      expect(done.providerMeta?.finishReason).toBe("stop");
      expect(done.providerMeta?.raw).toEqual({
        generationId: "gen_123",
        provider: "acme",
        privacy_tier: "tee",
        input_tokens: 12,
        output_tokens: 8,
        reasoning_tokens: 2,
        billed_cost_usd: 0.00123,
        balance_usd: 4.5,
      });
    }
  });

  test("handles sparse ut metadata with alternate keys and string numbers", async () => {
    scenario = "ut-minimal";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "ut_live_secret" }));
    const events = await collect(adapter.stream(makeRequest()));
    const done = events[events.length - 1];
    expect(done.type).toBe("done");
    if (done.type === "done") {
      expect(done.providerMeta?.generationId).toBe("gen_9");
      expect(done.providerMeta?.billedCostUsd).toBe(0.002);
      expect(done.providerMeta?.balanceUsd).toBe(1.25);
      expect(done.providerMeta?.provider).toBeUndefined();
      expect(done.providerMeta?.privacyTier).toBeUndefined();
      expect(done.usage?.costUsd).toBe(0.002);
      expect(done.usage?.totalTokens).toBe(0);
    }
  });

  test("surfaces a budget finish_reason in done", async () => {
    scenario = "budget";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "ut_live_secret" }));
    const events = await collect(adapter.stream(makeRequest()));
    const done = events[events.length - 1];
    expect(done.type).toBe("done");
    if (done.type === "done") {
      expect(done.finishReason).toBe("budget");
      expect(done.providerMeta?.finishReason).toBe("budget");
      expect(done.usage?.costUsd).toBe(0.00042);
      expect(done.usage?.totalTokens).toBe(18);
    }
  });

  test("decodes HTTP errors with specific guidance", async () => {
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "ut_live_secret" }));
    const cases: Array<{ scenario: string; status: number; code: string; includes: string[] }> = [
      { scenario: "error-401", status: 401, code: "invalid_api_key", includes: ["HTTP 401", "invalid, revoked, or expired"] },
      { scenario: "error-402-balance", status: 402, code: "insufficient_balance", includes: ["HTTP 402", "insufficient account balance", "Top up"] },
      { scenario: "error-402-budget", status: 402, code: "key_budget_exceeded", includes: ["HTTP 402", "key_budget_exceeded", "spending limit"] },
      { scenario: "error-402-unknown", status: 402, code: "payment_required", includes: ["HTTP 402"] },
      { scenario: "error-404", status: 404, code: "not_found", includes: ["HTTP 404", "catalog", ":tee"] },
      { scenario: "error-413", status: 413, code: "payload_too_large", includes: ["HTTP 413", "Compact"] },
      { scenario: "error-422", status: 422, code: "validation_error", includes: ["HTTP 422", "model id and parameters"] },
      { scenario: "error-429", status: 429, code: "rate_limited", includes: ["HTTP 429", "Wait a moment"] },
    ];
    for (const item of cases) {
      scenario = item.scenario;
      let error: unknown;
      try {
        await collect(adapter.stream(makeRequest()));
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(ProviderError);
      const providerError = error as ProviderError;
      expect(providerError.status).toBe(item.status);
      expect(providerError.code).toBe(item.code);
      for (const text of item.includes) expect(providerError.message).toContain(text);
    }
  });

  test("classifies 402 errors when the code arrives in different fields", () => {
    const config = makeConfig({ baseUrl });
    const balance = decodeUncensoredTokensError(config, 402, JSON.stringify({ error: { code: "insufficient_balance", message: "no funds" } }));
    expect(balance.code).toBe("insufficient_balance");
    const budget = decodeUncensoredTokensError(config, 402, JSON.stringify({ error: { message: "key_budget_exceeded" } }));
    expect(budget.code).toBe("key_budget_exceeded");
  });
});

describe("UncensoredTokens test()", () => {
  test("verifies the catalog without spending tokens when a key exists", async () => {
    scenario = "ok";
    catalogHits = 0;
    chatHits = 0;
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "ut_live_secret" }));
    const result = await adapter.test();
    expect(result.ok).toBe(true);
    expect(result.models?.length).toBe(2);
    expect(result.message).toContain("No paid request was made");
    expect(catalogHits).toBe(1);
    expect(chatHits).toBe(0);
  });

  test("reports a missing key without making a chat request", async () => {
    scenario = "ok";
    chatHits = 0;
    const adapter = createProviderAdapter(makeConfig({ baseUrl }));
    const result = await adapter.test();
    expect(result.ok).toBe(false);
    expect(result.message).toContain("No API key");
    expect(result.models?.length).toBe(2);
    expect(chatHits).toBe(0);
  });

  test("reports catalog failures", async () => {
    scenario = "catalog-error";
    const adapter = createProviderAdapter(makeConfig({ baseUrl, apiKey: "ut_live_secret" }));
    const result = await adapter.test();
    expect(result.ok).toBe(false);
    expect(result.message).toContain("catalog is unreachable");
  });
});
