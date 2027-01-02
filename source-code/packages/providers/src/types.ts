import type {
  MessageImage,
  ModelListResult,
  ProviderConfig,
  ProviderMeta,
  ProviderTestResult,
  ThinkingLevel,
  ToolCall,
  Usage,
} from "@uncensoredcode/protocol";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  images?: MessageImage[];
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
}

export interface ChatTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  tools: ChatTool[];
  temperature?: number;
  maxOutputTokens?: number;
  /** Deliberate reasoning depth; adapters translate it to each provider's request field. */
  reasoningEffort?: ThinkingLevel;
}

export type ProviderStreamEvent =
  | { type: "text_delta"; delta: string }
  | { type: "reasoning_delta"; delta: string }
  | { type: "tool_call_delta"; index: number; id?: string; name?: string; argumentsDelta?: string }
  | { type: "usage"; usage: Usage }
  | { type: "done"; finishReason: string; usage?: Usage; providerMeta?: ProviderMeta }
  | { type: "error"; message: string; code?: string };

export interface ProviderAdapterOptions {
  getAccessToken?: (options?: { forceRefresh?: boolean; rejectedToken?: string }) => Promise<string>;
  apiKey?: string;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
}

export interface ProviderAdapter {
  config: ProviderConfig;
  listModels(): Promise<ModelListResult>;
  test(): Promise<ProviderTestResult>;
  stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent>;
}

export interface ProviderErrorOptions {
  status?: number;
  details?: unknown;
  cause?: unknown;
}

export class ProviderError extends Error {
  code: string;
  status?: number;
  details?: unknown;

  constructor(message: string, code = "provider_error", options?: ProviderErrorOptions) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = options?.status;
    this.details = options?.details;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}
