import { z } from "zod";

export const UNCENSOREDCODE_VERSION = "1.0.8";
export const DEFAULT_DAEMON_PORT = 4096;
export const DEFAULT_UNCENSOREDTOKENS_BASE_URL = "https://uncensoredtokens.com/api/v1";
export const UNCENSOREDTOKENS_CATALOG_URL = "https://uncensoredtokens.com/api/v1/catalog/models";

export const PROVIDER_KINDS = ["uncensoredtokens", "openai-compatible", "openai-chatgpt", "anthropic", "mock"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];
export const PROVIDER_PRESET_IDS = [
  "uncensoredtokens",
  "chatgpt",
  "openai",
  "anthropic",
  "google",
  "xai",
  "mistral",
  "groq",
  "deepseek",
  "together",
  "fireworks",
  "perplexity",
  "cohere",
  "cerebras",
  "sambanova",
  "deepinfra",
  "nebius",
  "hyperbolic",
  "novita",
  "siliconflow",
  "chutes",
  "moonshot",
  "zai",
  "minimax",
  "alibaba",
  "baseten",
  "openrouter",
  "requesty",
  "huggingface",
  "azure",
  "ollama",
  "lmstudio",
  "llamacpp",
  "vllm",
  "jan",
  "localai",
  "koboldcpp",
  "textgen",
  "custom",
] as const;
export type ProviderPreset = (typeof PROVIDER_PRESET_IDS)[number] | "mock";

export type Mode = "build" | "plan" | "swarm";
export type RunKind = "agent" | "swarm" | "subagent";
export type PermissionLevel = "allow" | "ask" | "deny";
export type SessionStatus = "idle" | "running" | "waiting" | "error";
export type MessageRole = "user" | "assistant" | "tool";
export type MessageInterruption = "cancelled" | "error";
export type TaskStatus = "pending" | "in_progress" | "done" | "blocked" | "cancelled";
export type ApprovalDecision = "allow_once" | "allow_session" | "deny";
export type ApprovalKind = "tool" | "outside_workspace";
export type SessionAccess = "ask" | "full";
export const SESSION_ACCESS_LEVELS = ["ask", "full"] as const;
export const PERMISSION_TOOL_NAMES = ["read", "glob", "grep", "web_search", "web_fetch", "write", "edit", "bash"] as const;
export type PermissionToolName = (typeof PERMISSION_TOOL_NAMES)[number];
export const THINKING_LEVELS = ["off", "low", "medium", "high"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export type ThinkingSupport = "supported" | "unsupported" | "unknown";
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "high";
export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

export const MODEL_BRAND_IDS = [
  "deepseek",
  "openai",
  "anthropic",
  "google",
  "xai",
  "mistral",
  "meta",
  "qwen",
  "moonshot",
  "zhipu",
  "cohere",
  "perplexity",
  "microsoft",
  "amazon",
  "nvidia",
] as const;
export type ModelBrandId = (typeof MODEL_BRAND_IDS)[number];

export interface ModelBrandInfo {
  id: ModelBrandId;
  /** Brand name shown as a tag beside the model. */
  label: string;
  /** Accent color used in the terminal and for tag borders. */
  color: string;
  /** Two-letter tag for tight spaces like the terminal header. */
  short: string;
}

export const MODEL_BRANDS: Record<ModelBrandId, ModelBrandInfo> = {
  deepseek: { id: "deepseek", label: "DeepSeek", color: "#6b8afd", short: "DS" },
  openai: { id: "openai", label: "OpenAI", color: "#e6e8ef", short: "OA" },
  anthropic: { id: "anthropic", label: "Claude", color: "#e08b6d", short: "CL" },
  google: { id: "google", label: "Gemini", color: "#8ab4f8", short: "GM" },
  xai: { id: "xai", label: "xAI", color: "#e6e8ef", short: "XA" },
  mistral: { id: "mistral", label: "Mistral", color: "#ff8a3d", short: "MI" },
  meta: { id: "meta", label: "Llama", color: "#5b9bff", short: "LL" },
  qwen: { id: "qwen", label: "Qwen", color: "#a78bfa", short: "QW" },
  moonshot: { id: "moonshot", label: "Kimi", color: "#c4b5fd", short: "KM" },
  zhipu: { id: "zhipu", label: "GLM", color: "#60a5fa", short: "GL" },
  cohere: { id: "cohere", label: "Cohere", color: "#5eead4", short: "CO" },
  perplexity: { id: "perplexity", label: "Perplexity", color: "#38d3e8", short: "PX" },
  microsoft: { id: "microsoft", label: "Microsoft", color: "#8ab4f8", short: "MS" },
  amazon: { id: "amazon", label: "Nova", color: "#fbbf6b", short: "NV" },
  nvidia: { id: "nvidia", label: "NVIDIA", color: "#8fd14f", short: "NV" },
};

/**
 * Identify the AI brand behind a model id so the UI can tag it with the real
 * brand logo. Handles gateway-style ids like "deepseek/deepseek-r1" as well as
 * plain ids like "deepseek-v3" or "claude-sonnet-4".
 */
export function resolveModelBrand(modelId: string | undefined | null, providerPreset?: string | null): ModelBrandInfo | undefined {
  const raw = (modelId ?? "").trim().toLowerCase();
  if (raw) {
    const tail = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
    const has = (...needles: string[]) => needles.some((needle) => raw.includes(needle));
    if (has("deepseek")) return MODEL_BRANDS.deepseek;
    if (has("claude", "anthropic")) return MODEL_BRANDS.anthropic;
    if (has("gemini", "gemma", "google/", "palm-", "palm2")) return MODEL_BRANDS.google;
    if (has("grok", "x-ai/", "xai/", "xai-")) return MODEL_BRANDS.xai;
    if (has("mistral", "mixtral", "codestral", "devstral", "magistral", "pixtral", "ministral")) return MODEL_BRANDS.mistral;
    if (has("nvidia/", "nemotron")) return MODEL_BRANDS.nvidia;
    if (has("llama", "meta-llama", "meta/")) return MODEL_BRANDS.meta;
    if (has("qwen", "qwq", "alibaba/")) return MODEL_BRANDS.qwen;
    if (has("kimi", "moonshot")) return MODEL_BRANDS.moonshot;
    if (has("glm", "chatglm", "zhipu", "z-ai/")) return MODEL_BRANDS.zhipu;
    if (has("cohere", "command-r", "command-a") || tail.startsWith("command")) return MODEL_BRANDS.cohere;
    if (has("perplexity", "sonar")) return MODEL_BRANDS.perplexity;
    if (has("microsoft/", "phi-", "phi4", "phi3") || /^phi\d/.test(tail)) return MODEL_BRANDS.microsoft;
    if (tail.startsWith("gpt") || has("openai/", "chatgpt") || /^o[134](\b|[-.])/.test(tail)) return MODEL_BRANDS.openai;
    if (has("amazon/", "nova-", "nova-pro", "nova-lite", "nova-micro", "nova-premier") || tail.startsWith("nova")) return MODEL_BRANDS.amazon;
  }
  const preset = (providerPreset ?? "").trim().toLowerCase();
  if (preset && preset in MODEL_BRANDS) return MODEL_BRANDS[preset as ModelBrandId];
  return undefined;
}

export function isSubagentActive(agent: Pick<SubagentSummary, "status">): boolean {
  return agent.status === "running" || agent.status === "queued" || agent.status === "waiting";
}

export function groupSubagentsByMessage(
  subagents: SubagentSummary[],
  messages: Array<Pick<Message, "id" | "role" | "createdAt" | "toolCalls">>,
): Map<string, SubagentSummary[]> {
  const groups = new Map<string, SubagentSummary[]>();
  if (subagents.length === 0 || messages.length === 0) return groups;
  const callOwner = new Map<string, string>();
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (call.name === "subagent") callOwner.set(call.id, message.id);
    }
  }
  const timelineMessages = messages.filter((message) => message.role === "user" || message.role === "assistant");
  for (const agent of subagents) {
    let ownerId = agent.toolCallId ? callOwner.get(agent.toolCallId) : undefined;
    if (!ownerId) {
      const stamp = Date.parse(agent.createdAt);
      let bestId: string | undefined;
      let bestStamp = Number.NEGATIVE_INFINITY;
      if (Number.isFinite(stamp)) {
        for (const message of timelineMessages) {
          const messageStamp = Date.parse(message.createdAt);
          if (Number.isFinite(messageStamp) && messageStamp <= stamp && messageStamp > bestStamp) {
            bestStamp = messageStamp;
            bestId = message.id;
          }
        }
      }
      ownerId = bestId ?? timelineMessages[0]?.id;
    }
    if (!ownerId) continue;
    const list = groups.get(ownerId);
    if (list) list.push(agent);
    else groups.set(ownerId, [agent]);
  }
  return groups;
}

export type ToolName =
  | "read"
  | "write"
  | "edit"
  | "glob"
  | "grep"
  | "bash"
  | "bash_job"
  | "web_search"
  | "web_fetch"
  | "subagent"
  | "submit_plan"
  | "update_task";

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  preset: ProviderPreset;
  baseUrl: string;
  apiKey?: string;
  accountLabel?: string;
  models: string[];
  defaultModel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderSummary {
  id: string;
  name: string;
  kind: ProviderKind;
  preset: ProviderPreset;
  baseUrl: string;
  hasApiKey: boolean;
  accountLabel?: string;
  models: string[];
  defaultModel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelCapabilities {
  tools: boolean;
  reasoning: boolean;
  vision: boolean;
  streaming: boolean;
}

export interface ModelPrivacy {
  tee: boolean;
  zdr: boolean;
  moderated: boolean;
}

export interface ModelInfo {
  id: string;
  name: string;
  providerId?: string;
  providerLabel?: string;
  contextWindow: number;
  maxOutputTokens?: number;
  inputPrice?: number;
  outputPrice?: number;
  capabilities: ModelCapabilities;
  privacy?: ModelPrivacy;
  isFree?: boolean;
  privacyTier?: "tee" | "zdr" | "free";
  locked?: boolean;
  lockReason?: "subscription_required" | "quota_exhausted";
  description?: string;
  tags?: string[];
}

export interface UtFreeQuota {
  dailyTokenLimit: number;
  tokensUsedToday: number;
  tokensRemainingToday: number;
  dailyRequestLimit: number;
  requestsUsedToday: number;
  resetsAt: string;
}

export interface UtPlanSummary {
  code: string;
  name: string;
  tagline: string;
  price: number;
  coveredUsd: number;
  allowanceTokens: number;
  features: string[];
}

export interface UtEntitlements {
  accountId: string;
  username: string;
  authMethod: string;
  tier: string;
  walletBalanceUsd: number;
  walletAvailableUsd: number;
  hasPaidAccess: boolean;
  freeTierEnabled: boolean;
  subscription?: {
    id: string;
    planCode: string;
    planName: string;
    price: number;
    allowanceTokens: number;
    usedTokens: number;
    remainingTokens: number;
    remainingPercent: number;
    periodEnd: string;
    active: boolean;
  } | null;
  freeQuota: UtFreeQuota;
  plans: UtPlanSummary[];
  links: {
    subscribeUrl: string;
    walletUrl: string;
    keysUrl: string;
  };
}

export interface UtConnectStartResult {
  flowId: string;
  mode: "pkce" | "device";
  authorizeUrl: string;
  userCode?: string;
  expiresAt: string;
  intervalSec?: number;
}

export interface UtConnectStatusResult {
  flowId: string;
  status: "pending" | "completed" | "failed" | "expired";
  providerId?: string;
  accountId?: string;
  username?: string;
  hasSignInKey?: boolean;
  error?: string;
}

export interface UtSignInKeyResult {
  providerId: string;
  hasKey: boolean;
  masked?: string;
  key?: string;
  authMethod?: string;
  username?: string;
}

export interface UtHandoffResult {
  url: string;
  expiresAt: string;
}

export interface ModelListResult {
  models: ModelInfo[];
  source: "api" | "catalog" | "preset" | "mock";
  warning?: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
}

export interface PlanUsageCounters {
  requests: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export interface PlanUsageWindow extends PlanUsageCounters {
  key: "last5Hours" | "today" | "last7Days" | "last30Days" | "allTime";
  since?: string;
}

export interface PlanUsageModel extends PlanUsageCounters {
  model: string;
}

export interface PlanUsageSummary {
  providerId: string;
  providerName: string;
  accountLabel?: string;
  generatedAt: string;
  lastRequestAt?: string;
  windows: PlanUsageWindow[];
  models: PlanUsageModel[];
}

export interface UsageResponse {
  providers: PlanUsageSummary[];
}

export type ChatGptAuthStatus = "pending" | "completed" | "failed";

export interface ChatGptAuthStartResponse {
  flowId: string;
  url: string;
  instructions: string;
  expiresAt: string;
}

export interface ChatGptAuthFlowResponse {
  flowId: string;
  status: ChatGptAuthStatus;
  error?: string;
  provider?: ProviderSummary;
  expiresAt: string;
}

export interface ProviderMeta {
  provider?: string;
  privacyTier?: string;
  generationId?: string;
  billedCostUsd?: number;
  balanceUsd?: number;
  finishReason?: string;
  route?: string;
  raw?: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface RunStats {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  tokensPerSecond: number;
}

export const MESSAGE_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type MessageImageMimeType = (typeof MESSAGE_IMAGE_MIME_TYPES)[number];
export const MAX_MESSAGE_IMAGES = 4;
export const MAX_MESSAGE_IMAGE_BYTES = 5 * 1024 * 1024;

export interface MessageImage {
  id: string;
  name: string;
  mimeType: MessageImageMimeType;
  data: string;
  size?: number;
  width?: number;
  height?: number;
}

export function messageImageDataUrl(image: MessageImage): string {
  return `data:${image.mimeType};base64,${image.data}`;
}

export function hasMessageContent(text: string, images?: readonly unknown[] | null): boolean {
  return (typeof text === "string" && text.trim().length > 0) || Boolean(images && images.length > 0);
}

export function base64DecodedLength(data: string): number {
  const clean = data.replace(/\s+/g, "");
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return -1;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return (clean.length / 4) * 3 - padding;
}

export function normalizeMessageImage(raw: unknown): MessageImage | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== "string" || !value.id.trim()) return undefined;
  if (typeof value.name !== "string" || !value.name.trim()) return undefined;
  if (typeof value.mimeType !== "string" || !(MESSAGE_IMAGE_MIME_TYPES as readonly string[]).includes(value.mimeType)) return undefined;
  if (typeof value.data !== "string") return undefined;
  const size = base64DecodedLength(value.data);
  if (size <= 0 || size > MAX_MESSAGE_IMAGE_BYTES) return undefined;
  const image: MessageImage = {
    id: value.id.trim(),
    name: value.name.trim().slice(0, 200),
    mimeType: value.mimeType as MessageImageMimeType,
    data: value.data.replace(/\s+/g, ""),
    size,
  };
  if (typeof value.width === "number" && Number.isFinite(value.width) && value.width > 0) image.width = Math.round(value.width);
  if (typeof value.height === "number" && Number.isFinite(value.height) && value.height > 0) image.height = Math.round(value.height);
  return image;
}

export function normalizeMessageImages(raw: unknown): MessageImage[] {
  if (!Array.isArray(raw)) return [];
  const images: MessageImage[] = [];
  for (const item of raw) {
    const image = normalizeMessageImage(item);
    if (!image) continue;
    images.push(image);
    if (images.length >= MAX_MESSAGE_IMAGES) break;
  }
  return images;
}

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  images?: MessageImage[];
  reasoning?: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  interrupted?: MessageInterruption;
  model?: string;
  usage?: Usage;
  runStats?: RunStats;
  providerMeta?: ProviderMeta;
  createdAt: string;
}

export interface PlanTask {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  owner?: string;
  files?: string[];
  acceptance?: string[];
  dependsOn?: string[];
  notes?: string;
}

export interface Plan {
  id: string;
  goal: string;
  summary: string;
  tasks: PlanTask[];
  risks: string[];
  createdAt: string;
  updatedAt: string;
}

export function isPlanComplete(plan: Plan | null | undefined): boolean {
  return Boolean(plan && Array.isArray(plan.tasks) && plan.tasks.length > 0 && plan.tasks.every((task) => task?.status === "done"));
}

export function isCompletionRun(kind: RunKind | undefined, status: "completed" | "cancelled" | "error"): boolean {
  return status === "completed" && (kind ?? "agent") !== "subagent";
}

export interface CompactionSummary {
  goal: string;
  constraints: string[];
  decisions: string[];
  files: string[];
  changes: string[];
  tests: string[];
  openTasks: string[];
  keyFacts: string[];
}

export interface CompactionRecord {
  id: string;
  reason: "auto" | "manual";
  summary: CompactionSummary;
  beforeTokens: number;
  afterTokens: number;
  removedMessageCount: number;
  createdAt: string;
}

export interface Checkpoint {
  id: string;
  runId?: string;
  label: string;
  beforeSha: string;
  afterSha?: string;
  messageIndex: number;
  createdAt: string;
}

export type SessionChangeStatus = "added" | "modified" | "deleted";

export interface SessionChangeFile {
  path: string;
  status: SessionChangeStatus;
  additions: number;
  deletions: number;
  /** Unified diff for this file (empty for binary files). */
  patch: string;
  binary?: boolean;
}

export interface SessionChanges {
  scope: "session" | "run";
  baseSha?: string;
  headSha?: string;
  files: SessionChangeFile[];
  /** True when there were more files than the response cap. */
  truncated: boolean;
  createdAt: string;
}

export type SwarmStatus =
  | "planning"
  | "running"
  | "integrating"
  | "done"
  | "partial"
  | "failed"
  | "cancelled";

export type SwarmWorkerStatus =
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "conflict"
  | "cancelled"
  | "blocked";

export interface SwarmWorker {
  id: string;
  taskId: string;
  title: string;
  role: string;
  description: string;
  status: SwarmWorkerStatus;
  files: string[];
  dependsOn: string[];
  acceptance: string[];
  branch?: string;
  worktree?: string;
  summary?: string;
  error?: string;
  usage?: Usage;
  startedAt?: string;
  finishedAt?: string;
}

export interface SwarmState {
  id: string;
  goal: string;
  status: SwarmStatus;
  concurrency: number;
  workers: SwarmWorker[];
  summary?: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

export type SubagentAccess = "research" | "workspace" | "verify";
export type SubagentStatus = "queued" | "running" | "waiting" | "done" | "failed" | "cancelled";

export interface SubagentSummary {
  id: string;
  title: string;
  task: string;
  access: SubagentAccess;
  status: SubagentStatus;
  toolCallId?: string;
  activity?: string;
  summary?: string;
  error?: string;
  usage?: Usage;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface SubagentMessage {
  id: string;
  role: "assistant" | "tool";
  content: string;
  reasoning?: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  interrupted?: MessageInterruption;
  createdAt: string;
}

export interface SubagentDetail extends SubagentSummary {
  messages: SubagentMessage[];
}

export interface StartSubagentInput {
  title?: string;
  task: string;
  access?: SubagentAccess;
}

export interface SubagentResponse {
  subagent: SubagentSummary;
  runId?: string;
}

export interface SubagentsResponse {
  subagents: SubagentSummary[];
}

export type QueueMode = "build" | "plan" | "swarm";
export type QueueItemStatus = "queued" | "sending" | "sent" | "failed" | "cancelled";

export interface SessionQueueItem {
  id: string;
  text: string;
  images?: MessageImage[];
  mode: QueueMode;
  autoApprove: boolean;
  status: QueueItemStatus;
  error?: string;
  runId?: string;
  createdAt: string;
  startedAt?: string;
  sentAt?: string;
  finishedAt?: string;
}

export interface EnqueueMessageInput {
  text: string;
  images?: MessageImage[];
  mode?: QueueMode;
  autoApprove?: boolean;
}

export interface EnqueueMessageResponse {
  item: SessionQueueItem;
}

export interface ClearQueueInput {
  scope?: "finished" | "all";
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  runId?: string;
  toolCallId: string;
  toolName: string;
  arguments: string;
  summary: string;
  createdAt: string;
  /** "outside_workspace" asks to allow touching a path outside the session folder. Defaults to "tool". */
  kind?: ApprovalKind;
  /** Resolved absolute paths outside the workspace (for kind "outside_workspace"). */
  outsidePaths?: string[];
  /** Folder outside the workspace that would be granted for the session if allowed. */
  outsideDirectory?: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  workspace: string;
  mode: Mode;
  status: SessionStatus;
  providerId: string;
  modelId: string;
  /** Deliberate reasoning depth for this session; ignored for models without reasoning support. */
  thinkingLevel: ThinkingLevel;
  createdAt: string;
  updatedAt: string;
  plan?: Plan;
  usage: Usage;
  /** Tokens occupying the model's context window right now (prompt + latest response). Not cumulative usage. */
  contextTokens: number;
  swarm?: SwarmState;
  subagents: SubagentSummary[];
  access: SessionAccess;
  approvedTools: PermissionToolName[];
  /** Folders outside the workspace granted full file-tool access for this session. */
  outsideDirectories: string[];
  lastError?: string;
  messageCount: number;
}

export interface Session extends SessionSummary {
  messages: Message[];
  planHistory?: Plan[];
  compactions: CompactionRecord[];
  checkpoints: Checkpoint[];
  pinnedFacts: string[];
  enabledSkills: string[];
  undoneCount: number;
  queue: SessionQueueItem[];
}

export type SkillScope = "user" | "project";

export interface SkillInfo {
  id: string;
  name: string;
  description: string;
  scope: SkillScope;
  path: string;
}

export interface SkillsResponse {
  skills: SkillInfo[];
  userDir: string;
  projectDir?: string;
}

export interface CreateSkillInput {
  name?: string;
  description?: string;
  instructions?: string;
  content?: string;
  scope?: SkillScope;
  workspace?: string;
}

export interface UncensoredCodeEventBase {
  id: string;
  seq: number;
  ts: string;
  sessionId?: string;
  runId?: string;
}

export interface UncensoredCodeEventMap {
  "session.created": { session: SessionSummary };
  "session.updated": { session: SessionSummary };
  "session.rewound": { session: Session };
  "session.deleted": { sessionId: string };
  "run.started": { mode: Mode; kind?: RunKind; title?: string };
  "run.completed": { status: "completed" | "cancelled" | "error"; kind?: RunKind; error?: string; stats?: RunStats; messageId?: string; queueContinues?: boolean };
  "message.started": { messageId: string; role: "assistant" };
  "message.delta": { messageId: string; delta: string };
  "reasoning.delta": { messageId: string; delta: string };
  "message.completed": { message: Message };
  "tool.started": { toolCallId: string; name: string; arguments: string; summary?: string };
  "tool.delta": { toolCallId: string; name: string; delta: string };
  "tool.completed": { toolCallId: string; name: string; result: string; isError: boolean; interrupted?: MessageInterruption };
  "approval.requested": { approval: ApprovalRequest };
  "approval.resolved": { approvalId: string; decision: ApprovalDecision };
  "plan.updated": { plan: Plan };
  "plan.cleared": { planId: string; plan: Plan };
  "compaction.started": { reason: "auto" | "manual"; beforeTokens: number };
  "compaction.completed": { compaction: CompactionRecord };
  "usage.updated": { usage: Usage };
  "plan.usage.updated": { providerId: string; summary: PlanUsageSummary };
  "swarm.updated": { swarm: SwarmState };
  "subagent.updated": { subagent: SubagentSummary };
  "queue.updated": { queue: SessionQueueItem[] };
  "notice": { level: "info" | "success" | "warning" | "error"; message: string };
  "error": { message: string; code?: string };
}

export type UncensoredCodeEventType = keyof UncensoredCodeEventMap;

export type UncensoredCodeEvent = {
  [K in UncensoredCodeEventType]: UncensoredCodeEventBase & { type: K } & UncensoredCodeEventMap[K];
}[UncensoredCodeEventType];

export type UncensoredCodeEventInput = {
  [K in UncensoredCodeEventType]: { type: K; sessionId?: string; runId?: string } & UncensoredCodeEventMap[K];
}[UncensoredCodeEventType];

export interface UpdateAsset {
  name: string;
  url: string;
  size: number;
}

export interface UpdateCheckResponse {
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  releaseUrl?: string;
  notes?: string;
  publishedAt?: string;
  available: boolean;
  checkedAt: string;
  error?: string;
  assets: UpdateAsset[];
}

export interface HealthResponse {
  ok: true;
  name: "uncensoredcode";
  version: string;
  uptimeMs: number;
  home: string;
}

export interface ApiError {
  error: {
    message: string;
    code?: string;
    details?: unknown;
  };
}

export type ProviderCategory = "recommended" | "cloud" | "local" | "demo";

export interface ProviderPresetInfo {
  id: ProviderPreset;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  requiresApiKey: boolean;
  keyHint?: string;
  description: string;
  allowBlankKey: boolean;
  category: ProviderCategory;
  keyUrl?: string;
  keyPrefixes?: string[];
  defaultModels?: string[];
}

export const PROVIDER_PRESETS: ProviderPresetInfo[] = [
  {
    id: "uncensoredtokens",
    label: "UncensoredTokens",
    kind: "uncensoredtokens",
    baseUrl: DEFAULT_UNCENSOREDTOKENS_BASE_URL,
    requiresApiKey: true,
    keyHint: "ut_live_...",
    description: "250+ models from UncensoredTokens.com with live pricing. Plans from $12/month.",
    allowBlankKey: false,
    category: "recommended",
    keyUrl: "https://uncensoredtokens.com",
    keyPrefixes: ["ut_live_"],
  },
  {
    id: "chatgpt",
    label: "ChatGPT Plan",
    kind: "openai-chatgpt",
    baseUrl: "https://api.openai.com/v1",
    requiresApiKey: false,
    description: "Use your ChatGPT Plus or Pro plan with Sign in with ChatGPT. Usage counts against your plan.",
    allowBlankKey: true,
    category: "cloud",
  },
  {
    id: "openai",
    label: "OpenAI",
    kind: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    keyHint: "sk-...",
    description: "Official GPT and reasoning models.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://platform.openai.com/api-keys",
    keyPrefixes: ["sk-proj-", "sk-svcacct-", "sk-"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    kind: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    requiresApiKey: true,
    keyHint: "sk-ant-...",
    description: "Claude models through the native Messages API.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyPrefixes: ["sk-ant-"],
  },
  {
    id: "google",
    label: "Google Gemini",
    kind: "openai-compatible",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    requiresApiKey: true,
    keyHint: "AIza...",
    description: "Gemini models through Google's OpenAI-compatible API.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://aistudio.google.com/app/apikey",
    keyPrefixes: ["AIza"],
  },
  {
    id: "xai",
    label: "xAI",
    kind: "openai-compatible",
    baseUrl: "https://api.x.ai/v1",
    requiresApiKey: true,
    keyHint: "xai-...",
    description: "Grok models from xAI.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://console.x.ai",
    keyPrefixes: ["xai-"],
  },
  {
    id: "mistral",
    label: "Mistral",
    kind: "openai-compatible",
    baseUrl: "https://api.mistral.ai/v1",
    requiresApiKey: true,
    description: "Mistral and Codestral models.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://console.mistral.ai/api-keys",
  },
  {
    id: "groq",
    label: "Groq",
    kind: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    requiresApiKey: true,
    keyHint: "gsk_...",
    description: "Fast inference on open-weight models.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://console.groq.com/keys",
    keyPrefixes: ["gsk_"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    requiresApiKey: true,
    keyHint: "sk-...",
    description: "DeepSeek chat and reasoning models.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyPrefixes: ["sk-"],
  },
  {
    id: "together",
    label: "Together AI",
    kind: "openai-compatible",
    baseUrl: "https://api.together.xyz/v1",
    requiresApiKey: true,
    description: "Open-source models on Together's cloud.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://api.together.ai/settings/api-keys",
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    kind: "openai-compatible",
    baseUrl: "https://api.fireworks.ai/inference/v1",
    requiresApiKey: true,
    keyHint: "fw_...",
    description: "Fast open-model inference and fine-tunes.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://fireworks.ai/account/api-keys",
    keyPrefixes: ["fw_"],
  },
  {
    id: "perplexity",
    label: "Perplexity",
    kind: "openai-compatible",
    baseUrl: "https://api.perplexity.ai",
    requiresApiKey: true,
    keyHint: "pplx-...",
    description: "Online Sonar models with live web search.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://www.perplexity.ai/settings/api",
    keyPrefixes: ["pplx-"],
    defaultModels: ["sonar", "sonar-pro"],
  },
  {
    id: "cohere",
    label: "Cohere",
    kind: "openai-compatible",
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    requiresApiKey: true,
    description: "Command models through Cohere's compatibility API.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://dashboard.cohere.com/api-keys",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    kind: "openai-compatible",
    baseUrl: "https://api.cerebras.ai/v1",
    requiresApiKey: true,
    keyHint: "csk-...",
    description: "Ultra-fast open-model inference.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://cloud.cerebras.ai",
    keyPrefixes: ["csk-"],
  },
  {
    id: "sambanova",
    label: "SambaNova",
    kind: "openai-compatible",
    baseUrl: "https://api.sambanova.ai/v1",
    requiresApiKey: true,
    description: "Open models on SambaNova Cloud.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://cloud.sambanova.ai/apis",
  },
  {
    id: "deepinfra",
    label: "DeepInfra",
    kind: "openai-compatible",
    baseUrl: "https://api.deepinfra.com/v1/openai",
    requiresApiKey: true,
    description: "Open models and inference endpoints.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://deepinfra.com/dash/api_keys",
  },
  {
    id: "nebius",
    label: "Nebius AI Studio",
    kind: "openai-compatible",
    baseUrl: "https://api.studio.nebius.com/v1",
    requiresApiKey: true,
    description: "Open models on Nebius AI Studio.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://studio.nebius.com/settings/api-keys",
  },
  {
    id: "hyperbolic",
    label: "Hyperbolic",
    kind: "openai-compatible",
    baseUrl: "https://api.hyperbolic.xyz/v1",
    requiresApiKey: true,
    description: "Open models on Hyperbolic's cloud.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://app.hyperbolic.xyz/settings",
  },
  {
    id: "novita",
    label: "Novita AI",
    kind: "openai-compatible",
    baseUrl: "https://api.novita.ai/v3/openai",
    requiresApiKey: true,
    description: "Open models and GPU inference.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://novita.ai/settings/key-management",
  },
  {
    id: "siliconflow",
    label: "SiliconFlow",
    kind: "openai-compatible",
    baseUrl: "https://api.siliconflow.com/v1",
    requiresApiKey: true,
    keyHint: "sk-...",
    description: "Open models on SiliconFlow Cloud.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://cloud.siliconflow.com/account/ak",
    keyPrefixes: ["sk-"],
  },
  {
    id: "chutes",
    label: "Chutes",
    kind: "openai-compatible",
    baseUrl: "https://llm.chutes.ai/v1",
    requiresApiKey: true,
    keyHint: "cpk_...",
    description: "Serverless open-model inference.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://chutes.ai/app/api-key",
    keyPrefixes: ["cpk_"],
  },
  {
    id: "moonshot",
    label: "Moonshot AI",
    kind: "openai-compatible",
    baseUrl: "https://api.moonshot.ai/v1",
    requiresApiKey: true,
    keyHint: "sk-...",
    description: "Kimi models with long context.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://platform.moonshot.ai/console/api-keys",
    keyPrefixes: ["sk-"],
  },
  {
    id: "zai",
    label: "Z.ai",
    kind: "openai-compatible",
    baseUrl: "https://api.z.ai/api/paas/v4",
    requiresApiKey: true,
    description: "GLM models from Z.ai.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://z.ai/manage-apikey/apikey-list",
  },
  {
    id: "minimax",
    label: "MiniMax",
    kind: "openai-compatible",
    baseUrl: "https://api.minimax.io/v1",
    requiresApiKey: true,
    description: "MiniMax text and reasoning models.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://platform.minimax.io/user-center/basic-information/interface-key",
  },
  {
    id: "alibaba",
    label: "Alibaba Qwen",
    kind: "openai-compatible",
    baseUrl: "https://dashscope-intl.aliyun.com/compatible-mode/v1",
    requiresApiKey: true,
    keyHint: "sk-...",
    description: "Qwen models through DashScope.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://bailian.console.alibabacloud.com",
    keyPrefixes: ["sk-"],
  },
  {
    id: "baseten",
    label: "Baseten",
    kind: "openai-compatible",
    baseUrl: "https://inference.baseten.co/v1",
    requiresApiKey: true,
    description: "Model APIs and dedicated deployments.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://app.baseten.co/settings/api_keys",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    kind: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
    keyHint: "sk-or-...",
    description: "Hundreds of models through one gateway.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://openrouter.ai/keys",
    keyPrefixes: ["sk-or-"],
  },
  {
    id: "requesty",
    label: "Requesty",
    kind: "openai-compatible",
    baseUrl: "https://router.requesty.ai/v1",
    requiresApiKey: true,
    description: "Multi-provider LLM router.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://app.requesty.ai/api-keys",
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    kind: "openai-compatible",
    baseUrl: "https://router.huggingface.co/v1",
    requiresApiKey: true,
    keyHint: "hf_...",
    description: "Inference Providers router.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://huggingface.co/settings/tokens",
    keyPrefixes: ["hf_"],
  },
  {
    id: "azure",
    label: "Azure OpenAI",
    kind: "openai-compatible",
    baseUrl: "https://YOUR-RESOURCE.openai.azure.com/openai/v1",
    requiresApiKey: true,
    description: "Azure OpenAI or Foundry. Replace YOUR-RESOURCE with your resource name.",
    allowBlankKey: false,
    category: "cloud",
    keyUrl: "https://portal.azure.com",
  },
  {
    id: "ollama",
    label: "Ollama",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    requiresApiKey: false,
    description: "Local Ollama server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:1234/v1",
    requiresApiKey: false,
    description: "Local LM Studio server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "llamacpp",
    label: "llama.cpp",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:8080/v1",
    requiresApiKey: false,
    description: "Local llama.cpp server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "vllm",
    label: "vLLM",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:8000/v1",
    requiresApiKey: false,
    description: "Local or remote vLLM server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "jan",
    label: "Jan",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:1337/v1",
    requiresApiKey: false,
    description: "Local Jan desktop server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "localai",
    label: "LocalAI",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:8080/v1",
    requiresApiKey: false,
    description: "Self-hosted LocalAI server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "koboldcpp",
    label: "KoboldCpp",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:5001/v1",
    requiresApiKey: false,
    description: "Local KoboldCpp server. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "textgen",
    label: "Text Generation WebUI",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:5000/v1",
    requiresApiKey: false,
    description: "Local text-generation-webui API. No API key needed.",
    allowBlankKey: true,
    category: "local",
  },
  {
    id: "custom",
    label: "Custom Endpoint",
    kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:8000/v1",
    requiresApiKey: false,
    description: "Any OpenAI-compatible URL. API key optional.",
    allowBlankKey: true,
    category: "local",
  },
];

export function getPreset(id: ProviderPreset): ProviderPresetInfo | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

export function detectProviderPresetForKey(key: string, presets: ProviderPresetInfo[] = PROVIDER_PRESETS): ProviderPresetInfo | undefined {
  const trimmed = key.trim();
  if (!trimmed) return undefined;
  const pool = presets.length > 0 ? presets : PROVIDER_PRESETS;
  const candidates: Array<{ preset: ProviderPresetInfo; prefix: string }> = [];
  for (const preset of pool) {
    for (const prefix of preset.keyPrefixes ?? []) {
      if (trimmed.startsWith(prefix)) candidates.push({ preset, prefix });
    }
  }
  if (candidates.length === 0) return undefined;
  const longest = Math.max(...candidates.map((item) => item.prefix.length));
  const top = candidates.filter((item) => item.prefix.length === longest);
  const presetIds = new Set(top.map((item) => item.preset.id));
  return presetIds.size === 1 ? top[0].preset : undefined;
}

export interface ProviderPermissions {
  read: PermissionLevel;
  glob: PermissionLevel;
  grep: PermissionLevel;
  web_search: PermissionLevel;
  web_fetch: PermissionLevel;
  write: PermissionLevel;
  edit: PermissionLevel;
  bash: PermissionLevel;
}

export interface CompactionConfig {
  enabled: boolean;
  threshold: number;
  reservedOutputTokens: number;
}

export const THEME_MODES = ["light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export interface UncensoredCodeConfig {
  version: 1;
  defaultProviderId?: string;
  defaultModelId?: string;
  theme?: ThemeMode;
  completionSound?: boolean;
  permissions: ProviderPermissions;
  compaction: CompactionConfig;
  swarmConcurrency: number;
}

export const DEFAULT_PERMISSIONS: ProviderPermissions = {
  read: "allow",
  glob: "allow",
  grep: "allow",
  web_search: "allow",
  web_fetch: "allow",
  write: "ask",
  edit: "ask",
  bash: "ask",
};

export const DEFAULT_CONFIG: UncensoredCodeConfig = {
  version: 1,
  theme: "light",
  completionSound: true,
  permissions: { ...DEFAULT_PERMISSIONS },
  compaction: {
    enabled: true,
    threshold: 0.78,
    reservedOutputTokens: 8192,
  },
  swarmConcurrency: 3,
};

export const providerKindSchema = z.enum(PROVIDER_KINDS);
export const providerPresetSchema = z.enum(PROVIDER_PRESET_IDS);

export const createProviderSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/).optional(),
  name: z.string().min(1).max(80).optional(),
  kind: providerKindSchema.optional(),
  preset: providerPresetSchema.optional(),
  baseUrl: z.string().min(1).max(500).optional(),
  apiKey: z.string().max(500).optional(),
  models: z.array(z.string().min(1)).optional(),
  defaultModel: z.string().min(1).optional(),
});

export const updateProviderSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  baseUrl: z.string().min(1).max(500).optional(),
  apiKey: z.string().max(500).optional(),
  removeApiKey: z.boolean().optional(),
  models: z.array(z.string().min(1)).optional(),
  defaultModel: z.string().min(1).optional(),
});

export const startChatGptAuthSchema = z.object({
  providerId: z.string().min(1).optional(),
});

export const completeChatGptAuthSchema = z.object({
  redirectUrl: z.string().min(1).max(4000).optional(),
  code: z.string().min(1).max(4000).optional(),
});

export const createSessionSchema = z.object({
  workspace: z.string().min(1).optional(),
  title: z.string().min(1).max(120).optional(),
  providerId: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
  mode: z.enum(["build", "plan"]).optional(),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
});

export const updateSessionSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  providerId: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
  mode: z.enum(["build", "plan"]).optional(),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
  pinnedFacts: z.array(z.string()).optional(),
  enabledSkills: z.array(z.string().min(1)).optional(),
  access: z.enum(SESSION_ACCESS_LEVELS).optional(),
  approvedTools: z.array(z.enum(PERMISSION_TOOL_NAMES)).max(PERMISSION_TOOL_NAMES.length).optional(),
  outsideDirectories: z.array(z.string().min(1).max(1000)).max(50).optional(),
});

export const createSkillSchema = z.object({
  name: z.string().max(80).optional(),
  description: z.string().max(500).optional(),
  instructions: z.string().max(500000).optional(),
  content: z.string().max(500000).optional(),
  scope: z.enum(["user", "project"]).optional(),
  workspace: z.string().optional(),
});

export const startSubagentSchema = z.object({
  title: z.string().max(120).optional(),
  task: z.string().min(1),
  access: z.enum(["research", "workspace", "verify"]).optional(),
});

export const messageImageSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  mimeType: z.enum(MESSAGE_IMAGE_MIME_TYPES),
  data: z.string().min(1).refine((value) => {
    const size = base64DecodedLength(value);
    return size > 0 && size <= MAX_MESSAGE_IMAGE_BYTES;
  }, { message: "Each image must be valid base64 and no larger than 5 MB." }),
  width: z.number().finite().positive().optional(),
  height: z.number().finite().positive().optional(),
});

export const messageImageListSchema = z.array(messageImageSchema).max(MAX_MESSAGE_IMAGES);

export const enqueueMessageSchema = z
  .object({
    text: z.string(),
    images: messageImageListSchema.optional(),
    mode: z.enum(["build", "plan", "swarm"]).optional(),
    autoApprove: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (!hasMessageContent(value.text, value.images)) {
      ctx.addIssue({ code: "custom", message: "Message text or at least one image is required.", path: ["text"] });
    }
    if (value.mode === "swarm" && value.images && value.images.length > 0) {
      ctx.addIssue({ code: "custom", message: "Swarm mode does not support images.", path: ["images"] });
    }
  });

export const clearQueueSchema = z.object({
  scope: z.enum(["finished", "all"]).optional(),
});

export const sendMessageSchema = z
  .object({
    text: z.string(),
    images: messageImageListSchema.optional(),
    mode: z.enum(["build", "plan"]).optional(),
    autoApprove: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (!hasMessageContent(value.text, value.images)) {
      ctx.addIssue({ code: "custom", message: "Message text or at least one image is required.", path: ["text"] });
    }
  });

export const retractMessageSchema = z.object({
  messageId: z.string().min(1),
});

export const editMessageSchema = z.object({
  messageId: z.string().min(1),
  text: z.string().min(1),
});

export const compactSchema = z.object({
  instructions: z.string().optional(),
});

export const swarmSchema = z.object({
  goal: z.string().min(1),
  concurrency: z.number().int().min(1).max(8).optional(),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(["allow_once", "allow_session", "deny"]),
});

export const updateConfigSchema = z.object({
  defaultProviderId: z.string().optional(),
  defaultModelId: z.string().optional(),
  theme: z.enum(THEME_MODES).optional(),
  completionSound: z.boolean().optional(),
  permissions: z
    .object({
      read: z.enum(["allow", "ask", "deny"]).optional(),
      glob: z.enum(["allow", "ask", "deny"]).optional(),
      grep: z.enum(["allow", "ask", "deny"]).optional(),
      web_search: z.enum(["allow", "ask", "deny"]).optional(),
      web_fetch: z.enum(["allow", "ask", "deny"]).optional(),
      write: z.enum(["allow", "ask", "deny"]).optional(),
      edit: z.enum(["allow", "ask", "deny"]).optional(),
      bash: z.enum(["allow", "ask", "deny"]).optional(),
    })
    .optional(),
  compaction: z
    .object({
      enabled: z.boolean().optional(),
      threshold: z.number().min(0.1).max(0.98).optional(),
      reservedOutputTokens: z.number().int().min(512).max(200000).optional(),
    })
    .optional(),
  swarmConcurrency: z.number().int().min(1).max(8).optional(),
});

export interface CreateSessionInput {
  workspace?: string;
  title?: string;
  providerId?: string;
  modelId?: string;
  mode?: "build" | "plan";
  thinkingLevel?: ThinkingLevel;
}

export interface UpdateSessionInput {
  title?: string;
  providerId?: string;
  modelId?: string;
  mode?: "build" | "plan";
  thinkingLevel?: ThinkingLevel;
  pinnedFacts?: string[];
  enabledSkills?: string[];
  access?: SessionAccess;
  approvedTools?: PermissionToolName[];
  outsideDirectories?: string[];
}

export interface SendMessageInput {
  text: string;
  images?: MessageImage[];
  mode?: "build" | "plan";
  autoApprove?: boolean;
}

export interface SendMessageResponse {
  sessionId: string;
  runId: string;
}

export interface EditMessageResponse {
  session: Session;
  runId: string;
}

export interface RetractMessageResponse {
  session: Session;
}

export interface CompactResponse {
  compaction: CompactionRecord;
  session: Session;
}

export interface UndoRedoResponse {
  session: Session;
  restored: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
  models?: ModelInfo[];
}

export interface DirectoryEntry {
  name: string;
  path: string;
}

export interface DirectoryListing {
  path: string;
  parent?: string;
  home: string;
  roots: string[];
  directories: DirectoryEntry[];
}

export interface ConfigResponse {
  config: UncensoredCodeConfig;
  home: string;
  version: string;
}

export interface SessionsResponse {
  sessions: SessionSummary[];
}

export interface ProvidersResponse {
  providers: ProviderSummary[];
  presets: ProviderPresetInfo[];
}

export interface ClientOptions {
  baseUrl?: string;
  token?: string;
  fetch?: typeof fetch;
}

export interface UncensoredCodeConnectionInfo {
  baseUrl: string;
  token: string;
  port: number;
  pid: number;
}

export * from "./commands";
export * from "./skill";
export * from "./insights";
export * from "./plans";
