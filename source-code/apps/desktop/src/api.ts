import { PROVIDER_PRESETS } from "@uncensoredcode/protocol";
import type {
  ChatGptAuthFlowResponse,
  ChatGptAuthStartResponse,
  CompactResponse,
  CompactionConfig,
  ConfigResponse,
  CreateSessionInput,
  CreateSkillInput,
  DirectoryListing,
  EditMessageResponse,
  EnqueueMessageInput,
  EnqueueMessageResponse,
  HealthResponse,
  ModelListResult,
  Plan,
  ProviderPermissions,
  ProviderPreset,
  ProviderPresetInfo,
  ProviderSummary,
  ProviderTestResult,
  ProvidersResponse,
  RetractMessageResponse,
  SendMessageInput,
  SendMessageResponse,
  Session,
  SessionChanges,
  SessionQueueItem,
  SessionsResponse,
  SkillInfo,
  ThemeMode,
  SkillsResponse,
  StartSubagentInput,
  SubagentDetail,
  SubagentResponse,
  SubagentSummary,
  SubagentsResponse,
  ThinkingSupport,
  UncensoredCodeConfig,
  UncensoredCodeConnectionInfo,
  UndoRedoResponse,
  UpdateCheckResponse,
  UpdateSessionInput,
  UsageResponse,
  UtConnectStartResult,
  UtConnectStatusResult,
  UtEntitlements,
  UtHandoffResult,
  UtSignInKeyResult,
} from "@uncensoredcode/protocol";

export type ConnectionMode = "tauri" | "browser";

export interface Connection {
  baseUrl: string;
  token: string;
  mode: ConnectionMode;
}

export interface CreateProviderInput {
  id?: string;
  name?: string;
  kind?: "uncensoredtokens" | "openai-compatible" | "anthropic" | "mock";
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

export interface ConfigPatch {
  defaultProviderId?: string;
  defaultModelId?: string;
  theme?: ThemeMode;
  completionSound?: boolean;
  permissions?: Partial<ProviderPermissions>;
  compaction?: Partial<CompactionConfig>;
  swarmConcurrency?: number;
}

export class UncensoredCodeApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, status = 0, code?: string, details?: unknown) {
    super(message);
    this.name = "UncensoredCodeApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_external", { url });
    return;
  }
  const opened = window.open(url, "_blank", "noopener,noreferrer");
  if (!opened) throw new Error("The browser blocked the sign-in window. Open the sign-in link from the dialog.");
}

export async function resolveConnection(): Promise<Connection> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const info = await invoke<UncensoredCodeConnectionInfo>("connection_info");
    if (!info || typeof info.baseUrl !== "string" || !info.baseUrl) {
      throw new UncensoredCodeApiError("The desktop shell could not read the UncensoredCode daemon connection file.");
    }
    return { baseUrl: info.baseUrl.replace(/\/+$/, ""), token: info.token ?? "", mode: "tauri" };
  }
  return { baseUrl: "", token: "", mode: "browser" };
}

export function errorMessage(error: unknown): string {
  if (error instanceof UncensoredCodeApiError) return error.message;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Something went wrong";
}

export class UncensoredCodeClient {
  readonly connection: Connection;
  private readonly base: string;

  constructor(connection: Connection) {
    this.connection = connection;
    this.base = connection.baseUrl.replace(/\/+$/, "");
  }

  private url(path: string): string {
    return `${this.base}${path}`;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { Accept: "application/json", ...extra };
    if (this.connection.token) headers.Authorization = `Bearer ${this.connection.token}`;
    return headers;
  }

  async request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.url(path), {
        method,
        headers: this.headers(body !== undefined ? { "Content-Type": "application/json" } : undefined),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new UncensoredCodeApiError("Can't reach the UncensoredCode daemon. Is it running?", 0, "network_error");
    }

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    let data: unknown;
    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        data = undefined;
      }
    }

    if (!response.ok) {
      const errorBody = isRecord(data) && isRecord(data.error) ? data.error : null;
      const message =
        typeof errorBody?.message === "string"
          ? errorBody.message
          : response.status === 401 || response.status === 403
            ? "The daemon rejected the request token. Check UNCENSOREDCODE_TOKEN or ~/.uncensoredcode/daemon.json."
            : response.status >= 500
              ? "The UncensoredCode daemon is unavailable. Make sure it is running."
              : `Request failed (${response.status})`;
      throw new UncensoredCodeApiError(
        message,
        response.status,
        typeof errorBody?.code === "string" ? errorBody.code : undefined,
        errorBody?.details,
      );
    }

    if (data === undefined) return undefined as T;
    return data as T;
  }

  health(signal?: AbortSignal): Promise<HealthResponse> {
    return this.request<HealthResponse>("GET", "/v1/health", undefined, signal);
  }

  checkForUpdate(force = false, signal?: AbortSignal): Promise<UpdateCheckResponse> {
    return this.request<UpdateCheckResponse>("GET", `/v1/update/check${force ? "?force=1" : ""}`, undefined, signal);
  }

  config(signal?: AbortSignal): Promise<ConfigResponse> {
    return this.request<ConfigResponse>("GET", "/v1/config", undefined, signal);
  }

  async updateConfig(patch: ConfigPatch): Promise<ConfigResponse | UncensoredCodeConfig> {
    return this.request<ConfigResponse | UncensoredCodeConfig>("PATCH", "/v1/config", patch);
  }

  providers(signal?: AbortSignal): Promise<ProvidersResponse> {
    return this.request<ProvidersResponse>("GET", "/v1/providers", undefined, signal);
  }

  createProvider(input: CreateProviderInput): Promise<ProviderSummary> {
    return this.request<ProviderSummary>("POST", "/v1/providers", input);
  }

  updateProvider(id: string, input: UpdateProviderInput): Promise<ProviderSummary> {
    return this.request<ProviderSummary>("PATCH", `/v1/providers/${encodeURIComponent(id)}`, input);
  }

  deleteProvider(id: string): Promise<void> {
    return this.request<void>("DELETE", `/v1/providers/${encodeURIComponent(id)}`);
  }

  testProvider(id: string): Promise<ProviderTestResult> {
    return this.request<ProviderTestResult>("POST", `/v1/providers/${encodeURIComponent(id)}/test`, {});
  }

  providerModels(id: string): Promise<ModelListResult> {
    return this.request<ModelListResult>("GET", `/v1/providers/${encodeURIComponent(id)}/models`);
  }

  usage(providerId?: string): Promise<UsageResponse> {
    const query = providerId ? `?providerId=${encodeURIComponent(providerId)}` : "";
    return this.request<UsageResponse>("GET", `/v1/usage${query}`);
  }

  startChatGptAuth(providerId?: string): Promise<ChatGptAuthStartResponse> {
    return this.request<ChatGptAuthStartResponse>("POST", "/v1/auth/chatgpt", providerId ? { providerId } : {});
  }

  chatGptAuth(flowId: string): Promise<ChatGptAuthFlowResponse> {
    return this.request<ChatGptAuthFlowResponse>("GET", `/v1/auth/chatgpt/${encodeURIComponent(flowId)}`);
  }

  completeChatGptAuth(flowId: string, input: { redirectUrl?: string; code?: string }): Promise<ChatGptAuthFlowResponse> {
    return this.request<ChatGptAuthFlowResponse>("POST", `/v1/auth/chatgpt/${encodeURIComponent(flowId)}/complete`, input);
  }

  cancelChatGptAuth(flowId: string): Promise<ChatGptAuthFlowResponse> {
    return this.request<ChatGptAuthFlowResponse>("POST", `/v1/auth/chatgpt/${encodeURIComponent(flowId)}/cancel`, {});
  }

  startUtConnect(input: { mode?: "pkce" | "device"; clientLabel?: string; baseUrl?: string } = {}): Promise<UtConnectStartResult> {
    return this.request<UtConnectStartResult>("POST", "/v1/ut/connect/start", input);
  }

  utConnectStatus(flowId: string): Promise<UtConnectStatusResult> {
    return this.request<UtConnectStatusResult>("GET", `/v1/ut/connect/status?id=${encodeURIComponent(flowId)}`);
  }

  utEntitlements(providerId: string, refresh = false): Promise<UtEntitlements> {
    return this.request<UtEntitlements>(
      "GET",
      `/v1/ut/entitlements?providerId=${encodeURIComponent(providerId)}${refresh ? "&refresh=1" : ""}`,
    );
  }

  utHandoff(
    providerId: string,
    target: "subscription" | "wallet" | "keys" | "dashboard",
    model?: string,
  ): Promise<UtHandoffResult> {
    return this.request<UtHandoffResult>("POST", "/v1/ut/handoff", { providerId, target, model });
  }

  utSignInKey(providerId: string, reveal = false): Promise<UtSignInKeyResult> {
    return this.request<UtSignInKeyResult>(
      "GET",
      `/v1/ut/signin-key?providerId=${encodeURIComponent(providerId)}${reveal ? "&reveal=1" : ""}`,
    );
  }

  listSkills(workspace?: string): Promise<SkillsResponse> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : "";
    return this.request<SkillsResponse>("GET", `/v1/skills${query}`);
  }

  createSkill(input: CreateSkillInput): Promise<SkillInfo> {
    return this.request<SkillInfo>("POST", "/v1/skills", input);
  }

  listDirectories(path?: string): Promise<DirectoryListing> {
    const query = path?.trim() ? `?path=${encodeURIComponent(path.trim())}` : "";
    return this.request<DirectoryListing>("GET", `/v1/fs/directories${query}`);
  }

  sessions(signal?: AbortSignal): Promise<SessionsResponse> {
    return this.request<SessionsResponse>("GET", "/v1/sessions", undefined, signal);
  }

  createSession(input: CreateSessionInput): Promise<Session> {
    return this.request<Session>("POST", "/v1/sessions", input);
  }

  session(id: string, signal?: AbortSignal): Promise<Session> {
    return this.request<Session>("GET", `/v1/sessions/${encodeURIComponent(id)}`, undefined, signal);
  }

  updateSession(id: string, input: UpdateSessionInput): Promise<Session> {
    return this.request<Session>("PATCH", `/v1/sessions/${encodeURIComponent(id)}`, input);
  }

  deleteSession(id: string): Promise<void> {
    return this.request<void>("DELETE", `/v1/sessions/${encodeURIComponent(id)}`);
  }

  getSessionChanges(id: string, scope: "session" | "run" = "session"): Promise<SessionChanges> {
    return this.request<SessionChanges>("GET", `/v1/sessions/${encodeURIComponent(id)}/changes?scope=${scope}`);
  }

  getThinkingSupport(providerId: string, modelId?: string): Promise<{ support: ThinkingSupport; modelId: string }> {
    const query = modelId ? `?model=${encodeURIComponent(modelId)}` : "";
    return this.request<{ support: ThinkingSupport; modelId: string }>("GET", `/v1/providers/${encodeURIComponent(providerId)}/thinking${query}`);
  }

  sendMessage(id: string, input: SendMessageInput): Promise<SendMessageResponse> {
    return this.request<SendMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/messages`, input);
  }

  retractMessage(id: string, messageId: string): Promise<RetractMessageResponse> {
    return this.request<RetractMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/retract`, { messageId });
  }

  editMessage(id: string, messageId: string, text: string): Promise<EditMessageResponse> {
    return this.request<EditMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/edit`, { messageId, text });
  }

  compact(id: string, instructions?: string): Promise<CompactResponse> {
    return this.request<CompactResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/compact`, instructions ? { instructions } : {});
  }

  undo(id: string): Promise<UndoRedoResponse> {
    return this.request<UndoRedoResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/undo`, {});
  }

  redo(id: string): Promise<UndoRedoResponse> {
    return this.request<UndoRedoResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/redo`, {});
  }

  cancel(id: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/v1/sessions/${encodeURIComponent(id)}/cancel`, {});
  }

  swarm(id: string, input: { goal: string; concurrency?: number }): Promise<SendMessageResponse> {
    return this.request<SendMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/swarm`, input);
  }

  enqueueMessage(id: string, input: EnqueueMessageInput): Promise<EnqueueMessageResponse> {
    return this.request<EnqueueMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue`, input);
  }

  removeQueueItem(id: string, itemId: string): Promise<void> {
    return this.request<void>("DELETE", `/v1/sessions/${encodeURIComponent(id)}/queue/${encodeURIComponent(itemId)}`);
  }

  clearQueue(id: string, scope: "finished" | "all" = "finished"): Promise<{ queue: SessionQueueItem[] }> {
    return this.request<{ queue: SessionQueueItem[] }>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue/clear`, { scope });
  }

  retryQueueItem(id: string, itemId: string): Promise<EnqueueMessageResponse> {
    return this.request<EnqueueMessageResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue/${encodeURIComponent(itemId)}/retry`, {});
  }

  resumeQueue(id: string): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/v1/sessions/${encodeURIComponent(id)}/queue/resume`, {});
  }

  listSubagents(id: string): Promise<SubagentsResponse> {
    return this.request<SubagentsResponse>("GET", `/v1/sessions/${encodeURIComponent(id)}/agents`);
  }

  getSubagent(id: string, agentId: string): Promise<SubagentDetail> {
    return this.request<SubagentDetail>("GET", `/v1/sessions/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}`);
  }

  startSubagent(id: string, input: StartSubagentInput): Promise<SubagentResponse> {
    return this.request<SubagentResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/agents`, input);
  }

  cancelSubagent(id: string, agentId: string): Promise<{ subagent: SubagentSummary }> {
    return this.request<{ subagent: SubagentSummary }>("POST", `/v1/sessions/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}/cancel`, {});
  }

  retrySubagent(id: string, agentId: string): Promise<SubagentResponse> {
    return this.request<SubagentResponse>("POST", `/v1/sessions/${encodeURIComponent(id)}/agents/${encodeURIComponent(agentId)}/retry`, {});
  }

  approvalDecision(id: string, decision: "allow_once" | "allow_session" | "deny"): Promise<{ ok: true }> {
    return this.request<{ ok: true }>("POST", `/v1/approvals/${encodeURIComponent(id)}`, { decision });
  }

  openEvents(signal: AbortSignal): Promise<Response> {
    return fetch(this.url("/v1/events"), {
      method: "GET",
      headers: this.headers({ Accept: "text/event-stream", "Cache-Control": "no-cache" }),
      signal,
      cache: "no-store",
    });
  }
}

export function fallbackModelList(provider: ProviderSummary, warning?: string): ModelListResult {
  const models = provider.models.map((id) => ({
    id,
    name: id,
    providerId: provider.id,
    providerLabel: provider.name,
    contextWindow: 128000,
    capabilities: { tools: true, reasoning: false, vision: false, streaming: true },
  }));
  return { models, source: provider.kind === "mock" ? "mock" : "preset", warning };
}

export function normalizeModelList(result: ModelListResult, provider: ProviderSummary): ModelListResult {
  const models = [...(result.models ?? [])];
  const seen = new Set(models.map((model) => model.id));
  for (const id of provider.models) {
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: id,
      providerId: provider.id,
      providerLabel: provider.name,
      contextWindow: 128000,
      capabilities: { tools: true, reasoning: false, vision: false, streaming: true },
    });
  }
  return { ...result, models };
}

export interface PresetDisplay {
  label: string;
  hint: string;
  tone: "cloud" | "local" | "demo";
}

export const PRESET_DISPLAY: Record<ProviderPreset, PresetDisplay> = Object.fromEntries(
  PROVIDER_PRESETS.map((preset) => {
    const tone: PresetDisplay["tone"] = preset.category === "demo" ? "demo" : preset.category === "local" ? "local" : "cloud";
    const hint =
      preset.id === "chatgpt"
        ? "ChatGPT plan sign-in"
        : preset.category === "recommended"
        ? "Recommended · live catalog"
        : preset.category === "demo"
          ? "Offline sandbox"
          : preset.category === "cloud"
            ? "Cloud · API key"
            : preset.id === "custom"
              ? "Any OpenAI-compatible URL"
              : "Local · no key needed";
    return [preset.id, { label: preset.label, hint, tone }];
  }),
) as Record<ProviderPreset, PresetDisplay>;

export function presetInfo(presets: ProviderPresetInfo[], id: ProviderPreset): ProviderPresetInfo | undefined {
  return presets.find((preset) => preset.id === id);
}
