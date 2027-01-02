import { zstdCompressSync } from "node:zlib";
import {
  UNCENSOREDCODE_VERSION,
  messageImageDataUrl,
  type ModelInfo,
  type ModelListResult,
  type ProviderConfig,
  type ProviderTestResult,
  type Usage,
} from "@uncensoredcode/protocol";
import type { ChatMessage, ChatRequest, ChatTool, ProviderAdapter, ProviderAdapterOptions, ProviderStreamEvent } from "./types";
import { ProviderError } from "./types";
import { SseParser, type SseEvent } from "./sse";
import { DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS, MODELS_TIMEOUT_MS, normalizeOpenAIUsage } from "./openai";
import { describeFetchError, errorMessage, isRecord, makeModelInfo, normalizeBaseUrl, num, str } from "./util";

const DEFAULT_CHATGPT_CONTEXT_WINDOW = 128000;
const MAX_MODEL_FALLBACKS = 500;

function userAgent(): string {
  return `UncensoredCode/${UNCENSOREDCODE_VERSION}`;
}

async function accessToken(options: ProviderAdapterOptions, forceRefresh: boolean, rejectedToken?: string): Promise<string> {
  if (options.getAccessToken) {
    return options.getAccessToken({ forceRefresh, ...(rejectedToken ? { rejectedToken } : {}) });
  }
  const key = options.apiKey?.trim();
  if (!key) throw new ProviderError("ChatGPT is not signed in. Connect ChatGPT Plan in Providers.", "chatgpt_not_connected");
  return key;
}

function endpoint(config: ProviderConfig, path: string): string {
  return `${normalizeBaseUrl(config.baseUrl)}${path}`;
}

function openAIError(text: string): { message: string; code?: string; param?: string; requestId?: string } {
  const fallback = text.trim().slice(0, 600);
  try {
    const payload: unknown = JSON.parse(text);
    if (!isRecord(payload)) return { message: fallback || "ChatGPT request failed" };
    const raw = payload.error;
    if (isRecord(raw)) {
      const message = str(raw.message) ?? str(raw.detail) ?? fallback;
      const code = str(raw.code) ?? str(raw.type);
      const param = str(raw.param);
      const requestId = str(raw.request_id) ?? str(payload.request_id);
      return {
        message: message || "ChatGPT request failed",
        ...(code ? { code } : {}),
        ...(param ? { param } : {}),
        ...(requestId ? { requestId } : {}),
      };
    }
    if (typeof raw === "string" && raw.trim()) {
      const code = str(payload.code) ?? str(payload.type);
      return { message: raw, ...(code ? { code } : {}) };
    }
    const detail = payload.detail;
    const message =
      str(payload.message) ??
      str(payload.error_description) ??
      (typeof detail === "string" ? detail : detail !== undefined ? JSON.stringify(detail) : undefined);
    if (message) {
      const code = str(payload.code) ?? str(payload.type);
      return { message, ...(code ? { code } : {}) };
    }
  } catch {
    void 0;
  }
  return { message: fallback || "ChatGPT request failed" };
}

export function decodeChatGptHttpError(status: number, bodyText: string): ProviderError {
  const info = openAIError(bodyText);
  const code = info.code ?? `http_${status}`;
  let message = info.message;
  if (code === "subscription_sharing_usage_limit_exceeded") {
    message =
      "ChatGPT plan usage limit reached. Open ChatGPT Settings → Usage (https://chatgpt.com/settings/usage) to review the limit, or switch to an OpenAI API key.";
  } else if (code === "subscription_sharing_usage_unavailable") {
    message = "ChatGPT could not check plan usage right now. Try again shortly.";
  } else if (code === "subscription_sharing_user_not_eligible") {
    message = "This ChatGPT account or workspace is not eligible for ChatGPT plan usage in UncensoredCode.";
  } else if (code === "subscription_sharing_unsupported_capability") {
    message = `ChatGPT plan usage does not support this request${info.param ? ` (${info.param})` : ""}.`;
  } else if (code === "subscription_sharing_route_not_supported") {
    message = "ChatGPT plan usage does not support this endpoint.";
  } else if (status === 401) {
    message = "ChatGPT rejected this session. Reconnect ChatGPT Plan in Providers.";
  } else if (status === 403) {
    message = `ChatGPT denied this request: ${info.message}`;
  } else if (status === 429) {
    message = `ChatGPT rate limited this request: ${info.message}`;
  } else if (status >= 500) {
    message = `ChatGPT had a server error (HTTP ${status}): ${info.message}`;
  } else if (status === 400 || status === 422) {
    message = `ChatGPT rejected the request: ${info.message}`;
  }
  return new ProviderError(message, code, {
    status,
    details: {
      ...(info.code ? { code: info.code } : {}),
      ...(info.param ? { param: info.param } : {}),
      ...(info.requestId ? { requestId: info.requestId } : {}),
      status,
    },
  });
}

function isChatGptErrorCode(code: string): boolean {
  return /^(subscription_sharing_|chatpass_v2_)/.test(code);
}

export function mapChatGptTools(tools: ChatTool[]): Record<string, unknown>[] {
  return tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    strict: false,
  }));
}

export function buildChatGptRequestBody(request: ChatRequest): Record<string, unknown> {
  const system: string[] = [];
  const input: Record<string, unknown>[] = [];
  for (const message of request.messages) {
    if (message.role === "system") {
      if (message.content?.trim()) system.push(message.content);
      continue;
    }
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.toolCallId ?? "", output: message.content ?? "" });
      continue;
    }
    if (message.role === "assistant") {
      if (message.content) input.push({ role: "assistant", content: message.content });
      for (const call of message.toolCalls ?? []) {
        input.push({ type: "function_call", call_id: call.id, name: call.name, arguments: call.arguments });
      }
      continue;
    }
    if (message.images && message.images.length > 0) {
      const content: Record<string, unknown>[] = [];
      if ((message.content ?? "").trim()) content.push({ type: "input_text", text: message.content });
      for (const image of message.images) content.push({ type: "input_image", image_url: messageImageDataUrl(image) });
      input.push({ role: "user", content });
      continue;
    }
    input.push({ role: "user", content: message.content ?? "" });
  }
  if (request.tools.length > 0) {
    input.unshift({ type: "additional_tools", role: "developer", tools: mapChatGptTools(request.tools) });
  }
  const body: Record<string, unknown> = {
    model: request.model,
    input,
    store: false,
    stream: true,
  };
  if (system.length > 0) body.instructions = system.join("\n\n");
  if (request.reasoningEffort && request.reasoningEffort !== "off") {
    body.reasoning = { effort: request.reasoningEffort };
  }
  return body;
}

function mapChatGptModel(raw: Record<string, unknown>, config: ProviderConfig): ModelInfo | undefined {
  const visibility = str(raw.visibility);
  if (visibility && visibility !== "list") return undefined;
  if (raw.supported_in_api === false) return undefined;
  const id = str(raw.slug) ?? str(raw.id) ?? str(raw.model);
  if (!id) return undefined;
  const inputs = Array.isArray(raw.input_modalities)
    ? raw.input_modalities.filter((item): item is string => typeof item === "string")
    : [];
  const levels = Array.isArray(raw.supported_reasoning_levels) ? raw.supported_reasoning_levels : [];
  const contextWindow =
    num(raw.context_window) ?? num(raw.context_length) ?? num(raw.max_context_length) ?? DEFAULT_CHATGPT_CONTEXT_WINDOW;
  return makeModelInfo(id, config, {
    name: str(raw.display_name) ?? str(raw.name) ?? id,
    contextWindow,
    capabilities: {
      tools: true,
      reasoning: levels.length > 0 || raw.supports_reasoning === true || raw.reasoning === true,
      vision: inputs.includes("image"),
      streaming: true,
    },
  });
}

function parseChatGptModels(payload: unknown, config: ProviderConfig): ModelInfo[] {
  const items: unknown[] = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.models)
      ? payload.models
      : isRecord(payload) && Array.isArray(payload.data)
        ? payload.data
        : [];
  const out: ModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!isRecord(item)) continue;
    const model = mapChatGptModel(item, config);
    if (!model || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

async function fetchModels(config: ProviderConfig, options: ProviderAdapterOptions): Promise<ModelInfo[]> {
  const url = endpoint(config, "/models");
  let rejectedToken: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken(options, attempt > 0, rejectedToken);
    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "User-Agent": userAgent(),
        },
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
      });
    } catch (err) {
      const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new ProviderError(
        timedOut
          ? `Timed out after ${MODELS_TIMEOUT_MS} ms while listing ChatGPT plan models`
          : `Could not reach ChatGPT to list plan models: ${describeFetchError(err)}`,
        timedOut ? "timeout" : "network_error",
        { cause: err },
      );
    }
    const text = await response.text().catch(() => "");
    if (response.status === 401 && attempt === 0 && options.getAccessToken) {
      rejectedToken = token;
      continue;
    }
    if (!response.ok) throw decodeChatGptHttpError(response.status, text);
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new ProviderError("ChatGPT returned invalid JSON while listing plan models.", "invalid_response");
    }
    return parseChatGptModels(payload, config);
  }
  throw new ProviderError("ChatGPT rejected this session. Reconnect ChatGPT Plan in Providers.", "unauthorized", { status: 401 });
}

function responseUsage(payload: Record<string, unknown>): Usage | undefined {
  const response = isRecord(payload.response) ? payload.response : undefined;
  return normalizeOpenAIUsage(response?.usage ?? payload.usage);
}

function errorFromEvent(payload: Record<string, unknown>): ProviderError {
  const response = isRecord(payload.response) ? payload.response : undefined;
  const raw = isRecord(response?.error) ? response.error : isRecord(payload.error) ? payload.error : undefined;
  const code = str(raw?.code) ?? str(raw?.type) ?? "chatgpt_stream_error";
  const message =
    str(raw?.message) ?? str(payload.message) ?? "ChatGPT plan request failed before it completed.";
  if (code === "subscription_sharing_usage_limit_exceeded") {
    return new ProviderError(
      "ChatGPT plan usage limit reached. Open ChatGPT Settings → Usage (https://chatgpt.com/settings/usage) to review the limit, or switch to an OpenAI API key.",
      code,
      { details: raw },
    );
  }
  return new ProviderError(message, code, { details: raw });
}

async function* parseChatGptStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
): AsyncGenerator<ProviderStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let nextToolIndex = 0;
  let responseId: string | undefined;
  let usage: Usage | undefined;
  let finishReason = "stop";
  let completed = false;
  let failed: ProviderError | undefined;
  const aborted = () => signal?.aborted === true;

  const readNext = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const read = reader.read();
      if (!idleTimeoutMs || idleTimeoutMs <= 0) return await read;
      return await Promise.race([
        read,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ProviderError(`Stream timed out after ${idleTimeoutMs} ms without data`, "timeout")), idleTimeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const pushEvent = (sse: SseEvent, out: ProviderStreamEvent[]) => {
    const data = sse.data.trim();
    if (!data || data === "[DONE]") {
      if (data === "[DONE]" && completed) return;
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    if (!isRecord(payload)) return;
    const type = str(payload.type) ?? sse.event;
    if (type === "response.created" || type === "response.in_progress") {
      const response = isRecord(payload.response) ? payload.response : undefined;
      const id = str(response?.id);
      if (id) responseId = id;
      return;
    }
    if (type === "response.output_text.delta") {
      const delta = typeof payload.delta === "string" ? payload.delta : "";
      if (delta) out.push({ type: "text_delta", delta });
      return;
    }
    if (
      type === "response.reasoning_summary_text.delta" ||
      type === "response.reasoning_text.delta" ||
      type === "response.reasoning.delta" ||
      type === "response.reasoning_summary.delta"
    ) {
      const delta = typeof payload.delta === "string" ? payload.delta : typeof payload.text === "string" ? payload.text : "";
      if (delta) out.push({ type: "reasoning_delta", delta });
      return;
    }
    if (type === "response.output_item.done") {
      const item = isRecord(payload.item) ? payload.item : undefined;
      if (item && (item.type === "function_call" || item.type === "custom_tool_call")) {
        const id = str(item.call_id) ?? str(item.id) ?? `call_${nextToolIndex}`;
        const name = str(item.name) ?? "";
        const args = typeof item.arguments === "string" ? item.arguments : typeof item.input === "string" ? item.input : "{}";
        const index = nextToolIndex++;
        out.push({ type: "tool_call_delta", index, id, name, argumentsDelta: args });
      }
      return;
    }
    if (type === "response.completed" || type === "response.incomplete") {
      const response = isRecord(payload.response) ? payload.response : undefined;
      const id = str(response?.id);
      if (id) responseId = id;
      usage = responseUsage(payload) ?? usage;
      completed = true;
      if (type === "response.incomplete") finishReason = "incomplete";
      return;
    }
    if (type === "response.failed") {
      failed = errorFromEvent(payload);
      return;
    }
    if (type === "error") {
      failed = errorFromEvent(payload);
    }
  };

  try {
    while (!completed && !failed) {
      if (aborted()) throw new ProviderError("Request aborted", "aborted");
      const result = await readNext();
      if (result.done) {
        const tail = decoder.decode();
        const events = tail ? parser.feed(tail) : [];
        events.push(...parser.flush());
        for (const sse of events) {
          const out: ProviderStreamEvent[] = [];
          pushEvent(sse, out);
          for (const event of out) yield event;
          if (failed) break;
        }
        break;
      }
      const text = decoder.decode(result.value, { stream: true });
      if (!text) continue;
      for (const sse of parser.feed(text)) {
        const out: ProviderStreamEvent[] = [];
        pushEvent(sse, out);
        for (const event of out) yield event;
        if (failed) break;
      }
    }
  } catch (err) {
    if (aborted()) throw new ProviderError("Request aborted", "aborted");
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(`ChatGPT stream failed: ${errorMessage(err)}`, "stream_error", { cause: err });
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
  if (failed) throw failed;
  if (!completed) throw new ProviderError("ChatGPT stream ended before response.completed.", "incomplete_stream");
  if (usage) yield { type: "usage", usage };
  const done: ProviderStreamEvent = {
    type: "done",
    finishReason,
    providerMeta: {
      provider: "openai-chatgpt",
      finishReason,
      ...(responseId ? { generationId: responseId } : {}),
    },
  };
  if (usage) done.usage = usage;
  yield done;
}

export async function* streamChatGpt(
  config: ProviderConfig,
  request: ChatRequest,
  options: ProviderAdapterOptions = {},
  signal?: AbortSignal,
): AsyncGenerator<ProviderStreamEvent> {
  const url = endpoint(config, "/responses");
  const rawBody = new TextEncoder().encode(JSON.stringify(buildChatGptRequestBody(request)));
  const compress = rawBody.byteLength > 512 * 1024;
  const body = compress ? zstdCompressSync(rawBody) : rawBody;
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  let response: Response | undefined;
  let rejectedToken: string | undefined;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await accessToken(options, attempt > 0, rejectedToken);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, connectTimeoutMs);
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            "User-Agent": userAgent(),
            ...(compress ? { "Content-Encoding": "zstd" } : {}),
          },
          body,
          signal: controller.signal,
        });
      } catch (err) {
        if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
        if (timedOut) {
          throw new ProviderError(`Connection to ChatGPT timed out after ${connectTimeoutMs} ms`, "timeout", { cause: err });
        }
        throw new ProviderError(`Could not connect to ChatGPT: ${describeFetchError(err)}`, "network_error", { cause: err });
      } finally {
        clearTimeout(timer);
      }
      if (response.ok) break;
      const text = await response.text().catch(() => "");
      if (response.status === 401 && attempt === 0 && options.getAccessToken) {
        rejectedToken = token;
        continue;
      }
      const decoded = decodeChatGptHttpError(response.status, text);
      if (isChatGptErrorCode(decoded.code)) throw decoded;
      throw decoded;
    }
    if (!response) throw new ProviderError("No response received from ChatGPT.", "invalid_response");
    if (!response.body) throw new ProviderError("ChatGPT returned an empty response stream.", "invalid_response");
    yield* parseChatGptStream(response.body, signal, options.idleTimeoutMs);
  } catch (err) {
    if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(`ChatGPT request failed: ${errorMessage(err)}`, "stream_error", { cause: err });
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export function createChatGptAdapter(config: ProviderConfig, options: ProviderAdapterOptions = {}): ProviderAdapter {
  return {
    config,
    async listModels(): Promise<ModelListResult> {
      try {
        const models = await fetchModels(config, options);
        if (models.length > 0) return { models, source: "api" };
        if (config.models.length > 0) {
          return {
            models: config.models.slice(0, MAX_MODEL_FALLBACKS).map((id) => makeModelInfo(id, config)),
            source: "preset",
          };
        }
        return { models: [], source: "api" };
      } catch (err) {
        if (config.models.length > 0) {
          return {
            models: config.models.slice(0, MAX_MODEL_FALLBACKS).map((id) => makeModelInfo(id, config)),
            source: "preset",
            warning: `Could not refresh ChatGPT plan models (${errorMessage(err)}). Showing the saved model list.`,
          };
        }
        throw err instanceof ProviderError
          ? err
          : new ProviderError(`Could not list ChatGPT plan models: ${errorMessage(err)}`, "list_models_failed", { cause: err });
      }
    },
    async test(): Promise<ProviderTestResult> {
      const started = performance.now();
      try {
        const models = await fetchModels(config, options);
        const latencyMs = Math.max(0, Math.round(performance.now() - started));
        const message =
          models.length > 0
            ? `Connected to ChatGPT plan in ${latencyMs} ms. ${models.length} model${models.length === 1 ? "" : "s"} available.`
            : `Connected to ChatGPT plan in ${latencyMs} ms, but the account reported no models.`;
        return { ok: true, message, latencyMs, models };
      } catch (err) {
        const latencyMs = Math.max(0, Math.round(performance.now() - started));
        return {
          ok: false,
          message: `ChatGPT plan connection test failed after ${latencyMs} ms: ${errorMessage(err)}`,
          latencyMs,
        };
      }
    },
    stream(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ProviderStreamEvent> {
      return streamChatGpt(config, request, options, signal);
    },
  };
}
