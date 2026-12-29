import { describe, expect, test } from "bun:test";
import { buildAnthropicRequestBody, buildChatRequestBody, type ChatRequest } from "../src";

function request(reasoningEffort?: ChatRequest["reasoningEffort"]): ChatRequest {
  return {
    model: "test-model",
    messages: [{ role: "user", content: "Build a landing page" }],
    tools: [],
    ...(reasoningEffort ? { reasoningEffort } : {}),
  };
}

describe("thinking level request mapping", () => {
  test("OpenAI-compatible sends reasoning_effort and maps off to none", () => {
    expect(buildChatRequestBody(request("high")).reasoning_effort).toBe("high");
    expect(buildChatRequestBody(request("low")).reasoning_effort).toBe("low");
    expect(buildChatRequestBody(request("off")).reasoning_effort).toBe("none");
    expect("reasoning_effort" in buildChatRequestBody(request())).toBe(false);
  });

  test("UncensoredTokens uses its reasoning extension and disables with enabled:false", () => {
    expect(buildChatRequestBody(request("high"), true, "uncensoredtokens").reasoning).toEqual({ effort: "high" });
    expect(buildChatRequestBody(request("medium"), true, "uncensoredtokens").reasoning).toEqual({ effort: "medium" });
    expect(buildChatRequestBody(request("off"), true, "uncensoredtokens").reasoning).toEqual({ enabled: false });
    expect("reasoning_effort" in buildChatRequestBody(request("high"), true, "uncensoredtokens")).toBe(false);
    expect("reasoning" in buildChatRequestBody(request(), true, "uncensoredtokens")).toBe(false);
  });

  test("OpenRouter dialect uses reasoning effort with enabled:false for off", () => {
    expect(buildChatRequestBody(request("high"), true, "openrouter").reasoning).toEqual({ effort: "high" });
    expect(buildChatRequestBody(request("off"), true, "openrouter").reasoning).toEqual({ enabled: false });
  });

  test("native Anthropic sends output_config.effort and disables thinking for off", () => {
    expect(buildAnthropicRequestBody(request("high")).output_config).toEqual({ effort: "high" });
    expect(buildAnthropicRequestBody(request("low")).output_config).toEqual({ effort: "low" });
    expect(buildAnthropicRequestBody(request("off")).thinking).toEqual({ type: "disabled" });
    expect("output_config" in buildAnthropicRequestBody(request())).toBe(false);
    expect("thinking" in buildAnthropicRequestBody(request())).toBe(false);
  });
});
