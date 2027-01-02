import { messageImageDataUrl } from "@uncensoredcode/protocol";
import type {
  ModelInfo,
  ModelListResult,
  ProviderConfig,
  ProviderMeta,
  ProviderTestResult,
  Usage,
} from "@uncensoredcode/protocol";
import type { ChatMessage, ChatRequest, ChatTool, ProviderAdapter, ProviderStreamEvent } from "./types";
import { ProviderError } from "./types";
import { SseParser, type SseEvent } from "./sse";
import {
  DEFAULT_CONTEXT_WINDOW,
  describeFetchError,
  errorMessage,
  isRecord,
  makeModelInfo,
  normalizeBaseUrl,
  num,
  presetModelInfos,
  str,
} from "./util";

export const DEFAULT_CONNECT_TIMEOUT_MS = 30000;
export const DEFAULT_IDLE_TIMEOUT_MS = 180000;
export const MODELS_TIMEOUT_MS = 15000;

export function mapChatMessages(messages: ChatMessage[]): Record<string, unknown>[] {
  return messages.map((message) => {
    if (message.role === "assistant") {
      const mapped: Record<string, unknown> = { role: "assistant", content: message.content ?? "" };
      if (message.toolCalls && message.toolCalls.length > 0) {
        mapped.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        }));
      }
      return mapped;
    }
    if (message.role === "tool") {
      return {
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: message.content ?? "",
      };
    }
    if (message.role === "user" && message.images && message.images.length > 0) {
      const content: Record<string, unknown>[] = [];
      if ((message.content ?? "").trim()) content.push({ type: "text", text: message.content });
      for (const image of message.images) content.push({ type: "image_url", image_url: { url: messageImageDataUrl(image) } });
      return { role: "user", content };
    }
    return { role: message.role, content: message.content ?? "" };
  });
}

export function mapTools(tools: ChatTool[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export type ReasoningDialect = "openai" | "uncensoredtokens" | "openrouter";

export function buildChatRequestBody(
  request: ChatRequest,
  includeStreamOptions = true,
  reasoningDialect: ReasoningDialect = "openai",
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: request.model,
    messages: mapChatMessages(request.messages),
    stream: true,
  };
  if (includeStreamOptions) body.stream_options = { include_usage: true };
  if (request.tools.length > 0) {
    body.tools = mapTools(request.tools);
    body.tool_choice = "auto";
  }
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.maxOutputTokens !== undefined) body.max_tokens = request.maxOutputTokens;
  if (request.reasoningEffort !== undefined) {
    const level = request.reasoningEffort;
    if (reasoningDialect === "uncensoredtokens" || reasoningDialect === "openrouter") {
      body.reasoning = level === "off" ? { enabled: false } : { effort: level };
    } else {
      body.reasoning_effort = level === "off" ? "none" : level;
    }
  }
  return body;
}

export function buildProviderHeaders(config: ProviderConfig, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: accept,
  };
  const key = config.apiKey?.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

export function normalizeOpenAIUsage(raw: unknown): Usage | undefined {
  if (!isRecord(raw)) return undefined;
  const input = num(raw.prompt_tokens) ?? num(raw.input_tokens) ?? num(raw.inputTokens);
  const output = num(raw.completion_tokens) ?? num(raw.output_tokens) ?? num(raw.outputTokens);
  const total = num(raw.total_tokens) ?? num(raw.totalTokens);
  if (input === undefined && output === undefined && total === undefined) return undefined;
  const inputTokens = input ?? 0;
  const outputTokens = output ?? 0;
  const usage: Usage = {
    inputTokens,
    outputTokens,
    totalTokens: total ?? inputTokens + outputTokens,
  };
  const promptDetails = isRecord(raw.prompt_tokens_details)
    ? raw.prompt_tokens_details
    : isRecord(raw.input_tokens_details)
      ? raw.input_tokens_details
      : undefined;
  const completionDetails = isRecord(raw.completion_tokens_details)
    ? raw.completion_tokens_details
    : isRecord(raw.output_tokens_details)
      ? raw.output_tokens_details
      : undefined;
  const cached =
    num(promptDetails?.cached_tokens) ?? num(raw.cached_input_tokens) ?? num(raw.prompt_cache_hit_tokens);
  if (cached !== undefined) usage.cachedInputTokens = cached;
  const reasoning = num(completionDetails?.reasoning_tokens) ?? num(raw.reasoning_tokens);
  if (reasoning !== undefined) usage.reasoningTokens = reasoning;
  const cost = num(raw.cost_usd) ?? num(raw.total_cost_usd);
  if (cost !== undefined) usage.costUsd = cost;
  return usage;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    let out = "";
    for (const part of value) {
      if (typeof part === "string") out += part;
      else if (isRecord(part)) {
        if (typeof part.text === "string") out += part.text;
        else if (typeof part.content === "string") out += part.content;
      }
    }
    return out;
  }
  if (isRecord(value) && typeof value.text === "string") return value.text;
  return "";
}

export interface UtExtracted {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  billedCostUsd?: number;
  balanceUsd?: number;
  generationId?: string;
  provider?: string;
  privacyTier?: string;
  finishReason?: string;
  route?: string;
}

function firstNumber(records: unknown[], keys: string[]): number | undefined {
  for (const record of records) {
    if (!isRecord(record)) continue;
    for (const key of keys) {
      const value = num(record[key]);
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function firstString(records: unknown[], keys: string[]): string | undefined {
  for (const record of records) {
    if (!isRecord(record)) continue;
    for (const key of keys) {
      const value = str(record[key]);
      if (value !== undefined) return value.trim();
    }
  }
  return undefined;
}

export function extractUtMetadata(ut: Record<string, unknown>): UtExtracted {
  const usageRecords: unknown[] = [ut, ut.usage, ut.token_usage, ut.tokens, ut.meta];
  const billingRecords: unknown[] = [ut, ut.billing, ut.account, ut.cost, ut.meta, ut.usage];
  const routeRecords: unknown[] = [isRecord(ut.route) ? ut.route : {}, isRecord(ut.routing) ? ut.routing : {}];
  const privacyRecords: unknown[] = [ut, isRecord(ut.privacy) ? ut.privacy : {}, ...routeRecords];
  const outputDetails = isRecord(ut.output_tokens_details)
    ? ut.output_tokens_details
    : isRecord(ut.completion_tokens_details)
      ? ut.completion_tokens_details
      : {};
  const result: UtExtracted = {};
  const input = firstNumber(usageRecords, ["input_tokens", "prompt_tokens", "inputTokens", "promptTokens"]);
  if (input !== undefined) result.inputTokens = input;
  const output = firstNumber(usageRecords, ["output_tokens", "completion_tokens", "outputTokens", "completionTokens"]);
  if (output !== undefined) result.outputTokens = output;
  const reasoning = firstNumber([ut, outputDetails, ...usageRecords], ["reasoning_tokens", "reasoningTokens"]);
  if (reasoning !== undefined) result.reasoningTokens = reasoning;
  const total = firstNumber(usageRecords, ["total_tokens", "totalTokens"]);
  if (total !== undefined) result.totalTokens = total;
  const billed = firstNumber(billingRecords, [
    "billed_cost_usd",
    "cost_usd",
    "billed_cost",
    "total_cost_usd",
    "billedCostUsd",
    "costUsd",
    "cost",
  ]);
  if (billed !== undefined) result.billedCostUsd = billed;
  const balance = firstNumber([ut, ut.account, ut.billing, ut.wallet, ut.meta], [
    "balance_usd",
    "balance",
    "remaining_balance_usd",
    "remaining_balance",
    "balanceUsd",
    "credits_remaining_usd",
  ]);
  if (balance !== undefined) result.balanceUsd = balance;
  const generationId = firstString([ut, ut.generation, ut.meta, ut.billing], [
    "generationId",
    "generation_id",
    "generation",
    "id",
  ]);
  if (generationId !== undefined) result.generationId = generationId;
  const directRoute = str(ut.route);
  if (directRoute !== undefined) result.route = directRoute;
  const route = firstString([ut, ...routeRecords], ["route", "route_name", "routeName", "upstream"]);
  if (route !== undefined) result.route = route;
  const provider = firstString([ut, ...routeRecords], ["provider", "provider_name", "providerLabel", "upstream_provider"]);
  if (provider !== undefined) result.provider = provider;
  const privacyTier = firstString(privacyRecords, [
    "privacy_tier",
    "privacyTier",
    "privacy_level",
    "privacyLevel",
    "tier",
  ]);
  if (privacyTier !== undefined) result.privacyTier = privacyTier;
  const finishReason = firstString([ut, ut.meta], ["finish_reason", "finishReason"]);
  if (finishReason !== undefined) result.finishReason = finishReason;
  return result;
}

export interface ParseStreamOptions {
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  utMetadata?: boolean;
}

interface StreamState {
  usage?: Usage;
  finishReason?: string;
  ut?: UtExtracted;
  utRaw?: Record<string, unknown>;
  done: boolean;
  error?: ProviderError;
}

export function errorFromStreamPayload(payload: unknown): ProviderError | undefined {
  if (!isRecord(payload)) return undefined;
  const raw = payload.error;
  if (raw === undefined || raw === null) return undefined;
  if (isRecord(raw)) {
    const message = str(raw.message) ?? str(raw.detail) ?? str(raw.error_msg) ?? "Provider stream returned an error";
    const code = str(raw.code) ?? str(raw.type) ?? "provider_stream_error";
    return new ProviderError(message, code, { details: raw });
  }
  return new ProviderError(typeof raw === "string" ? raw : JSON.stringify(raw), "provider_stream_error");
}

function mergeStreamUsage(current: Usage | undefined, next: Usage): Usage {
  if (!current) return next;
  const merged: Usage = {
    inputTokens: next.inputTokens || current.inputTokens,
    outputTokens: next.outputTokens || current.outputTokens,
    totalTokens: next.totalTokens || current.totalTokens,
  };
  const cached = next.cachedInputTokens ?? current.cachedInputTokens;
  if (cached !== undefined) merged.cachedInputTokens = cached;
  const reasoning = next.reasoningTokens ?? current.reasoningTokens;
  if (reasoning !== undefined) merged.reasoningTokens = reasoning;
  const cost = next.costUsd ?? current.costUsd;
  if (cost !== undefined) merged.costUsd = cost;
  return merged;
}

function processSseEvent(sse: SseEvent, state: StreamState, utMetadata: boolean): ProviderStreamEvent[] {
  const data = sse.data.trim();
  if (!data) return [];
  if (data === "[DONE]") {
    state.done = true;
    return [];
  }
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return [];
  }
  if (!isRecord(payload)) return [];
  const embeddedError = errorFromStreamPayload(payload);
  if (embeddedError) {
    state.error = embeddedError;
    return [];
  }
  const events: ProviderStreamEvent[] = [];
  if (utMetadata && isRecord(payload.ut)) {
    state.utRaw = payload.ut;
    state.ut = extractUtMetadata(payload.ut);
  }
  const rawUsage = isRecord(payload.usage) ? payload.usage : undefined;
  if (rawUsage) {
    const usage = normalizeOpenAIUsage(rawUsage);
    if (usage) {
      state.usage = mergeStreamUsage(state.usage, usage);
      events.push({ type: "usage", usage: state.usage });
    }
  } else if (payload.done === true) {
    const promptEval = num(payload.prompt_eval_count);
    const evalCount = num(payload.eval_count);
    if (promptEval !== undefined || evalCount !== undefined) {
      const usage: Usage = {
        inputTokens: promptEval ?? 0,
        outputTokens: evalCount ?? 0,
        totalTokens: (promptEval ?? 0) + (evalCount ?? 0),
      };
      state.usage = mergeStreamUsage(state.usage, usage);
      events.push({ type: "usage", usage: state.usage });
    }
  }
  if (Array.isArray(payload.choices)) {
    for (const choice of payload.choices) {
      if (!isRecord(choice)) continue;
      const delta = isRecord(choice.delta) ? choice.delta : isRecord(choice.message) ? choice.message : undefined;
      if (delta) {
        const content = textOf(delta.content);
        if (content) events.push({ type: "text_delta", delta: content });
        const reasoningValue = delta.reasoning_content ?? delta.reasoning ?? delta.thinking;
        const reasoning = textOf(reasoningValue);
        if (reasoning) events.push({ type: "reasoning_delta", delta: reasoning });
        if (Array.isArray(delta.tool_calls)) {
          for (let i = 0; i < delta.tool_calls.length; i++) {
            const rawCall = delta.tool_calls[i];
            if (!isRecord(rawCall)) continue;
            const index = typeof rawCall.index === "number" && Number.isFinite(rawCall.index) ? rawCall.index : i;
            const id = str(rawCall.id);
            const fn = isRecord(rawCall.function) ? rawCall.function : isRecord(rawCall.function_call) ? rawCall.function_call : undefined;
            const name = fn ? str(fn.name) : undefined;
            const rawArgs = fn?.arguments;
            const argumentsDelta =
              typeof rawArgs === "string" ? rawArgs : rawArgs !== undefined && rawArgs !== null ? JSON.stringify(rawArgs) : undefined;
            if (id === undefined && name === undefined && argumentsDelta === undefined) continue;
            const event: ProviderStreamEvent = { type: "tool_call_delta", index };
            if (id !== undefined) event.id = id;
            if (name !== undefined) event.name = name;
            if (argumentsDelta !== undefined) event.argumentsDelta = argumentsDelta;
            events.push(event);
          }
        }
      }
      const finish = str(choice.finish_reason);
      if (finish !== undefined) state.finishReason = finish;
    }
  }
  return events;
}

type StreamReadResult = { done: true; value?: undefined } | { done: false; value: Uint8Array };

export async function* parseOpenAIStream(
  body: ReadableStream<Uint8Array>,
  options: ParseStreamOptions = {},
): AsyncGenerator<ProviderStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const state: StreamState = { done: false };
  const utMetadata = options.utMetadata === true;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const isAborted = () => options.signal?.aborted === true;
  const readNext = async (): Promise<StreamReadResult> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const readPromise = reader.read() as Promise<StreamReadResult>;
      if (!idleTimeoutMs || idleTimeoutMs <= 0) return await readPromise;
      return await Promise.race([
        readPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new ProviderError(`Stream timed out after ${idleTimeoutMs} ms without data`, "timeout"));
          }, idleTimeoutMs);
        }),
      ]);
    } catch (err) {
      if (isAborted()) throw new ProviderError("Request aborted", "aborted");
      if (err instanceof ProviderError) throw err;
      throw new ProviderError(`Stream read failed: ${errorMessage(err)}`, "stream_error", { cause: err });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  try {
    while (!state.done) {
      if (isAborted()) throw new ProviderError("Request aborted", "aborted");
      const result = await readNext();
      if (result.done) {
        const rest = decoder.decode();
        const tail = rest ? parser.feed(rest) : [];
        tail.push(...parser.flush());
        for (const sse of tail) {
          if (state.done) break;
          for (const event of processSseEvent(sse, state, utMetadata)) yield event;
          if (state.error) throw state.error;
        }
        break;
      }
      const text = decoder.decode(result.value, { stream: true });
      if (!text) continue;
      for (const sse of parser.feed(text)) {
        if (state.done) break;
        for (const event of processSseEvent(sse, state, utMetadata)) yield event;
        if (state.error) throw state.error;
      }
    }
  } catch (err) {
    if (isAborted()) throw new ProviderError("Request aborted", "aborted");
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(`Stream failed: ${errorMessage(err)}`, "stream_error", { cause: err });
  } finally {
    try {
      await reader.cancel();
    } catch {
      void 0;
    }
    try {
      reader.releaseLock();
    } catch {
      void 0;
    }
  }
  if (state.error) throw state.error;
  const ut = state.ut;
  let finishReason = ut?.finishReason ?? state.finishReason ?? "stop";
  if (ut?.finishReason === "budget" || state.finishReason === "budget") finishReason = "budget";
  let usage = state.usage;
  let providerMeta: ProviderMeta | undefined;
  if (utMetadata) {
    const hasUtUsage =
      ut !== undefined &&
      (ut.inputTokens !== undefined ||
        ut.outputTokens !== undefined ||
        ut.totalTokens !== undefined ||
        ut.billedCostUsd !== undefined);
    if (usage || hasUtUsage) {
      const inputTokens = ut?.inputTokens ?? usage?.inputTokens ?? 0;
      const outputTokens = ut?.outputTokens ?? usage?.outputTokens ?? 0;
      const totalTokens = ut?.totalTokens ?? (ut?.inputTokens !== undefined || ut?.outputTokens !== undefined ? inputTokens + outputTokens : usage?.totalTokens ?? inputTokens + outputTokens);
      const merged: Usage = { inputTokens, outputTokens, totalTokens };
      if (usage?.cachedInputTokens !== undefined) merged.cachedInputTokens = usage.cachedInputTokens;
      const reasoningTokens = ut?.reasoningTokens ?? usage?.reasoningTokens;
      if (reasoningTokens !== undefined) merged.reasoningTokens = reasoningTokens;
      const costUsd = ut?.billedCostUsd ?? usage?.costUsd;
      if (costUsd !== undefined) merged.costUsd = costUsd;
      usage = merged;
    }
    if (ut) {
      providerMeta = { finishReason };
      if (ut.generationId !== undefined) providerMeta.generationId = ut.generationId;
      if (ut.provider !== undefined) providerMeta.provider = ut.provider;
      if (ut.privacyTier !== undefined) providerMeta.privacyTier = ut.privacyTier;
      if (ut.billedCostUsd !== undefined) providerMeta.billedCostUsd = ut.billedCostUsd;
      if (ut.balanceUsd !== undefined) providerMeta.balanceUsd = ut.balanceUsd;
      if (ut.route !== undefined) providerMeta.route = ut.route;
      if (state.utRaw) providerMeta.raw = state.utRaw;
    }
  }
  if (!providerMeta) providerMeta = { finishReason };
  const done: ProviderStreamEvent = { type: "done", finishReason, providerMeta };
  if (usage) done.usage = usage;
  yield done;
}

export function extractErrorPayload(bodyText: string): { message: string; code?: string; type?: string } {
  const fallback = bodyText.trim().slice(0, 600);
  try {
    const json: unknown = JSON.parse(bodyText);
    if (isRecord(json)) {
      const raw = json.error;
      if (isRecord(raw)) {
        const rawMessage = raw.message ?? raw.detail ?? raw.error_msg ?? raw.msg;
        const message = typeof rawMessage === "string" ? rawMessage : rawMessage !== undefined ? JSON.stringify(rawMessage) : fallback;
        const code = str(raw.code) ?? (typeof raw.code === "number" ? String(raw.code) : undefined) ?? str(json.code);
        const type = str(raw.type) ?? str(json.type);
        return { message: message || "Unknown error", code, type };
      }
      if (typeof raw === "string" && raw.trim()) {
        return { message: raw, code: str(json.code) ?? str(json.type), type: str(json.type) };
      }
      const detail = json.detail;
      const message =
        str(json.message) ??
        str(json.error_description) ??
        str(json.msg) ??
        (typeof detail === "string" ? detail : detail !== undefined ? JSON.stringify(detail) : undefined);
      if (message) return { message, code: str(json.code) ?? (typeof json.code === "number" ? String(json.code) : undefined), type: str(json.type) };
    }
  } catch {
    void 0;
  }
  return { message: fallback || "Empty error response" };
}

export function decodeOpenAIHttpError(status: number, bodyText: string, label: string): ProviderError {
  const { message, code } = extractErrorPayload(bodyText);
  const detail = message.length > 700 ? `${message.slice(0, 700)}...` : message;
  let summary: string;
  let errorCode = code ?? `http_${status}`;
  switch (status) {
    case 400:
      summary = `${label} rejected the request as invalid (HTTP 400)`;
      break;
    case 401:
      summary = `${label} rejected the API key (HTTP 401): the key is missing, invalid, revoked, or expired`;
      errorCode = code ?? "unauthorized";
      break;
    case 402:
      summary = `Payment required by ${label} (HTTP 402): check your credits or balance`;
      errorCode = code ?? "payment_required";
      break;
    case 403:
      summary = `${label} denied access (HTTP 403): the key lacks permission for this request`;
      errorCode = code ?? "forbidden";
      break;
    case 404:
      summary = `${label} could not find the endpoint or model (HTTP 404): check the base URL and model id`;
      errorCode = code ?? "not_found";
      break;
    case 408:
      summary = `${label} timed out waiting for the request (HTTP 408)`;
      errorCode = code ?? "timeout";
      break;
    case 413:
      summary = `${label} rejected the request as too large (HTTP 413): shorten or compact the conversation`;
      errorCode = code ?? "payload_too_large";
      break;
    case 422:
      summary = `${label} rejected the request parameters (HTTP 422)`;
      errorCode = code ?? "validation_error";
      break;
    case 429:
      summary = `${label} rate limited the request (HTTP 429): slow down or check your quota`;
      errorCode = code ?? "rate_limited";
      break;
    case 500:
    case 502:
    case 503:
    case 504:
      summary = `${label} had a server error (HTTP ${status})`;
      errorCode = code ?? "server_error";
      break;
    default:
      summary = `Request to ${label} failed with HTTP ${status}`;
      break;
  }
  return new ProviderError(`${summary}: ${detail}`, errorCode, { status });
}

function pricingPerMillion(pricing: unknown, key: "prompt" | "completion"): number | undefined {
  if (!isRecord(pricing)) return undefined;
  const perToken = num(pricing[key]);
  if (perToken === undefined) return undefined;
  return perToken * 1_000_000;
}

function mapOpenAIModel(raw: Record<string, unknown>, id: string, config: ProviderConfig): ModelInfo {
  const topProvider = isRecord(raw.top_provider) ? raw.top_provider : undefined;
  const architecture = isRecord(raw.architecture) ? raw.architecture : undefined;
  const caps = isRecord(raw.capabilities) ? raw.capabilities : undefined;
  const contextWindow =
    num(raw.context_length) ??
    num(raw.context_window) ??
    num(raw.max_context_length) ??
    num(raw.contextWindow) ??
    num(raw.context) ??
    num(topProvider?.context_length) ??
    DEFAULT_CONTEXT_WINDOW;
  const maxOutputTokens =
    num(raw.max_output_tokens) ??
    num(raw.max_completion_tokens) ??
    num(raw.maxOutputTokens) ??
    num(topProvider?.max_completion_tokens);
  const inputPrice =
    num(raw.prompt_per_million) ??
    num(raw.input_price_per_million) ??
    num(raw.inputPrice) ??
    pricingPerMillion(raw.pricing, "prompt");
  const outputPrice =
    num(raw.completion_per_million) ??
    num(raw.output_price_per_million) ??
    num(raw.outputPrice) ??
    pricingPerMillion(raw.pricing, "completion");
  const modalities: string[] = [];
  if (Array.isArray(architecture?.input_modalities)) {
    for (const item of architecture.input_modalities) if (typeof item === "string") modalities.push(item);
  }
  if (Array.isArray(raw.input_modalities)) {
    for (const item of raw.input_modalities) if (typeof item === "string") modalities.push(item);
  }
  const reasoning =
    caps?.reasoning === true ||
    raw.supports_reasoning === true ||
    raw.reasoning === true ||
    (Array.isArray(raw.supported_parameters) && raw.supported_parameters.includes("reasoning"));
  const vision = caps?.vision === true || raw.supports_vision === true || modalities.includes("image");
  const tags = Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : undefined;
  return makeModelInfo(id, config, {
    name: str(raw.name) ?? id,
    contextWindow,
    maxOutputTokens,
    inputPrice,
    outputPrice,
    capabilities: { tools: caps?.tools !== false, reasoning, vision, streaming: true },
    description: str(raw.description),
    tags: tags && tags.length > 0 ? tags : undefined,
  });
}

export async function fetchOpenAIModelList(config: ProviderConfig): Promise<ModelInfo[]> {
  const base = normalizeBaseUrl(config.baseUrl);
  const url = `${base}/models`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: buildProviderHeaders(config, "application/json"),
      signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });
  } catch (err) {
    const reason = describeFetchError(err);
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new ProviderError(
      timedOut
        ? `Timed out after ${MODELS_TIMEOUT_MS} ms while listing models from ${config.name} at ${base}`
        : `Could not reach ${config.name} at ${base} to list models: ${reason}`,
      timedOut ? "timeout" : "network_error",
      { cause: err },
    );
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) throw decodeOpenAIHttpError(response.status, text, config.name);
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new ProviderError(`${config.name} returned invalid JSON from ${url}`, "invalid_response");
  }
  const rawItems: unknown[] = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.data)
      ? payload.data
      : isRecord(payload) && Array.isArray(payload.models)
        ? payload.models
        : [];
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of rawItems) {
    if (typeof item === "string") {
      if (item && !seen.has(item)) {
        seen.add(item);
        models.push(makeModelInfo(item, config));
      }
      continue;
    }
    if (!isRecord(item)) continue;
    const id = str(item.id) ?? str(item.model) ?? str(item.name);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push(mapOpenAIModel(item, id, config));
  }
  return models;
}

export async function testOpenAICompatible(config: ProviderConfig): Promise<ProviderTestResult> {
  const started = performance.now();
  try {
    const models = await fetchOpenAIModelList(config);
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    const message =
      models.length > 0
        ? `Connected to ${config.name} in ${latencyMs} ms. ${models.length} model${models.length === 1 ? "" : "s"} available.`
        : `Connected to ${config.name} in ${latencyMs} ms, but the server reported no models.`;
    return { ok: true, message, latencyMs, models };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    return {
      ok: false,
      message: `Connection test for ${config.name} failed after ${latencyMs} ms: ${errorMessage(err)}`,
      latencyMs,
    };
  }
}

export interface StreamChatOptions {
  utMetadata?: boolean;
  decodeError?: (status: number, bodyText: string) => ProviderError;
  connectTimeoutMs?: number;
  idleTimeoutMs?: number;
  reasoningDialect?: ReasoningDialect;
}

export async function* streamOpenAICompatible(
  config: ProviderConfig,
  request: ChatRequest,
  signal?: AbortSignal,
  options: StreamChatOptions = {},
): AsyncGenerator<ProviderStreamEvent> {
  const base = normalizeBaseUrl(config.baseUrl);
  const url = `${base}/chat/completions`;
  const headers = buildProviderHeaders(config, "text/event-stream");
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  let response: Response | undefined;
  const reasoningDialect: ReasoningDialect = options.reasoningDialect ?? (config.preset === "openrouter" ? "openrouter" : "openai");
  try {
    let includeStreamOptions = true;
    let effectiveRequest = request;
    for (let attempt = 0; attempt < 3; attempt++) {
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, connectTimeoutMs);
      try {
        response = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(buildChatRequestBody(effectiveRequest, includeStreamOptions, reasoningDialect)),
          signal: controller.signal,
        });
      } catch (err) {
        if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
        if (timedOut) throw new ProviderError(`Connection to ${config.name} at ${base} timed out after ${connectTimeoutMs} ms`, "timeout", { cause: err });
        throw new ProviderError(`Could not connect to ${config.name} at ${base}: ${describeFetchError(err)}`, "network_error", { cause: err });
      } finally {
        clearTimeout(timer);
      }
      if (response.ok) break;
      const text = await response.text().catch(() => "");
      const retryWithoutStreamOptions =
        includeStreamOptions && response.status === 400 && /stream_options|stream options/i.test(text);
      if (retryWithoutStreamOptions) {
        includeStreamOptions = false;
        continue;
      }
      const retryWithoutReasoning =
        effectiveRequest.reasoningEffort !== undefined &&
        (response.status === 400 || response.status === 422) &&
        /reasoning|effort|thinking|unsupported|unrecognized|unknown (field|parameter)/i.test(text);
      if (retryWithoutReasoning) {
        effectiveRequest = { ...effectiveRequest, reasoningEffort: undefined };
        continue;
      }
      if (options.decodeError) throw options.decodeError(response.status, text);
      throw decodeOpenAIHttpError(response.status, text, config.name);
    }
    if (!response) throw new ProviderError(`No response received from ${config.name}`, "invalid_response");
    if (!response.body) throw new ProviderError(`${config.name} returned an empty response stream`, "invalid_response");
    yield* parseOpenAIStream(response.body, {
      signal,
      idleTimeoutMs: options.idleTimeoutMs,
      utMetadata: options.utMetadata,
    });
  } catch (err) {
    if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(`Stream from ${config.name} failed: ${errorMessage(err)}`, "stream_error", { cause: err });
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export function createOpenAICompatibleAdapter(config: ProviderConfig): ProviderAdapter {
  return {
    config,
    async listModels(): Promise<ModelListResult> {
      try {
        const models = await fetchOpenAIModelList(config);
        return { models, source: "api" };
      } catch (err) {
        if (config.models.length > 0) {
          return {
            models: presetModelInfos(config),
            source: "preset",
            warning: `Could not list models from ${config.name} (${errorMessage(err)}). Showing ${config.models.length} configured model${config.models.length === 1 ? "" : "s"} instead.`,
          };
        }
        throw err instanceof ProviderError
          ? err
          : new ProviderError(`Could not list models from ${config.name}: ${errorMessage(err)}`, "list_models_failed", { cause: err });
      }
    },
    async test(): Promise<ProviderTestResult> {
      return testOpenAICompatible(config);
    },
    stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
      return streamOpenAICompatible(config, request, signal);
    },
  };
}
