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
import { decodeOpenAIHttpError, MODELS_TIMEOUT_MS, type StreamChatOptions } from "./openai";
import {
  describeFetchError,
  errorMessage,
  isRecord,
  makeModelInfo,
  normalizeBaseUrl,
  num,
  presetModelInfos,
  str,
} from "./util";

export const ANTHROPIC_VERSION = "2023-06-01";
export const DEFAULT_ANTHROPIC_MAX_TOKENS = 8192;
const MODELS_PAGE_LIMIT = 1000;
const MODELS_MAX_PAGES = 10;

export interface AnthropicContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string;
  is_error?: boolean;
  source?: { type: string; media_type?: string; data?: string; url?: string };
}

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
}

export function buildAnthropicHeaders(config: ProviderConfig, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: accept,
    "anthropic-version": ANTHROPIC_VERSION,
  };
  const key = config.apiKey?.trim();
  if (key) headers["x-api-key"] = key;
  return headers;
}

function parseToolInput(argumentsText: string): Record<string, unknown> {
  if (!argumentsText.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(argumentsText);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function mapAnthropicMessages(messages: ChatMessage[]): { system: string; messages: AnthropicMessage[] } {
  const systemParts: string[] = [];
  const out: AnthropicMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      if (message.content.trim()) systemParts.push(message.content);
      continue;
    }
    if (message.role === "user") {
      if (message.images && message.images.length > 0) {
        const blocks: AnthropicContentBlock[] = [];
        if ((message.content ?? "").trim()) blocks.push({ type: "text", text: message.content });
        for (const image of message.images) {
          blocks.push({ type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } });
        }
        out.push({ role: "user", content: blocks });
        continue;
      }
      out.push({ role: "user", content: message.content ?? "" });
      continue;
    }
    if (message.role === "assistant") {
      const blocks: AnthropicContentBlock[] = [];
      if (message.content) blocks.push({ type: "text", text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: parseToolInput(call.arguments),
        });
      }
      out.push({ role: "assistant", content: blocks.length > 0 ? blocks : "" });
      continue;
    }
    const resultBlock: AnthropicContentBlock = {
      type: "tool_result",
      tool_use_id: message.toolCallId ?? "",
      content: message.content ?? "",
    };
    if (message.isError) resultBlock.is_error = true;
    const previous = out[out.length - 1];
    if (previous && previous.role === "user" && Array.isArray(previous.content) && previous.content.every((block) => block.type === "tool_result")) {
      previous.content.push(resultBlock);
    } else {
      out.push({ role: "user", content: [resultBlock] });
    }
  }
  return { system: systemParts.join("\n\n"), messages: out };
}

export function mapAnthropicTools(tools: ChatTool[]): Array<{ name: string; description: string; input_schema: Record<string, unknown> }> {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
}

export function buildAnthropicRequestBody(request: ChatRequest): Record<string, unknown> {
  const mapped = mapAnthropicMessages(request.messages);
  const body: Record<string, unknown> = {
    model: request.model,
    max_tokens: request.maxOutputTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS,
    messages: mapped.messages,
    stream: true,
  };
  if (mapped.system) body.system = mapped.system;
  if (request.tools.length > 0) {
    body.tools = mapAnthropicTools(request.tools);
    body.tool_choice = { type: "auto" };
  }
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.reasoningEffort !== undefined) {
    if (request.reasoningEffort === "off") {
      body.thinking = { type: "disabled" };
    } else {
      body.output_config = { effort: request.reasoningEffort };
    }
  }
  return body;
}

export function mapAnthropicModel(raw: unknown, config: ProviderConfig): ModelInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const id = str(raw.id);
  if (!id) return undefined;
  return makeModelInfo(id, config, {
    name: str(raw.display_name) ?? id,
    contextWindow: num(raw.context_window) ?? 200000,
    maxOutputTokens: num(raw.max_output_tokens) ?? 64000,
    capabilities: { tools: true, reasoning: true, vision: true, streaming: true },
    description: str(raw.description),
  });
}

export async function fetchAnthropicModelList(config: ProviderConfig): Promise<ModelInfo[]> {
  const base = normalizeBaseUrl(config.baseUrl);
  const models: ModelInfo[] = [];
  const seen = new Set<string>();
  let after: string | undefined;
  for (let page = 0; page < MODELS_MAX_PAGES; page++) {
    const url = new URL(`${base}/models`);
    url.searchParams.set("limit", String(MODELS_PAGE_LIMIT));
    if (after) url.searchParams.set("after_id", after);
    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: buildAnthropicHeaders(config, "application/json"),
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
      throw new ProviderError(`${config.name} returned invalid JSON from ${url.toString()}`, "invalid_response");
    }
    const rawItems = isRecord(payload) && Array.isArray(payload.data) ? payload.data : [];
    for (const item of rawItems) {
      const mapped = mapAnthropicModel(item, config);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      models.push(mapped);
    }
    const hasMore = isRecord(payload) && payload.has_more === true;
    const lastId = isRecord(payload) ? str(payload.last_id) : undefined;
    if (!hasMore || !lastId || lastId === after) break;
    after = lastId;
  }
  return models;
}

export async function testAnthropic(config: ProviderConfig): Promise<ProviderTestResult> {
  const started = performance.now();
  try {
    const models = await fetchAnthropicModelList(config);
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

export function mapAnthropicFinishReason(reason: string | undefined): string {
  if (reason === "tool_use") return "tool_calls";
  if (reason === "max_tokens") return "length";
  if (reason === "refusal") return "content_filter";
  if (reason === "end_turn" || reason === "stop_sequence" || reason === "pause_turn") return "stop";
  return reason ?? "stop";
}

interface AnthropicToolBlock {
  toolIndex: number;
  id?: string;
  name?: string;
}

interface AnthropicStreamState {
  done: boolean;
  stopped: boolean;
  stopReason?: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  usageKey?: string;
  nextToolIndex: number;
  tools: Map<number, AnthropicToolBlock>;
  error?: ProviderError;
}

function mergedUsage(state: AnthropicStreamState): Usage | undefined {
  if (state.inputTokens === 0 && state.outputTokens === 0 && state.cachedInputTokens === undefined) return undefined;
  const usage: Usage = {
    inputTokens: state.inputTokens,
    outputTokens: state.outputTokens,
    totalTokens: state.inputTokens + state.outputTokens,
  };
  if (state.cachedInputTokens !== undefined) usage.cachedInputTokens = state.cachedInputTokens;
  return usage;
}

function anthropicError(payload: Record<string, unknown>): ProviderError {
  const raw = isRecord(payload.error) ? payload.error : payload;
  const message = str(raw.message) ?? "Anthropic returned a stream error";
  const code = str(raw.type) ?? str(raw.code) ?? "stream_error";
  const status = num(raw.status);
  const options: { status?: number } = {};
  if (status !== undefined) options.status = status;
  return new ProviderError(message, code, options);
}

function processAnthropicEvent(sse: SseEvent, state: AnthropicStreamState): ProviderStreamEvent[] {
  const data = sse.data.trim();
  if (!data || data === "[DONE]") return [];
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return [];
  }
  if (!isRecord(payload)) return [];
  const type = str(payload.type) ?? sse.event ?? "";
  if (type === "error") {
    state.error = anthropicError(payload);
    return [];
  }
  const events: ProviderStreamEvent[] = [];
  if (type === "message_start") {
    const message = isRecord(payload.message) ? payload.message : {};
    const usage = isRecord(message.usage) ? message.usage : {};
    const input = num(usage.input_tokens);
    if (input !== undefined) state.inputTokens = input;
    const output = num(usage.output_tokens);
    if (output !== undefined) state.outputTokens = output;
    const cached = num(usage.cache_read_input_tokens);
    if (cached !== undefined) state.cachedInputTokens = cached;
    const startReason = str(message.stop_reason);
    if (startReason) state.stopReason = startReason;
    return [];
  }
  if (type === "content_block_start") {
    const blockIndex = num(payload.index) ?? 0;
    const block = isRecord(payload.content_block) ? payload.content_block : undefined;
    if (!block) return [];
    const blockType = str(block.type);
    if (blockType === "text") {
      const text = str(block.text);
      if (text) events.push({ type: "text_delta", delta: text });
    } else if (blockType === "thinking") {
      const thinking = str(block.thinking);
      if (thinking) events.push({ type: "reasoning_delta", delta: thinking });
    } else if (blockType === "tool_use") {
      const toolIndex = state.nextToolIndex;
      state.nextToolIndex += 1;
      const id = str(block.id);
      const name = str(block.name);
      state.tools.set(blockIndex, { toolIndex, id, name });
      const event: ProviderStreamEvent = { type: "tool_call_delta", index: toolIndex };
      if (id !== undefined) event.id = id;
      if (name !== undefined) event.name = name;
      events.push(event);
    }
    return events;
  }
  if (type === "content_block_delta") {
    const blockIndex = num(payload.index) ?? 0;
    const delta = isRecord(payload.delta) ? payload.delta : undefined;
    if (!delta) return [];
    const deltaType = str(delta.type);
    if (deltaType === "text_delta") {
      const text = typeof delta.text === "string" ? delta.text : "";
      if (text) events.push({ type: "text_delta", delta: text });
    } else if (deltaType === "thinking_delta") {
      const thinking = typeof delta.thinking === "string" ? delta.thinking : "";
      if (thinking) events.push({ type: "reasoning_delta", delta: thinking });
    } else if (deltaType === "input_json_delta") {
      const partial = typeof delta.partial_json === "string" ? delta.partial_json : "";
      const tool = state.tools.get(blockIndex);
      if (tool && partial) events.push({ type: "tool_call_delta", index: tool.toolIndex, argumentsDelta: partial });
    }
    return events;
  }
  if (type === "message_delta") {
    const delta = isRecord(payload.delta) ? payload.delta : undefined;
    const reason = delta ? str(delta.stop_reason) : undefined;
    if (reason) state.stopReason = reason;
    const usage = isRecord(payload.usage) ? payload.usage : undefined;
    if (usage) {
      const input = num(usage.input_tokens);
      if (input !== undefined) state.inputTokens = input;
      const output = num(usage.output_tokens);
      if (output !== undefined) state.outputTokens = output;
      const cached = num(usage.cache_read_input_tokens);
      if (cached !== undefined) state.cachedInputTokens = cached;
      const merged = mergedUsage(state);
      if (merged) {
        const key = JSON.stringify(merged);
        if (state.usageKey !== key) {
          state.usageKey = key;
          events.push({ type: "usage", usage: merged });
        }
      }
    }
    return events;
  }
  if (type === "message_stop") {
    state.stopped = true;
    state.done = true;
  }
  return events;
}

type StreamReadResult = { done: true; value?: undefined } | { done: false; value: Uint8Array };

export async function* parseAnthropicStream(
  body: ReadableStream<Uint8Array>,
  options: { signal?: AbortSignal; idleTimeoutMs?: number } = {},
): AsyncGenerator<ProviderStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const state: AnthropicStreamState = {
    done: false,
    stopped: false,
    inputTokens: 0,
    outputTokens: 0,
    nextToolIndex: 0,
    tools: new Map(),
  };
  const idleTimeoutMs = options.idleTimeoutMs ?? 180000;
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
          for (const event of processAnthropicEvent(sse, state)) yield event;
          if (state.error) throw state.error;
        }
        break;
      }
      const text = decoder.decode(result.value, { stream: true });
      if (!text) continue;
      for (const sse of parser.feed(text)) {
        for (const event of processAnthropicEvent(sse, state)) yield event;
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
  const finishReason = mapAnthropicFinishReason(state.stopReason);
  const usage = mergedUsage(state);
  if (usage) {
    const key = JSON.stringify(usage);
    if (state.usageKey !== key) yield { type: "usage", usage };
  }
  const providerMeta: ProviderMeta = { finishReason, provider: "anthropic" };
  const done: ProviderStreamEvent = { type: "done", finishReason, providerMeta };
  if (usage) done.usage = usage;
  yield done;
}

export async function* streamAnthropic(
  config: ProviderConfig,
  request: ChatRequest,
  signal?: AbortSignal,
  options: StreamChatOptions = {},
): AsyncGenerator<ProviderStreamEvent> {
  const base = normalizeBaseUrl(config.baseUrl);
  const url = `${base}/messages`;
  const headers = buildAnthropicHeaders(config, "text/event-stream");
  const connectTimeoutMs = options.connectTimeoutMs ?? 30000;
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  let response: Response | undefined;
  try {
    let effectiveRequest = request;
    for (let attempt = 0; attempt < 2; attempt++) {
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, connectTimeoutMs);
      try {
        response = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(buildAnthropicRequestBody(effectiveRequest)),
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
      const retryWithoutReasoning =
        attempt === 0 &&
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
    yield* parseAnthropicStream(response.body, { signal, idleTimeoutMs: options.idleTimeoutMs });
  } catch (err) {
    if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(`Stream from ${config.name} failed: ${errorMessage(err)}`, "stream_error", { cause: err });
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export function createAnthropicAdapter(config: ProviderConfig): ProviderAdapter {
  return {
    config,
    async listModels(): Promise<ModelListResult> {
      try {
        const models = await fetchAnthropicModelList(config);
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
      return testAnthropic(config);
    },
    stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
      return streamAnthropic(config, request, signal);
    },
  };
}

