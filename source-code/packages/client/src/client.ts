import {
  DEFAULT_DAEMON_PORT,
  DEFAULT_THINKING_LEVEL,
  isThinkingLevel,
  type ApprovalDecision,
  type ChatGptAuthFlowResponse,
  type ChatGptAuthStartResponse,
  type ClientOptions,
  type CompactResponse,
  type ConfigResponse,
  type CreateSessionInput,
  type CreateSkillInput,
  type EditMessageResponse,
  type EnqueueMessageInput,
  type EnqueueMessageResponse,
  type HealthResponse,
  type ModelListResult,
  type Plan,
  type ProviderKind,
  type ProviderPreset,
  type ProviderSummary,
  type ProviderTestResult,
  type ProvidersResponse,
  type RetractMessageResponse,
  type SendMessageInput,
  type SendMessageResponse,
  type Session,
  type SessionChanges,
  type SessionsResponse,
  type SessionQueueItem,
  type SkillInfo,
  type SkillsResponse,
  type StartSubagentInput,
  type SubagentDetail,
  type SubagentResponse,
  type SubagentSummary,
  type SubagentsResponse,
  type ThinkingSupport,
  type UncensoredCodeConfig,
  type UncensoredCodeEvent,
  type UndoRedoResponse,
  type UpdateCheckResponse,
  type UpdateSessionInput,
  type UsageResponse,
  type UtConnectStartResult,
  type UtConnectStatusResult,
  type UtEntitlements,
  type UtHandoffResult,
  type UtSignInKeyResult,
} from "@uncensoredcode/protocol";
import { UncensoredCodeApiError, errorMessage, isAbortError } from "./errors.ts";
import { SseParser } from "./sse.ts";

export const DEFAULT_BASE_URL = `http://127.0.0.1:${DEFAULT_DAEMON_PORT}`;

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface StreamBackoff {
  initialMs?: number;
  maxMs?: number;
  factor?: number;
  jitter?: number;
}

export type StreamState = "connecting" | "open" | "reconnecting" | "closed";

export interface StreamStateInfo {
  reconnected?: boolean;
  attempt?: number;
  delayMs?: number;
  error?: string;
}

export type StreamStateListener = (state: StreamState, info: StreamStateInfo) => void;

export interface EventStreamOptions {
  backoff?: StreamBackoff;
  onState?: StreamStateListener;
}

export interface SubscribeOptions {
  signal?: AbortSignal;
  backoff?: StreamBackoff;
  onEvent: (event: UncensoredCodeEvent) => void;
  onState?: StreamStateListener;
  onReconnected?: () => void;
  onError?: (error: string) => void;
}

export interface UncensoredCodeClientOptions extends Omit<ClientOptions, "fetch"> {
  fetch?: FetchLike;
  streamBackoff?: StreamBackoff;
}

export interface UpdateConfigInput {
  defaultProviderId?: string;
  defaultModelId?: string;
  theme?: "light" | "dark";
  completionSound?: boolean;
  permissions?: Partial<{
    read: "allow" | "ask" | "deny";
    glob: "allow" | "ask" | "deny";
    grep: "allow" | "ask" | "deny";
    write: "allow" | "ask" | "deny";
    edit: "allow" | "ask" | "deny";
    bash: "allow" | "ask" | "deny";
  }>;
  compaction?: Partial<{
    enabled: boolean;
    threshold: number;
    reservedOutputTokens: number;
  }>;
  swarmConcurrency?: number;
}

export type UpdateConfigResult = ConfigResponse | UncensoredCodeConfig;

function withSessionDefaults(session: Session): Session {
  if (!session) return session;
  return {
    ...session,
    subagents: Array.isArray(session.subagents) ? session.subagents : [],
    queue: Array.isArray(session.queue) ? session.queue : [],
    access: session.access === "full" ? "full" : "ask",
    thinkingLevel: isThinkingLevel(session.thinkingLevel) ? session.thinkingLevel : DEFAULT_THINKING_LEVEL,
    approvedTools: Array.isArray(session.approvedTools) ? session.approvedTools : [],
    outsideDirectories: Array.isArray(session.outsideDirectories) ? session.outsideDirectories : [],
    contextTokens: typeof session.contextTokens === "number" ? session.contextTokens : 0,
  };
}

export interface CreateProviderInput {
  id?: string;
  name?: string;
  kind?: ProviderKind;
  preset?: ProviderPreset;
  baseUrl?: string;
  apiKey?: string;
  models?: string[];
  defaultModel?: string;
}

export interface UpdateProviderInput {
  name?: string;
  baseUrl?: string;
  apiKey?: string;
  removeApiKey?: boolean;
  models?: string[];
  defaultModel?: string;
}

export interface CompactInput {
  instructions?: string;
}

export interface SwarmInput {
  goal: string;
  concurrency?: number;
}

export interface HealthOptions {
  auth?: boolean;
  signal?: AbortSignal;
}

export function normalizeBaseUrl(input?: string): string {
  let raw = (input ?? "").trim();
  if (!raw) return DEFAULT_BASE_URL;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `http://${raw}`;
  raw = raw.replace(/\/+$/, "");
  return raw || DEFAULT_BASE_URL;
}

export function baseUrlPort(baseUrl: string): number {
  try {
    const url = new URL(normalizeBaseUrl(baseUrl));
    if (url.port) return Number(url.port);
    return url.protocol === "https:" ? 443 : url.protocol === "http:" ? 80 : DEFAULT_DAEMON_PORT;
  } catch {
    return DEFAULT_DAEMON_PORT;
  }
}

export function isLocalBaseUrl(baseUrl: string): boolean {
  try {
    const host = new URL(normalizeBaseUrl(baseUrl)).hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]" || host === "0.0.0.0";
  } catch {
    return false;
  }
}

export function isConfigResponse(value: unknown): value is ConfigResponse {
  return Boolean(value) && typeof value === "object" && "config" in (value as Record<string, unknown>);
}

export function unwrapConfig(result: UpdateConfigResult): UncensoredCodeConfig {
  return isConfigResponse(result) ? result.config : result;
}

function isAbortLike(error: unknown): boolean {
  if (isAbortError(error)) return true;
  if (error && typeof error === "object") {
    const name = (error as { name?: string }).name;
    if (name === "AbortError") return true;
  }
  return false;
}

function computeDelay(attempt: number, backoff: StreamBackoff | undefined): number {
  const initial = Math.max(0, backoff?.initialMs ?? 250);
  const max = Math.max(initial, backoff?.maxMs ?? 5000);
  const factor = backoff?.factor ?? 2;
  const jitter = Math.max(0, Math.min(1, backoff?.jitter ?? 0.2));
  const base = Math.min(max, initial * Math.pow(factor, Math.max(0, attempt)));
  if (jitter === 0) return Math.round(base);
  const spread = base * jitter;
  return Math.round(Math.max(0, base - spread + Math.random() * spread * 2));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function parseSseEvent(data: string): UncensoredCodeEvent | undefined {
  const trimmed = data.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const type = (parsed as { type?: unknown }).type;
  if (typeof type !== "string" || type.length === 0) return undefined;
  return parsed as UncensoredCodeEvent;
}

function decodeApiError(
  response: Response,
  text: string,
): { message: string; code?: string; details?: unknown } {
  const fallback = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
  if (!text.trim()) return { message: fallback };
  try {
    const body = JSON.parse(text) as {
      error?: { message?: unknown; code?: unknown; details?: unknown };
      message?: unknown;
      code?: unknown;
    };
    if (body && typeof body === "object") {
      if (body.error && typeof body.error === "object") {
        const message = typeof body.error.message === "string" && body.error.message ? body.error.message : fallback;
        const code = typeof body.error.code === "string" ? body.error.code : undefined;
        return { message, code, details: body.error.details };
      }
      if (typeof body.message === "string" && body.message) {
        return { message: body.message, code: typeof body.code === "string" ? body.code : undefined };
      }
    }
  } catch {
    return { message: text.trim().slice(0, 500) };
  }
  return { message: text.trim().slice(0, 500) };
}

async function readErrorMessage(response: Response): Promise<{ message: string; code?: string; details?: unknown }> {
  let text = "";
  try {
    text = await response.text();
  } catch {
    text = "";
  }
  return decodeApiError(response, text);
}

async function* runEventStream(
  open: (signal?: AbortSignal) => Promise<Response>,
  options: { signal?: AbortSignal; backoff?: StreamBackoff; onState?: StreamStateListener } = {},
): AsyncGenerator<UncensoredCodeEvent, void, void> {
  const { signal, backoff, onState } = options;
  let everConnected = false;
  let attempt = 0;
  try {
    while (!signal?.aborted) {
      const state: StreamState = everConnected || attempt > 0 ? "reconnecting" : "connecting";
      onState?.(state, { attempt });
      let response: Response | undefined;
      let failure: string | undefined;
      try {
        response = await open(signal);
      } catch (error) {
        if (signal?.aborted) break;
        failure = errorMessage(error);
      }
      if (response && !response.ok) {
        const info = await readErrorMessage(response);
        failure = info.message;
        response = undefined;
      }
      if (!response) {
        if (signal?.aborted) break;
        const delayMs = computeDelay(attempt, backoff);
        attempt += 1;
        onState?.("reconnecting", { attempt, delayMs, error: failure ?? "Unable to reach the UncensoredCode daemon" });
        await sleep(delayMs, signal);
        continue;
      }
      const reconnected = everConnected;
      everConnected = true;
      attempt = 0;
      onState?.("open", { reconnected });
      const parser = new SseParser();
      let streamEnded = false;
      if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        try {
          while (!signal?.aborted) {
            const { value, done } = await reader.read();
            if (done) {
              streamEnded = true;
              break;
            }
            if (value && value.byteLength > 0) {
              const text = decoder.decode(value, { stream: true });
              for (const message of parser.feed(text)) {
                if (message.event !== "message") continue;
                const event = parseSseEvent(message.data);
                if (event) yield event;
              }
            }
          }
          if (streamEnded) {
            const tail = decoder.decode();
            if (tail) {
              for (const message of parser.feed(tail)) {
                if (message.event !== "message") continue;
                const event = parseSseEvent(message.data);
                if (event) yield event;
              }
            }
            parser.end();
          }
        } catch (error) {
          if (!signal?.aborted) {
            failure = isAbortLike(error) ? "Event stream interrupted" : errorMessage(error);
          }
        } finally {
          try {
            await reader.cancel();
          } catch {
            undefined;
          }
        }
      }
      if (signal?.aborted) break;
      const delayMs = computeDelay(0, backoff);
      attempt = 1;
      onState?.("reconnecting", { attempt, delayMs, error: failure ?? "Event stream closed" });
      await sleep(delayMs, signal);
    }
  } finally {
    onState?.("closed", {});
  }
}

export class UncensoredCodeClient {
  readonly baseUrl: string;
  readonly token: string;
  private readonly fetchImpl: FetchLike;
  private readonly streamBackoff?: StreamBackoff;

  constructor(options: UncensoredCodeClientOptions = {}) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.token = options.token ?? "";
    const injected = options.fetch;
    this.fetchImpl = injected ?? ((input, init) => globalThis.fetch(input, init));
    this.streamBackoff = options.streamBackoff;
  }

  url(path: string): string {
    const suffix = path.startsWith("/") ? path : `/${path}`;
    return `${this.baseUrl}${suffix}`;
  }

  private authHeaders(extra: Record<string, string> = {}, withAuth = true): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    if (withAuth && this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  private async request<T>(
    method: string,
    path: string,
    options: { body?: unknown; withAuth?: boolean; signal?: AbortSignal; accept?: string } = {},
  ): Promise<T> {
    const withAuth = options.withAuth !== false;
    const headers = this.authHeaders({ Accept: options.accept ?? "application/json" }, withAuth);
    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    let response: Response;
    try {
      response = await this.fetchImpl(this.url(path), {
        method,
        headers,
        body,
        signal: options.signal,
      });
    } catch (error) {
      if (isAbortLike(error)) throw error;
      throw new UncensoredCodeApiError(
        `Could not reach the UncensoredCode daemon at ${this.baseUrl}: ${errorMessage(error)}`,
        0,
        "DAEMON_UNREACHABLE",
      );
    }
    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      if (isAbortLike(error)) throw error;
      text = "";
    }
    if (!response.ok) {
      const info = decodeApiError(response, text);
      throw new UncensoredCodeApiError(info.message, response.status, info.code, info.details);
    }
    if (response.status === 204 || !text.trim()) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new UncensoredCodeApiError(
        `Invalid JSON response from ${method} ${path}`,
        response.status,
        "INVALID_RESPONSE",
        text.slice(0, 200),
      );
    }
  }

  async health(options: HealthOptions = {}): Promise<HealthResponse> {
    return this.request<HealthResponse>("GET", options.auth ? "/v1/health" : "/health", {
      withAuth: options.auth === true,
      signal: options.signal,
    });
  }

  async checkForUpdate(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<UpdateCheckResponse> {
    const query = options.force ? "?force=1" : "";
    return this.request<UpdateCheckResponse>("GET", `/v1/update/check${query}`, { signal: options.signal });
  }

  async getConfig(): Promise<ConfigResponse> {
    return this.request<ConfigResponse>("GET", "/v1/config");
  }

  async updateConfig(input: UpdateConfigInput): Promise<UpdateConfigResult> {
    return this.request<UpdateConfigResult>("PATCH", "/v1/config", { body: input });
  }

  async listProviders(): Promise<ProvidersResponse> {
    return this.request<ProvidersResponse>("GET", "/v1/providers");
  }

  async createProvider(input: CreateProviderInput): Promise<ProviderSummary> {
    return this.request<ProviderSummary>("POST", "/v1/providers", { body: input });
  }

  async updateProvider(id: string, input: UpdateProviderInput): Promise<ProviderSummary> {
    return this.request<ProviderSummary>("PATCH", `/v1/providers/${encodeURIComponent(id)}`, { body: input });
  }

  async deleteProvider(id: string): Promise<void> {
    await this.request<unknown>("DELETE", `/v1/providers/${encodeURIComponent(id)}`);
  }

  async testProvider(id: string): Promise<ProviderTestResult> {
    return this.request<ProviderTestResult>("POST", `/v1/providers/${encodeURIComponent(id)}/test`, { body: {} });
  }

  async listProviderModels(id: string): Promise<ModelListResult> {
    return this.request<ModelListResult>("GET", `/v1/providers/${encodeURIComponent(id)}/models`);
  }

  async getUsage(providerId?: string): Promise<UsageResponse> {
    const query = providerId ? `?providerId=${encodeURIComponent(providerId)}` : "";
    return this.request<UsageResponse>("GET", `/v1/usage${query}`);
  }

  async startChatGptAuth(input: { providerId?: string } = {}): Promise<ChatGptAuthStartResponse> {
    return this.request<ChatGptAuthStartResponse>("POST", "/v1/auth/chatgpt", { body: input });
  }

  async getChatGptAuth(flowId: string): Promise<ChatGptAuthFlowResponse> {
    return this.request<ChatGptAuthFlowResponse>("GET", `/v1/auth/chatgpt/${encodeURIComponent(flowId)}`);
  }

  async completeChatGptAuth(flowId: string, input: { redirectUrl?: string; code?: string }): Promise<ChatGptAuthFlowResponse> {
    return this.request<ChatGptAuthFlowResponse>("POST", `/v1/auth/chatgpt/${encodeURIComponent(flowId)}/complete`, { body: input });
  }

  async cancelChatGptAuth(flowId: string): Promise<ChatGptAuthFlowResponse> {
    return this.request<ChatGptAuthFlowResponse>("POST", `/v1/auth/chatgpt/${encodeURIComponent(flowId)}/cancel`, { body: {} });
  }

  async startUtConnect(input: { mode?: "pkce" | "device"; clientLabel?: string; baseUrl?: string } = {}): Promise<UtConnectStartResult> {
    return this.request<UtConnectStartResult>("POST", "/v1/ut/connect/start", { body: input });
  }

  async utConnectStatus(flowId: string): Promise<UtConnectStatusResult> {
    return this.request<UtConnectStatusResult>("GET", `/v1/ut/connect/status?id=${encodeURIComponent(flowId)}`);
  }

  async utEntitlements(providerId: string, refresh = false): Promise<UtEntitlements> {
    return this.request<UtEntitlements>(
      "GET",
      `/v1/ut/entitlements?providerId=${encodeURIComponent(providerId)}${refresh ? "&refresh=1" : ""}`,
    );
  }

  async utHandoff(
    providerId: string,
    target: "subscription" | "wallet" | "keys" | "dashboard",
    model?: string,
  ): Promise<UtHandoffResult> {
    return this.request<UtHandoffResult>("POST", "/v1/ut/handoff", { body: { providerId, target, model } });
  }

  async utSignInKey(providerId: string, reveal = false): Promise<UtSignInKeyResult> {
    return this.request<UtSignInKeyResult>(
      "GET",
      `/v1/ut/signin-key?providerId=${encodeURIComponent(providerId)}${reveal ? "&reveal=1" : ""}`,
    );
  }

  async listSkills(workspace?: string): Promise<SkillsResponse> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : "";
    return this.request<SkillsResponse>("GET", `/v1/skills${query}`);
  }

  async createSkill(input: CreateSkillInput): Promise<SkillInfo> {
    return this.request<SkillInfo>("POST", "/v1/skills", { body: input });
  }

  async listSessions(): Promise<SessionsResponse> {
    const response = await this.request<SessionsResponse>("GET", "/v1/sessions");
    return {
      ...response,
      sessions: (response.sessions ?? []).map((session) => ({
        ...session,
        subagents: Array.isArray(session.subagents) ? session.subagents : [],
        access: session.access === "full" ? "full" : "ask",
        approvedTools: Array.isArray(session.approvedTools) ? session.approvedTools : [],
        outsideDirectories: Array.isArray(session.outsideDirectories) ? session.outsideDirectories : [],
        contextTokens: typeof session.contextTokens === "number" ? session.contextTokens : 0,
      })),
    };
  }

  async createSession(input: CreateSessionInput = {}): Promise<Session> {
    return withSessionDefaults(await this.request<Session>("POST", "/v1/sessions", { body: input }));
  }

  async getSession(id: string): Promise<Session> {
    return withSessionDefaults(await this.request<Session>("GET", `/v1/sessions/${encodeURIComponent(id)}`));
  }

  async updateSession(id: string, input: UpdateSessionInput): Promise<Session> {
    return withSessionDefaults(await this.request<Session>("PATCH", `/v1/sessions/${encodeURIComponent(id)}`, { body: input }));
  }

  async deleteSession(id: string): Promise<void> {
    await this.request<unknown>("DELETE", `/v1/sessions/${encodeURIComponent(id)}`);
  }

  async getSessionChanges(id: string, scope: "session" | "run" = "session"): Promise<SessionChanges> {
    return this.request<SessionChanges>("GET", `/v1/sessions/${encodeURIComponent(id)}/changes?scope=${scope}`);
  }

  async getThinkingSupport(providerId: string, modelId?: string): Promise<{ support: ThinkingSupport; modelId: string }> {
    const query = modelId ? `?model=${encodeURIComponent(modelId)}` : "";
    return this.request<{ support: ThinkingSupport; modelId: string }>("GET", `/v1/providers/${encodeURIComponent(providerId)}/thinking${query}`);
  }

  async sendMessage(id: string, input: SendMessageInput): Promise<SendMessageResponse> {
    const body: SendMessageInput = typeof input === "string" ? { text: input } : input;
    return this.request<SendMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/messages`, { body });
  }

  async retractMessage(id: string, messageId: string): Promise<RetractMessageResponse> {
    const response = await this.request<RetractMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/retract`, { body: { messageId } });
    return { session: withSessionDefaults(response.session) };
  }

  async editMessage(id: string, messageId: string, text: string): Promise<EditMessageResponse> {
    const response = await this.request<EditMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/edit`, { body: { messageId, text } });
    return { ...response, session: withSessionDefaults(response.session) };
  }

  async compact(id: string, input: CompactInput = {}): Promise<CompactResponse> {
    const response = await this.request<CompactResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/compact`, { body: input });
    return { ...response, session: withSessionDefaults(response.session) };
  }

  async undo(id: string): Promise<UndoRedoResponse> {
    const response = await this.request<UndoRedoResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/undo`, { body: {} });
    return { ...response, session: withSessionDefaults(response.session) };
  }

  async redo(id: string): Promise<UndoRedoResponse> {
    const response = await this.request<UndoRedoResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/redo`, { body: {} });
    return { ...response, session: withSessionDefaults(response.session) };
  }

  async cancel(id: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/v1/sessions/${encodeURIComponent(id)}/cancel`, { body: {} });
  }

  async runSwarm(id: string, input: SwarmInput | string): Promise<SendMessageResponse> {
    const body: SwarmInput = typeof input === "string" ? { goal: input } : input;
    return this.request<SendMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/swarm`, { body });
  }

  async enqueueMessage(id: string, input: EnqueueMessageInput): Promise<EnqueueMessageResponse> {
    return this.request<EnqueueMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue`, { body: input });
  }

  async removeQueueItem(id: string, itemId: string): Promise<void> {
    await this.request<unknown>("DELETE", `/v1/sessions/${encodeURIComponent(id)}/queue/${encodeURIComponent(itemId)}`);
  }

  async clearQueue(id: string, scope: "finished" | "all" = "finished"): Promise<{ queue: SessionQueueItem[] }> {
    return this.request<{ queue: SessionQueueItem[] }>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue/clear`, { body: { scope } });
  }

  async retryQueueItem(id: string, itemId: string): Promise<EnqueueMessageResponse> {
    return this.request<EnqueueMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue/${encodeURIComponent(itemId)}/retry`, { body: {} });
  }

  async resumeQueue(id: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue/resume`, { body: {} });
  }

  async listSubagents(id: string): Promise<SubagentsResponse> {
    return this.request<SubagentsResponse>("GET", `/v1/sessions/${encodeURIComponent(id)}/agents`);
  }

  async getSubagent(id: string, agentId: string): Promise<SubagentDetail> {
    return this.request<SubagentDetail>("GET", `/v1/sessions/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}`);
  }

  async startSubagent(id: string, input: StartSubagentInput): Promise<SubagentResponse> {
    return this.request<SubagentResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/agents`, { body: input });
  }

  async cancelSubagent(id: string, agentId: string): Promise<{ subagent: SubagentSummary }> {
    return this.request<{ subagent: SubagentDetail }>("POST", `/v1/sessions/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}/cancel`, { body: {} });
  }

  async retrySubagent(id: string, agentId: string): Promise<SubagentResponse> {
    return this.request<SubagentResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}/retry`, { body: {} });
  }

  async resolveApproval(id: string, decision: ApprovalDecision | { decision: ApprovalDecision }): Promise<{ ok: true }> {
    const body = typeof decision === "string" ? { decision } : decision;
    return this.request<{ ok: true }>("POST", `/v1/approvals/${encodeURIComponent(id)}`, { body });
  }

  private openEventStream(signal?: AbortSignal): Promise<Response> {
    return this.fetchImpl(this.url("/v1/events"), {
      method: "GET",
      headers: this.authHeaders({ Accept: "text/event-stream", "Cache-Control": "no-cache" }),
      signal,
    });
  }

  async *events(signal?: AbortSignal, options: EventStreamOptions = {}): AsyncGenerator<UncensoredCodeEvent, void, void> {
    yield* runEventStream((streamSignal) => this.openEventStream(streamSignal), {
      signal,
      backoff: options.backoff ?? this.streamBackoff,
      onState: options.onState,
    });
  }

  subscribe(options: SubscribeOptions): () => void;
  subscribe(
    onEvent: (event: UncensoredCodeEvent) => void,
    onState?: StreamStateListener,
    options?: Omit<SubscribeOptions, "onEvent" | "onState">,
  ): () => void;
  subscribe(
    first: SubscribeOptions | ((event: UncensoredCodeEvent) => void),
    second?: StreamStateListener,
    third?: Omit<SubscribeOptions, "onEvent" | "onState">,
  ): () => void {
    const options: SubscribeOptions =
      typeof first === "function" ? { onEvent: first, onState: second, ...third } : first;
    const controller = new AbortController();
    const external = options.signal;
    let stopped = false;
    const onExternalAbort = () => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener("abort", onExternalAbort, { once: true });
    }
    const handleState: StreamStateListener = (state, info) => {
      if (stopped) return;
      try {
        options.onState?.(state, info);
        if (state === "open" && info.reconnected) options.onReconnected?.();
        if (state === "reconnecting" && info.error) options.onError?.(info.error);
      } catch {
        undefined;
      }
    };
    void (async () => {
      try {
        for await (const event of this.events(controller.signal, { backoff: options.backoff, onState: handleState })) {
          if (stopped) break;
          try {
            options.onEvent(event);
          } catch {
            undefined;
          }
        }
      } catch {
        undefined;
      }
    })();
    return () => {
      if (stopped) return;
      stopped = true;
      external?.removeEventListener("abort", onExternalAbort);
      controller.abort();
    };
  }
}
