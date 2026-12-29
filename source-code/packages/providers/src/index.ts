import type { ProviderConfig } from "@uncensoredcode/protocol";
import type { ProviderAdapter, ProviderAdapterOptions } from "./types";
import { ProviderError } from "./types";
import { createOpenAICompatibleAdapter } from "./openai";
import { createChatGptAdapter } from "./chatgpt";
import { createAnthropicAdapter } from "./anthropic";
import { createUncensoredTokensAdapter } from "./uncensoredtokens";
import { createMockAdapter } from "./mock";

export * from "./types";
export * from "./sse";
export * from "./pricing";
export * from "./util";
export * from "./openai";
export * from "./chatgpt";
export * from "./anthropic";
export * from "./uncensoredtokens";
export * from "./mock";

export function createProviderAdapter(config: ProviderConfig, options: ProviderAdapterOptions = {}): ProviderAdapter {
  switch (config.kind) {
    case "openai-compatible":
      return createOpenAICompatibleAdapter(config);
    case "openai-chatgpt":
      return createChatGptAdapter(config, options);
    case "anthropic":
      return createAnthropicAdapter(config);
    case "uncensoredtokens":
      return createUncensoredTokensAdapter(config);
    case "mock":
      return createMockAdapter(config);
    default: {
      const kind = (config as { kind?: unknown }).kind;
      throw new ProviderError(`Unsupported provider kind: ${String(kind)}`, "unsupported_provider");
    }
  }
}
