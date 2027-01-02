import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_CONFIG,
  DEFAULT_THINKING_LEVEL,
  DEFAULT_UNCENSOREDTOKENS_BASE_URL,
  PERMISSION_TOOL_NAMES,
  UNCENSOREDCODE_VERSION,
  appendPlanHistory,
  MAX_MESSAGE_IMAGES,
  MAX_MESSAGE_IMAGE_BYTES,
  MESSAGE_IMAGE_MIME_TYPES,
  base64DecodedLength,
  clearQueueSchema,
  compactSchema,
  hasMessageContent,
  completeChatGptAuthSchema,
  createProviderSchema,
  createSessionSchema,
  createSkillSchema,
  editMessageSchema,
  enqueueMessageSchema,
  getPreset,
  isPlanComplete,
  retractMessageSchema,
  sendMessageSchema,
  startChatGptAuthSchema,
  startSubagentSchema,
  swarmSchema,
  updateConfigSchema,
  updateProviderSchema,
  updateSessionSchema,
  type ApprovalDecision,
  type ApprovalKind,
  type ApprovalRequest,
  type ChatGptAuthFlowResponse,
  type ChatGptAuthStartResponse,
  type Checkpoint,
  type ClearQueueInput,
  type CompactionRecord,
  type CompactionSummary,
  type ConfigResponse,
  type CreateSessionInput,
  type CreateSkillInput,
  type DirectoryListing,
  type EditMessageResponse,
  type EnqueueMessageInput,
  type EnqueueMessageResponse,
  type Message,
  type MessageImage,
  type MessageInterruption,
  type ModelInfo,
  type ModelListResult,
  type Mode,
  type PermissionToolName,
  type Plan,
  type PlanTask,
  type ProviderConfig,
  type ProviderKind,
  type ProviderMeta,
  type ProviderPermissions,
  type ProviderPreset,
  type ProviderSummary,
  type ProviderTestResult,
  type RetractMessageResponse,
  type RunKind,
  type RunStats,
  type SendMessageInput,
  type SendMessageResponse,
  type Session,
  type SessionChanges,
  type SessionQueueItem,
  type SessionStatus,
  type SessionSummary,
  type SkillInfo,
  type SkillsResponse,
  type StartSubagentInput,
  type SubagentAccess,
  type SubagentDetail,
  type SubagentMessage,
  type SubagentResponse,
  type SubagentSummary,
  type UncensoredCodeConfig,
  type UncensoredCodeEvent,
  type UncensoredCodeEventInput,
  type SwarmState,
  type SwarmWorker,
  type SwarmWorkerStatus,
  type TaskStatus,
  type ThinkingSupport,
  type ToolCall,
  type ToolName,
  type UndoRedoResponse,
  type UpdateSessionInput,
  type Usage,
  type UsageResponse,
  type UtConnectStartResult,
  type UtConnectStatusResult,
  type UtEntitlements,
  type UtHandoffResult,
  type UtSignInKeyResult,
} from "@uncensoredcode/protocol";
import {
  ProviderError,
  annotateModelsWithEntitlements,
  createProviderAdapter,
  createUtHandoffUrl,
  estimateCostUsd,
  fetchUtEntitlements,
  isRecord,
  type ChatMessage,
  type ChatRequest,
  type ChatTool,
  type ProviderAdapter,
  type ProviderAdapterOptions,
} from "@uncensoredcode/providers";
import {
  createPkcePair,
  exchangeUtCode,
  maskUtSignInKey,
  startUtDeviceCode,
  utApiBase,
  utSiteOrigin,
  validateAllowedUtApiBase,
} from "./ut-connect";
import { timingSafeEqual } from "node:crypto";
import {
  CHATGPT_PLAN_SCOPE,
  ChatGptAuthError,
  DEFAULT_CHATGPT_ENDPOINTS,
  buildChatGptAuthorizeUrl,
  createPkce,
  exchangeChatGptCode,
  parseChatGptRedirect,
  randomToken,
  refreshChatGptCredential,
  revokeChatGptCredential,
  verifyChatGptIdToken,
  type ChatGptCredential,
  type ChatGptEndpoints,
  type ChatGptFetch,
} from "./chatgpt";
import {
  GIT_IDENTITY_ARGS,
  checkpointRepoDir,
  commitWorktreeChanges,
  diffShadowCheckpoints,
  forceRemoveDir,
  prepareShadowSwarmRepo,
  restoreWorkspace,
  runGit,
  snapshotWorkspace,
} from "./checkpoints";
import {
  computeCompactionCut,
  estimateContextTokens,
  fallbackCompactionSummary,
  mergeCompactionSummaries,
  parseCompactionSummary,
} from "./compaction";
import {
  buildCompactionHandoff,
  buildCompactionSystemPrompt,
  buildCompactionUserPrompt,
  buildPinnedFactsMessage,
  buildSubagentSystemPrompt,
  buildSwarmPlannerSystemPrompt,
  buildSwarmPlannerUserPrompt,
  buildSwarmWorkerSystemPrompt,
  buildSwarmWorkerUserPrompt,
  buildSystemPrompt,
  type SwarmTaskSpec,
} from "./prompt";
import { PLAN_STEP_BUDGET, isPlanSmallTalk } from "./prompts/plan";
import { buildVerifierSystemPrompt } from "./prompts/verifier";
import { ShellSession } from "./shell";
import { BackgroundJobManager } from "./jobs";
import {
  FallbackSecretStore,
  PROVIDERS_FILE,
  SESSIONS_DB,
  SECRETS_FILE,
  SessionStore,
  loadConfig,
  parseProvidersFile,
  saveConfig,
  writeProvidersFile,
} from "./store";
import {
  buildSkillsPrompt,
  createSkillRecordFromContent,
  listSkillRecords,
  loadEnabledSkills,
  skillRoots,
  type SkillRecord,
} from "./skills";
import { buildSwarmSummary, normalizeSwarmTasks, parseSwarmPlan, topologicalOrder } from "./swarm";
import {
  CORE_TOOL_NAMES,
  PLAN_TOOL_NAMES,
  RESEARCH_TOOL_NAMES,
  SWARM_WORKER_TOOL_NAMES,
  VERIFY_TOOL_NAMES,
  executeCoreTool,
  inspectOutsideWorkspace,
  isWithinDirectory,
  summarizeToolCall,
  toolDefinitionsForMode,
  toolDefinitionsForNames,
  type ToolResult,
} from "./tools";
import {
  EngineError,
  type CompactInput,
  type CreateProviderInput,
  type EngineOptions,
  type RunSwarmInput,
  type SecretStore,
  type SessionRecord,
  type StepLimits,
  type SubagentRecord,
  type UndoneRecord,
  type UpdateConfigInput,
  type UpdateProviderInput,
} from "./types";
import { PlanUsageStore } from "./usage";
import {
  addUsageTotals,
  deepClone,
  errorCode,
  errorMessage,
  expandHome,
  newId,
  normalizeUsage,
  nowIso,
  parseInput,
  safeSegment,
  toStringArray,
  truncateText,
  zeroUsage,
} from "./util";

const FALLBACK_CONTEXT_WINDOW = 128000;
const MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_TITLE = "New session";
const CANCELLED_RUN_MESSAGE = "Run cancelled while waiting for approval.";
const CHATGPT_SECRET_PREFIX = "chatgpt-oauth:";
const CHATGPT_HOST_FILE = "chatgpt-host-id";
const CHATGPT_AUTH_TTL_MS = 10 * 60 * 1000;
const PLAN_USAGE_DB = "usage.db";

interface ChatGptAuthFlow {
  id: string;
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
  providerId?: string;
  clientId?: string;
  status: "pending" | "completed" | "failed";
  busy?: boolean;
  error?: string;
  provider?: ProviderSummary;
  server?: { stop(force?: boolean): void | Promise<void> };
}

interface ApprovalEntry {
  approval: ApprovalRequest;
  resolve: (decision: ApprovalDecision) => void;
  reject: (error: Error) => void;
}

interface SwarmIsolation {
  mode: "git" | "shadow";
  env?: Record<string, string>;
  repoDir?: string;
  baseSha?: string;
}

interface SubagentControl {
  abort: AbortController;
  cancelled: boolean;
  approvals: Set<string>;
  record?: SubagentRecord;
}

interface RunContext {
  runId: string;
  sessionId: string;
  kind: "agent" | "swarm" | "subagent";
  mode: Mode;
  autoApprove: boolean;
  abort: AbortController;
  cancelled: boolean;
  finished: boolean;
  approvedTools: Set<string>;
  pendingApprovals: Map<string, ApprovalEntry>;
  checkpoint?: Checkpoint;
  done: Promise<void>;
  resolveDone?: () => void;
  verificationDirty?: boolean;
  verificationPassed?: boolean;
  verificationFailures?: number;
  planDiscoveryRequired?: boolean;
  planDiscoverySatisfied?: boolean;
}

interface ToolRunResult {
  output: string;
  isError: boolean;
  submittedPlan?: boolean;
}

interface ToolOutputRelay {
  onOutput: (chunk: string) => void;
  flush: () => void;
}

interface AgentStartOptions {
  text: string;
  images?: MessageImage[];
  mode?: "build" | "plan";
  autoApprove: boolean;
}

function matchesImageSignature(bytes: Buffer, mimeType: MessageImage["mimeType"]): boolean {
  if (mimeType === "image/png") {
    return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/gif") {
    if (bytes.length < 6) return false;
    const header = bytes.toString("ascii", 0, 6);
    return header === "GIF87a" || header === "GIF89a";
  }
  if (mimeType === "image/webp") {
    return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function workspaceHasProjectFiles(workspace: string): boolean {
  try {
    return readdirSync(workspace, { withFileTypes: true }).some((entry) => ![".git", "node_modules", ".uncensoredcode", ".DS_Store"].includes(entry.name));
  } catch {
    return false;
  }
}

function normalizeHttpUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed === "mock://demo") return trimmed;
  return trimmed.replace(/\/+$/, "");
}

function dedupeStrings(values: string[] | undefined): string[] {
  if (!values) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function describeCheckpoint(label: string): string {
  return label || "run";
}

const MAX_VERIFICATION_FAILURES = 3;
/**
 * Default safety ceilings for the agent loop. Plan mode is sized for very large
 * (1M-context) research sessions; genuine runaway loops are caught by the
 * repeated-tool guard and the final wrap-up request before any ceiling matters.
 */
const DEFAULT_STEP_LIMITS: StepLimits = {
  plan: PLAN_STEP_BUDGET,
  build: 200,
  subagent: 100,
  planSubagent: 200,
  swarmWorker: 200,
};
/** A tool batch that repeats this many times as part of a short cycle is treated as a loop. */
const TOOL_LOOP_REPEATS = 3;
const TOOL_LOOP_MAX_CYCLE = 3;

type WrapUpReason = "step_limit" | "tool_loop";
interface WrapUpState {
  reason: WrapUpReason;
  message: string;
}

function resolveStepLimits(overrides: Partial<StepLimits> | undefined): StepLimits {
  const pick = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : fallback;
  return {
    plan: pick(overrides?.plan, DEFAULT_STEP_LIMITS.plan),
    build: pick(overrides?.build, DEFAULT_STEP_LIMITS.build),
    subagent: pick(overrides?.subagent, DEFAULT_STEP_LIMITS.subagent),
    planSubagent: pick(overrides?.planSubagent, DEFAULT_STEP_LIMITS.planSubagent),
    swarmWorker: pick(overrides?.swarmWorker, DEFAULT_STEP_LIMITS.swarmWorker),
  };
}

/** Tools offered during the final wrap-up request: Plan mode may only submit the plan. */
function wrapUpToolsForMode(mode: Mode) {
  return toolDefinitionsForNames(mode === "plan" ? ["submit_plan"] : []);
}

function wrapUpNudgeFor(mode: Mode, reason: WrapUpReason): string {
  if (mode === "plan") {
    return reason === "step_limit"
      ? "Research budget reached. Stop investigating now: do not call read, glob, grep, web_search, web_fetch, or subagent. Using everything you have already learned, present your final plan now by calling submit_plan once, with the key findings, risks, and open questions captured in the plan itself."
      : "You are repeating the same tool calls without making progress. Stop investigating now. Using everything you have already learned, present your final plan now by calling submit_plan once, with the key findings, risks, and open questions captured in the plan itself.";
  }
  return reason === "step_limit"
    ? "Step budget reached. Stop calling tools now. Summarize what you have completed, what remains, and any verification still needed."
    : "You are repeating the same tool calls without making progress. Stop calling tools now. Summarize what you have completed, what remains, and any verification still needed.";
}

function toolBatchSignature(calls: ToolCall[]): string {
  return calls.map((call) => `${call.name}\u0000${call.arguments}`).join("\u0001");
}

/**
 * Returns the cycle length (in tool-call batches) when the trailing tool batches
 * keep repeating a short cycle, or 0 when recent batches are still making progress.
 */
function repeatedToolCycle(history: string[]): number {
  for (let span = 1; span <= TOOL_LOOP_MAX_CYCLE; span++) {
    const window = span * TOOL_LOOP_REPEATS;
    if (history.length < window) continue;
    const tail = history.slice(-window);
    let repeated = true;
    for (let index = span; index < window; index++) {
      if (tail[index] !== tail[index - span]) {
        repeated = false;
        break;
      }
    }
    if (repeated) return span;
  }
  return 0;
}

function verificationVerdict(summary: string | undefined): "pass" | "fail" | undefined {
  const first = (summary ?? "").trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (/^VERDICT:\s*PASS\b/i.test(first)) return "pass";
  if (/^VERDICT:\s*FAIL\b/i.test(first)) return "fail";
  return undefined;
}

function isMutatingBashCommand(command: string): boolean {
  return (
    /(^|[;&|]\s*)(rm|rmdir|mv|cp|mkdir|touch|chmod|chown|tee|truncate|install|patch)\b/i.test(command) ||
    /(^|[;&|]\s*)(Remove-Item|Set-Content|Add-Content|Out-File|New-Item|Move-Item|Copy-Item|Rename-Item|Clear-Content|Expand-Archive|Compress-Archive)\b/i.test(command) ||
    /(^|[;&|]\s*)sed\s+-[^\s]*i/i.test(command) ||
    /(^|[;&|]\s*)git\s+(apply|am|checkout|switch|reset|clean|commit|merge|rebase|cherry-pick|restore|stash)\b/i.test(command) ||
    /(^|[;&|]\s*)(npm|pnpm|yarn|bun)\s+(add|install|i|ci|remove|rm|uninstall|upgrade|update)\b/i.test(command) ||
    /(^|[;&|]\s*)(pip|pip3|uv)\s+(install|uninstall|add|remove)\b/i.test(command) ||
    /(^|[;&|]\s*)cargo\s+(add|remove|install)\b/i.test(command) ||
    /(^|[^<])>{1,2}\s*[^&]/i.test(command)
  );
}

const PARALLEL_SAFE_TOOLS = new Set<string>(["read", "glob", "grep", "web_search", "web_fetch"]);

export class UncensoredCodeEngine {
  private options: EngineOptions;
  private home = "";
  private secretStore!: SecretStore;
  private config: UncensoredCodeConfig = deepClone(DEFAULT_CONFIG);
  private providers = new Map<string, ProviderConfig>();
  private sessions = new Map<string, SessionRecord>();
  private store!: SessionStore;
  private initialized = false;
  private initPromise?: Promise<void>;
  private closed = false;
  private listeners = new Set<(event: UncensoredCodeEvent) => void>();
  private eventSeq = 0;
  private runs = new Map<string, RunContext>();
  private approvals = new Map<string, ApprovalEntry & { run: RunContext }>();
  private subagentRuns = new Map<string, SubagentControl>();
  private shells = new Map<string, ShellSession>();
  private jobs = new BackgroundJobManager();
  private runUsage = new Map<string, Usage>();
  private runStartedMs = new Map<string, number>();
  private queueDraining = new Set<string>();
  private modelCache = new Map<string, { models: ModelInfo[]; fetchedAt: number }>();
  private utEntitlementsCache = new Map<string, { data: UtEntitlements; fetchedAt: number }>();
  private utConnectFlows = new Map<
    string,
    {
      flowId: string;
      mode: "pkce" | "device";
      apiBase: string;
      verifier: string;
      state: string;
      clientLabel: string;
      deviceCode?: string;
      userCode?: string;
      expiresAtMs: number;
      status: "pending" | "completed" | "failed" | "expired";
      providerId?: string;
      accountId?: string;
      username?: string;
      hasSignInKey?: boolean;
      error?: string;
      server?: { stop: (closeActiveConnections?: boolean) => void };
      lastPollMs: number;
    }
  >();
  private thinkingSupportCache = new Map<string, ThinkingSupport>();
  private thinkingProbePending = new Map<string, Promise<ThinkingSupport>>();
  private usageStore!: PlanUsageStore;
  private chatGptFlows = new Map<string, ChatGptAuthFlow>();
  private chatGptRefresh = new Map<string, Promise<ChatGptCredential>>();
  private chatGptEndpoints: ChatGptEndpoints = { ...DEFAULT_CHATGPT_ENDPOINTS };
  private chatGptFetch: ChatGptFetch = (input, init) => globalThis.fetch(input, init);
  private chatGptHostId?: string;
  private verificationGate = true;
  private stepLimits: StepLimits;

  constructor(options: EngineOptions = {}) {
    this.options = options;
    this.stepLimits = resolveStepLimits(options.stepLimits);
  }

  async init(): Promise<void> {
    if (this.closed) throw new EngineError("UncensoredCodeEngine has been closed.", "engine_closed", 500);
    if (this.initialized) return;
    if (!this.initPromise) this.initPromise = this.doInit();
    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = undefined;
      throw err;
    }
  }

  private async doInit(): Promise<void> {
    const envHome = process.env.UNCENSOREDCODE_HOME && process.env.UNCENSOREDCODE_HOME.trim() ? process.env.UNCENSOREDCODE_HOME.trim() : undefined;
    const rawHome = this.options.homeDir ?? envHome ?? path.join(os.homedir(), ".uncensoredcode");
    this.home = path.resolve(expandHome(rawHome));
    mkdirSync(this.home, { recursive: true });
    mkdirSync(path.join(this.home, "checkpoints"), { recursive: true });
    mkdirSync(path.join(this.home, "worktrees"), { recursive: true });
    this.secretStore = this.options.secretStore ?? new FallbackSecretStore(path.join(this.home, SECRETS_FILE));
    this.config = loadConfig(this.home);
    this.store = new SessionStore(path.join(this.home, SESSIONS_DB));
    this.usageStore = new PlanUsageStore(path.join(this.home, PLAN_USAGE_DB));
    this.chatGptEndpoints = { ...DEFAULT_CHATGPT_ENDPOINTS, ...(this.options.chatGptEndpoints ?? {}) };
    this.chatGptFetch = this.options.chatGptFetch ?? ((input, init) => globalThis.fetch(input, init));
    this.verificationGate = this.options.verificationGate !== false;
    for (const record of this.store.loadAll()) {
      this.sessions.set(record.id, record);
    }
    await this.loadProviders();
    this.initialized = true;
    // Backfill current-context estimates for sessions saved before contextTokens was tracked.
    for (const record of this.sessions.values()) {
      if ((!record.contextTokens || record.contextTokens <= 0) && record.messages.length > 0) {
        record.contextTokens = this.estimateSessionContext(record);
      }
    }
  }

  /** Estimate the tokens currently sent in the session's context window (system prompt + tools + history). */
  private estimateSessionContext(session: SessionRecord): number {
    const context = this.buildContext(session);
    return Math.max(0, estimateContextTokens(context.messages, context.tools));
  }

  async close(): Promise<void> {
    if (!this.initialized) {
      this.closed = true;
      return;
    }
    if (this.closed) return;
    this.closed = true;
    const active = [...this.runs.values()];
    for (const run of active) {
      this.cancelRun(run);
    }
    await Promise.all(
      active.map((run) =>
        Promise.race([run.done.catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, 5000))]),
      ),
    );
    for (const flow of this.chatGptFlows.values()) {
      try {
        await flow.server?.stop(true);
      } catch {
        void 0;
      }
    }
    this.chatGptFlows.clear();
    for (const flow of this.utConnectFlows.values()) {
      try {
        flow.server?.stop(true);
      } catch {
        void 0;
      }
    }
    this.utConnectFlows.clear();
    for (const shell of this.shells.values()) shell.dispose();
    this.shells.clear();
    this.jobs.disposeAll();
    this.runUsage.clear();
    this.runStartedMs.clear();
    try {
      this.store.close();
    } catch {
      void 0;
    }
    try {
      this.usageStore.close();
    } catch {
      void 0;
    }
    this.listeners.clear();
    this.approvals.clear();
  }

  onEvent(listener: (event: UncensoredCodeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private assertReady(): void {
    if (!this.initialized) throw new EngineError("UncensoredCodeEngine.init() must be called before using the engine.", "not_initialized", 500);
    if (this.closed) throw new EngineError("UncensoredCodeEngine has been closed.", "engine_closed", 500);
  }

  private emit(input: UncensoredCodeEventInput): void {
    const id = this.options.eventId ? this.options.eventId() : newId("evt");
    this.eventSeq += 1;
    const event = {
      ...input,
      id,
      seq: this.eventSeq,
      ts: nowIso(),
    } as unknown as UncensoredCodeEvent;
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        void 0;
      }
    }
  }

  private emitNotice(sessionId: string | undefined, level: "info" | "success" | "warning" | "error", message: string, runId?: string): void {
    this.emit({ type: "notice", sessionId, runId, level, message });
  }

  private adapterOptionsFor(provider: ProviderConfig): ProviderAdapterOptions {
    if (provider.kind !== "openai-chatgpt") return {};
    return {
      getAccessToken: (options) =>
        this.chatGptAccessToken(provider.id, options?.forceRefresh === true, options?.rejectedToken),
    };
  }

  private adapterFor(provider: ProviderConfig): ProviderAdapter {
    if (this.options.providerFactory) return this.options.providerFactory(provider);
    return createProviderAdapter(provider, this.adapterOptionsFor(provider));
  }

  private async loadProviders(): Promise<void> {
    const file = path.join(this.home, PROVIDERS_FILE);
    let entries: Omit<ProviderConfig, "apiKey">[] | undefined;
    if (existsSync(file)) {
      try {
        entries = parseProvidersFile(readFileSync(file, "utf8"));
      } catch {
        entries = [];
        const stamp = nowIso().replace(/[:.]/g, "-");
        const backupName = `${PROVIDERS_FILE}.corrupt.${stamp}`;
        try {
          copyFileSync(file, path.join(this.home, backupName));
          this.emitNotice(
            undefined,
            "warning",
            `providers.json could not be read. A backup was saved to ${backupName}.`,
          );
        } catch {
          this.emitNotice(undefined, "warning", "providers.json could not be read and was treated as empty.");
        }
      }
    }
    this.providers.clear();
    if (entries === undefined) {
      this.persistProviders();
      return;
    }
    let removedDemo = false;
    for (const entry of entries) {
      if (entry.kind === "mock") {
        removedDemo = true;
        continue;
      }
      let key: string | undefined;
      try {
        key = await this.secretStore.get(entry.id);
      } catch {
        key = undefined;
      }
      const config: ProviderConfig = { ...entry };
      if (key && key.trim()) config.apiKey = key.trim();
      this.providers.set(config.id, config);
    }
    if (removedDemo) this.persistProviders();
  }

  private persistProviders(): void {
    writeProvidersFile(this.home, [...this.providers.values()]);
  }

  private persistConfig(): void {
    saveConfig(this.home, this.config);
  }

  getConfig(): ConfigResponse {
    this.assertReady();
    return { config: deepClone(this.config), home: this.home, version: UNCENSOREDCODE_VERSION };
  }

  updateConfig(input: UpdateConfigInput): UncensoredCodeConfig {
    this.assertReady();
    const validated = parseInput(updateConfigSchema, input, "config");
    const next: UncensoredCodeConfig = {
      ...this.config,
      version: 1,
      permissions: { ...this.config.permissions, ...(validated.permissions ?? {}) },
      compaction: { ...this.config.compaction, ...(validated.compaction ?? {}) },
    };
    if (validated.defaultProviderId !== undefined) next.defaultProviderId = validated.defaultProviderId || undefined;
    if (validated.defaultModelId !== undefined) next.defaultModelId = validated.defaultModelId || undefined;
    if (validated.theme !== undefined) next.theme = validated.theme;
    if (validated.completionSound !== undefined) next.completionSound = validated.completionSound;
    if (validated.swarmConcurrency !== undefined) next.swarmConcurrency = validated.swarmConcurrency;
    this.config = next;
    this.persistConfig();
    return deepClone(this.config);
  }

  private toProviderSummary(provider: ProviderConfig): ProviderSummary {
    const summary: ProviderSummary = {
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      preset: provider.preset,
      baseUrl: provider.baseUrl,
      hasApiKey: Boolean(provider.apiKey && provider.apiKey.trim()),
      models: [...provider.models],
      createdAt: provider.createdAt,
      updatedAt: provider.updatedAt,
    };
    if (provider.accountLabel) summary.accountLabel = provider.accountLabel;
    if (provider.defaultModel) summary.defaultModel = provider.defaultModel;
    return summary;
  }

  listProviders(): ProviderSummary[] {
    this.assertReady();
    return [...this.providers.values()].map((provider) => this.toProviderSummary(provider));
  }

  private requireProvider(id: string): ProviderConfig {
    const provider = this.providers.get(id);
    if (!provider) throw new EngineError(`Provider not found: ${id}`, "provider_not_found", 404);
    return provider;
  }

  async createProvider(input: CreateProviderInput): Promise<ProviderSummary> {
    this.assertReady();
    const validated = parseInput(createProviderSchema, input, "provider");
    const presetInfo = validated.preset ? getPreset(validated.preset) : undefined;
    const kind: ProviderKind = validated.kind ?? presetInfo?.kind ?? "openai-compatible";
    if (kind === "openai-chatgpt" || validated.preset === "chatgpt") {
      throw new EngineError("ChatGPT Plan connects through Sign in with ChatGPT. Start the sign-in flow instead of creating it with a key.", "chatgpt_use_sign_in", 400);
    }
    let preset: ProviderPreset = validated.preset ?? (kind === "mock" ? "mock" : kind === "uncensoredtokens" ? "uncensoredtokens" : kind === "anthropic" ? "anthropic" : "custom");
    if (kind === "mock") preset = "mock";
    if (kind === "uncensoredtokens") preset = "uncensoredtokens";
    if (kind === "anthropic") preset = "anthropic";
    const presetForKind = getPreset(preset);
    const fallbackName = kind === "mock" ? "UncensoredCode Demo" : kind === "uncensoredtokens" ? "UncensoredTokens" : kind === "anthropic" ? "Anthropic" : "Custom provider";
    const name = (validated.name ?? presetInfo?.label ?? presetForKind?.label ?? fallbackName).trim() || fallbackName;
    let baseUrl: string;
    if (kind === "mock") baseUrl = "mock://demo";
    else if (validated.baseUrl && validated.baseUrl.trim()) baseUrl = normalizeHttpUrl(validated.baseUrl);
    else if (presetInfo && presetInfo.kind === kind) baseUrl = normalizeHttpUrl(presetInfo.baseUrl);
    else if (presetForKind && presetForKind.kind === kind) baseUrl = normalizeHttpUrl(presetForKind.baseUrl);
    else baseUrl = kind === "uncensoredtokens" ? DEFAULT_UNCENSOREDTOKENS_BASE_URL : kind === "anthropic" ? "https://api.anthropic.com/v1" : "http://127.0.0.1:8000/v1";
    let id: string;
    if (validated.id) {
      if (this.providers.has(validated.id)) throw new EngineError(`A provider with id "${validated.id}" already exists.`, "provider_exists", 409);
      id = validated.id;
    } else {
      const base = slugify(preset === "mock" ? "demo" : name) || slugify(preset) || "provider";
      id = base;
      let suffix = 2;
      while (this.providers.has(id)) {
        id = `${base}-${suffix}`;
        suffix += 1;
      }
    }
    const models = dedupeStrings(validated.models);
    if (kind === "mock" && models.length === 0) models.push("uncensoredcode-demo");
    const now = nowIso();
    const config: ProviderConfig = {
      id,
      name,
      kind,
      preset,
      baseUrl,
      models,
      createdAt: now,
      updatedAt: now,
    };
    if (validated.defaultModel && validated.defaultModel.trim()) config.defaultModel = validated.defaultModel.trim();
    else if (kind === "mock") config.defaultModel = "uncensoredcode-demo";
    const apiKey = validated.apiKey?.trim();
    if (apiKey) {
      try {
        await this.secretStore.set(id, apiKey);
      } catch (err) {
        throw new EngineError(`Could not store the API key securely: ${errorMessage(err)}`, "secret_store_error", 500);
      }
      config.apiKey = apiKey;
    }
    this.providers.set(id, config);
    this.persistProviders();
    this.modelCache.delete(id);
    return this.toProviderSummary(config);
  }

  async updateProvider(id: string, input: UpdateProviderInput): Promise<ProviderSummary> {
    this.assertReady();
    const provider = this.requireProvider(id);
    const validated = parseInput(updateProviderSchema, input, "provider update");
    const updated: ProviderConfig = { ...provider, models: [...provider.models] };
    if (validated.name !== undefined) updated.name = validated.name.trim() || provider.name;
    if (validated.baseUrl !== undefined && updated.kind !== "mock" && updated.kind !== "openai-chatgpt") {
      updated.baseUrl = normalizeHttpUrl(validated.baseUrl);
    }
    if (validated.models !== undefined) updated.models = dedupeStrings(validated.models);
    if (validated.defaultModel !== undefined) updated.defaultModel = validated.defaultModel.trim() || undefined;
    if (validated.removeApiKey) {
      try {
        await this.secretStore.delete(id);
      } catch (err) {
        throw new EngineError(`Could not remove the stored API key: ${errorMessage(err)}`, "secret_store_error", 500);
      }
      delete updated.apiKey;
    } else if (validated.apiKey !== undefined && validated.apiKey.trim()) {
      const key = validated.apiKey.trim();
      try {
        await this.secretStore.set(id, key);
      } catch (err) {
        throw new EngineError(`Could not store the API key securely: ${errorMessage(err)}`, "secret_store_error", 500);
      }
      updated.apiKey = key;
    }
    updated.updatedAt = nowIso();
    this.providers.set(id, updated);
    this.persistProviders();
    this.modelCache.delete(id);
    return this.toProviderSummary(updated);
  }

  async deleteProvider(id: string): Promise<void> {
    this.assertReady();
    const provider = this.providers.get(id);
    if (!provider) throw new EngineError(`Provider not found: ${id}`, "provider_not_found", 404);
    if (provider.kind === "openai-chatgpt") {
      const credential = await this.readChatGptCredential(id).catch(() => undefined);
      if (credential) await revokeChatGptCredential(this.chatGptEndpoints, this.chatGptFetch, credential);
      try {
        await this.secretStore.delete(`${CHATGPT_SECRET_PREFIX}${id}`);
      } catch {
        void 0;
      }
    }
    try {
      await this.secretStore.delete(id);
    } catch {
      void 0;
    }
    try {
      await this.secretStore.delete(`ut-seed:${id}`);
    } catch {
      void 0;
    }
    this.providers.delete(id);
    this.usageStore.clear(id);
    this.persistProviders();
    this.modelCache.delete(id);
    this.utEntitlementsCache.delete(id);
  }

  private chatGptSecretKey(providerId: string): string {
    return `${CHATGPT_SECRET_PREFIX}${providerId}`;
  }

  private async readChatGptCredential(providerId: string): Promise<ChatGptCredential | undefined> {
    const raw = await this.secretStore.get(this.chatGptSecretKey(providerId));
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as Partial<ChatGptCredential>;
      if (
        parsed &&
        typeof parsed.clientId === "string" &&
        typeof parsed.accessToken === "string" &&
        typeof parsed.refreshToken === "string" &&
        typeof parsed.expiresAt === "string" &&
        typeof parsed.subject === "string"
      ) {
        return parsed as ChatGptCredential;
      }
    } catch {
      void 0;
    }
    return undefined;
  }

  private async writeChatGptCredential(credential: ChatGptCredential): Promise<void> {
    await this.secretStore.set(this.chatGptSecretKey(credential.providerId), JSON.stringify(credential));
  }

  private chatGptHost(): string {
    if (this.chatGptHostId) return this.chatGptHostId;
    const file = path.join(this.home, CHATGPT_HOST_FILE);
    if (existsSync(file)) {
      try {
        const saved = readFileSync(file, "utf8").trim();
        if (/^urn:(uuid:[0-9a-f-]+|ietf:params:oauth:jwk-thumbprint:.+)$/i.test(saved)) {
          this.chatGptHostId = saved;
          return saved;
        }
      } catch {
        void 0;
      }
    }
    const created = `urn:uuid:${crypto.randomUUID()}`;
    writeFileSync(file, `${created}\n`, { encoding: "utf8", mode: 0o600 });
    this.chatGptHostId = created;
    return created;
  }

  private async chatGptAccessToken(providerId: string, forceRefresh = false, rejectedToken?: string): Promise<string> {
    const credential = await this.readChatGptCredential(providerId);
    if (!credential) {
      throw new EngineError("ChatGPT is not signed in. Connect ChatGPT Plan in Providers.", "chatgpt_not_connected", 401);
    }
    const expiresAt = Date.parse(credential.expiresAt);
    const stillValid = Number.isFinite(expiresAt) && expiresAt > Date.now() + 60000;
    const refreshRejected = forceRefresh && (!rejectedToken || credential.accessToken === rejectedToken);
    if (stillValid && !refreshRejected) return credential.accessToken;
    const pending = this.chatGptRefresh.get(providerId);
    if (pending) return (await pending).accessToken;
    const task = (async () => {
      const refreshed = await refreshChatGptCredential(this.chatGptEndpoints, this.chatGptFetch, credential);
      await this.writeChatGptCredential(refreshed);
      return refreshed;
    })();
    this.chatGptRefresh.set(providerId, task);
    try {
      return (await task).accessToken;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new EngineError(message, err instanceof ChatGptAuthError ? err.code : "chatgpt_refresh_failed", 401);
    } finally {
      this.chatGptRefresh.delete(providerId);
    }
  }

  private cleanupChatGptFlows(): void {
    const now = Date.now();
    for (const [id, flow] of this.chatGptFlows) {
      if (flow.status !== "pending") {
        if (now > flow.expiresAt + 5 * 60 * 1000) this.chatGptFlows.delete(id);
        continue;
      }
      if (flow.expiresAt > now) continue;
      flow.status = "failed";
      flow.error = "ChatGPT sign-in expired. Start again.";
      void flow.server?.stop(true);
    }
  }

  private flowResponse(flow: ChatGptAuthFlow): ChatGptAuthFlowResponse {
    const response: ChatGptAuthFlowResponse = {
      flowId: flow.id,
      status: flow.status,
      expiresAt: new Date(flow.expiresAt).toISOString(),
    };
    if (flow.error) response.error = flow.error;
    if (flow.provider) response.provider = deepClone(flow.provider);
    return response;
  }

  async startChatGptAuth(input: unknown = {}): Promise<ChatGptAuthStartResponse> {
    this.assertReady();
    const validated = parseInput(startChatGptAuthSchema, input, "ChatGPT sign-in");
    this.cleanupChatGptFlows();
    const existingProvider = validated.providerId ? this.requireProvider(validated.providerId) : undefined;
    if (existingProvider && existingProvider.kind !== "openai-chatgpt") {
      throw new EngineError("Only a ChatGPT Plan provider can be reconnected.", "invalid_provider", 400);
    }
    const existingCredential = existingProvider ? await this.readChatGptCredential(existingProvider.id) : undefined;
    const hostId = this.chatGptHost();
    const pkce = createPkce();
    const state = randomToken(32);
    const nonce = randomToken(32);
    const id = `flow_${randomToken(12)}`;
    const flow: ChatGptAuthFlow = {
      id,
      state,
      nonce,
      verifier: pkce.verifier,
      redirectUri: "",
      createdAt: Date.now(),
      expiresAt: Date.now() + CHATGPT_AUTH_TTL_MS,
      status: "pending",
      ...(existingProvider ? { providerId: existingProvider.id } : {}),
      ...(existingCredential ? { clientId: existingCredential.clientId } : {}),
    };
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname !== "/auth/callback") return new Response("Not found", { status: 404 });
        return this.handleChatGptCallback(flow, url);
      },
    });
    flow.server = server;
    flow.redirectUri = `http://127.0.0.1:${server.port}/auth/callback`;
    const url = buildChatGptAuthorizeUrl(this.chatGptEndpoints, {
      redirectUri: flow.redirectUri,
      state,
      nonce,
      challenge: pkce.challenge,
      hostId,
      ...(existingCredential ? { clientId: existingCredential.clientId } : {}),
      ...(existingCredential?.idToken ? { idTokenHint: existingCredential.idToken } : {}),
      ...(existingCredential?.email ? { loginHint: existingCredential.email } : {}),
    });
    this.chatGptFlows.set(id, flow);
    return {
      flowId: id,
      url,
      instructions: "Complete sign-in in your browser. This window will update automatically.",
      expiresAt: new Date(flow.expiresAt).toISOString(),
    };
  }

  getChatGptAuth(flowId: string): ChatGptAuthFlowResponse {
    this.assertReady();
    this.cleanupChatGptFlows();
    const flow = this.chatGptFlows.get(flowId);
    if (!flow) throw new EngineError("ChatGPT sign-in flow not found or already finished.", "chatgpt_auth_not_found", 404);
    return this.flowResponse(flow);
  }

  async completeChatGptAuth(flowId: string, input: unknown): Promise<ChatGptAuthFlowResponse> {
    this.assertReady();
    this.cleanupChatGptFlows();
    const flow = this.chatGptFlows.get(flowId);
    if (!flow) throw new EngineError("ChatGPT sign-in flow not found or already finished.", "chatgpt_auth_not_found", 404);
    if (flow.status !== "pending") return this.flowResponse(flow);
    const validated = parseInput(completeChatGptAuthSchema, input, "ChatGPT sign-in completion");
    const raw = validated.redirectUrl ?? validated.code;
    if (!raw) throw new EngineError("Paste the final redirect URL or authorization code.", "chatgpt_auth_code_required", 400);
    const parsed = parseChatGptRedirect(raw);
    if (parsed.state && parsed.state !== flow.state) {
      throw new EngineError("That redirect URL belongs to a different sign-in attempt.", "chatgpt_auth_state_mismatch", 400);
    }
    if (parsed.error) {
      await this.finishChatGptFlow(flow, { error: parsed.error, clientId: parsed.clientId });
      return this.flowResponse(flow);
    }
    if (!parsed.code) throw new EngineError("No authorization code was found in that value.", "chatgpt_auth_code_required", 400);
    await this.finishChatGptFlow(flow, { code: parsed.code, clientId: parsed.clientId });
    return this.flowResponse(flow);
  }

  cancelChatGptAuth(flowId: string): ChatGptAuthFlowResponse {
    this.assertReady();
    const flow = this.chatGptFlows.get(flowId);
    if (!flow) throw new EngineError("ChatGPT sign-in flow not found or already finished.", "chatgpt_auth_not_found", 404);
    if (flow.status === "pending") {
      flow.status = "failed";
      flow.error = "ChatGPT sign-in was cancelled.";
      void flow.server?.stop(true);
    }
    return this.flowResponse(flow);
  }

  private authPage(title: string, message: string, ok: boolean): Response {
    const safeTitle = title.replace(/[<>&"]/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[char] ?? char);
    const safeMessage = message.replace(/[<>&"]/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[char] ?? char);
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1016;color:#e6e8ef;font:15px/1.5 system-ui,sans-serif}main{max-width:460px;padding:32px;text-align:center}h1{font-size:20px;margin:0 0 10px;color:${ok ? "#8ee6b0" : "#ffb4a8"}}p{margin:0;color:#aab0c0}</style></head><body><main><h1>${safeTitle}</h1><p>${safeMessage}</p></main></body></html>`;
    return new Response(html, { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }

  private async handleChatGptCallback(flow: ChatGptAuthFlow, url: URL): Promise<Response> {
    if (flow.status !== "pending") {
      return this.authPage("Sign-in already handled", "You can close this window and return to UncensoredCode.", true);
    }
    if (Date.now() > flow.expiresAt) {
      flow.status = "failed";
      flow.error = "ChatGPT sign-in expired. Start again.";
      return this.authPage("Sign-in expired", "Return to UncensoredCode and start Sign in with ChatGPT again.", false);
    }
    const state = url.searchParams.get("state");
    if (!state || state !== flow.state) {
      return this.authPage("Invalid sign-in callback", "This callback is not for the current sign-in attempt.", false);
    }
    const error = url.searchParams.get("error_description") ?? url.searchParams.get("error");
    if (error) {
      await this.finishChatGptFlow(flow, { error, clientId: url.searchParams.get("client_id") ?? undefined });
      return this.authPage("ChatGPT sign-in was not completed", flow.error ?? error, false);
    }
    const code = url.searchParams.get("code");
    if (!code) return this.authPage("Missing authorization code", "Return to UncensoredCode and start Sign in with ChatGPT again.", false);
    await this.finishChatGptFlow(flow, { code, clientId: url.searchParams.get("client_id") ?? undefined });
    if ((flow.status as ChatGptAuthFlow["status"]) === "completed") {
      return this.authPage("You're signed in", "ChatGPT Plan is connected. You can close this window and return to UncensoredCode.", true);
    }
    return this.authPage("Sign-in failed", flow.error ?? "Return to UncensoredCode and try again.", false);
  }

  private async finishChatGptFlow(
    flow: ChatGptAuthFlow,
    input: { code?: string; clientId?: string; error?: string },
  ): Promise<void> {
    if (flow.status !== "pending" || flow.busy) return;
    flow.busy = true;
    const close = () => {
      if (!flow.server) return;
      const server = flow.server;
      flow.server = undefined;
      setTimeout(() => {
        try {
          void server.stop(true);
        } catch {
          void 0;
        }
      }, 250);
    };
    try {
      if (input.error) throw new ChatGptAuthError(`ChatGPT sign-in was not completed: ${input.error}`, "access_denied");
      const existingProvider = flow.providerId ? this.providers.get(flow.providerId) : undefined;
      const existingCredential = flow.providerId ? await this.readChatGptCredential(flow.providerId) : undefined;
      const clientId = flow.clientId ?? input.clientId;
      if (flow.clientId && input.clientId && input.clientId !== flow.clientId) {
        throw new ChatGptAuthError("ChatGPT returned a different client registration than this connection. Start sign-in again.", "invalid_client");
      }
      if (!clientId || clientId === "dynamic_agent_client") {
        throw new ChatGptAuthError("ChatGPT sign-in did not return a registered client ID. Start sign-in again.", "invalid_client");
      }
      const tokens = await exchangeChatGptCode(this.chatGptEndpoints, this.chatGptFetch, {
        code: input.code ?? "",
        clientId,
        redirectUri: flow.redirectUri,
        verifier: flow.verifier,
      });
      if (!tokens.scopes.includes(CHATGPT_PLAN_SCOPE)) {
        throw new ChatGptAuthError(
          "ChatGPT sign-in finished without permission to use your plan. Sign in again and allow plan usage, or use an OpenAI API key.",
          "chatgpt_plan_not_granted",
        );
      }
      if (!tokens.idToken) throw new ChatGptAuthError("ChatGPT sign-in did not return an identity token. Start again.", "invalid_id_token");
      const claims = await verifyChatGptIdToken(this.chatGptFetch, this.chatGptEndpoints, {
        idToken: tokens.idToken,
        clientId,
        nonce: flow.nonce,
        ...(tokens.serverNow !== undefined ? { now: new Date(tokens.serverNow) } : {}),
      });
      if (existingCredential && existingCredential.subject !== claims.subject) {
        throw new ChatGptAuthError("This sign-in belongs to a different ChatGPT account than the connection being reconnected.", "chatgpt_account_mismatch");
      }
      const now = new Date();
      const hostId = this.chatGptHost();
      let provider = existingProvider;
      let providerId = flow.providerId;
      if (!provider) {
        const base = "chatgpt";
        let candidate = base;
        let suffix = 2;
        while (this.providers.has(candidate)) {
          candidate = `${base}-${suffix}`;
          suffix += 1;
        }
        providerId = candidate;
        const label = claims.email ?? claims.subject;
        const name = `ChatGPT Plan${claims.email ? ` (${claims.email})` : ""}`.slice(0, 80);
        const created = now.toISOString();
        provider = {
          id: providerId,
          name,
          kind: "openai-chatgpt",
          preset: "chatgpt",
          baseUrl: this.chatGptEndpoints.apiBaseUrl,
          accountLabel: label,
          models: [],
          createdAt: created,
          updatedAt: created,
        };
      }
      if (!providerId || !provider) throw new ChatGptAuthError("Could not create the ChatGPT provider.", "provider_error");
      const nowIsoValue = now.toISOString();
      const credential: ChatGptCredential = {
        version: 1,
        providerId,
        clientId,
        hostId,
        issuer: this.chatGptEndpoints.issuer,
        subject: claims.subject,
        ...(claims.email ? { email: claims.email } : {}),
        idToken: tokens.idToken,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        scopes: tokens.scopes,
        expiresAt: new Date(now.getTime() + tokens.expiresIn * 1000).toISOString(),
        createdAt: existingCredential?.createdAt ?? nowIsoValue,
        updatedAt: nowIsoValue,
      };
      await this.writeChatGptCredential(credential);
      provider.accountLabel = claims.email ?? claims.subject;
      provider.updatedAt = nowIsoValue;
      this.providers.set(provider.id, provider);
      this.persistProviders();
      this.modelCache.delete(provider.id);
      try {
        const models = await this.adapterFor(provider).listModels();
        provider.models = models.models.map((model) => model.id);
        provider.defaultModel = provider.models[0];
        provider.updatedAt = nowIso();
        this.persistProviders();
        this.modelCache.set(provider.id, { models: models.models, fetchedAt: Date.now() });
      } catch {
        void 0;
      }
      flow.status = "completed";
      flow.provider = this.toProviderSummary(provider);
      flow.providerId = provider.id;
    } catch (err) {
      flow.status = "failed";
      flow.error = err instanceof Error ? err.message : String(err);
    } finally {
      flow.busy = false;
      close();
    }
  }

  async getUsage(providerId?: string): Promise<UsageResponse> {
    this.assertReady();
    const list = [...this.providers.values()].filter(
      (provider) => provider.kind === "openai-chatgpt" && (!providerId || provider.id === providerId),
    );
    return { providers: list.map((provider) => this.usageStore.summary(provider)) };
  }

  private recordPlanUsage(
    provider: ProviderConfig,
    usage: Usage,
    input: { sessionId?: string; runId?: string; model: string; eventKey: string; providerMeta?: ProviderMeta },
  ): void {
    if (provider.kind !== "openai-chatgpt") return;
    const requestId = input.providerMeta?.generationId;
    const eventKey = requestId ? `response:${provider.id}:${requestId}` : input.eventKey;
    const inserted = this.usageStore.record({
      providerId: provider.id,
      accountLabel: provider.accountLabel,
      sessionId: input.sessionId,
      runId: input.runId,
      model: input.model,
      eventKey,
      requestId,
      createdAt: nowIso(),
      usage,
    });
    if (!inserted) return;
    const summary = this.usageStore.summary(provider);
    this.emit({ type: "plan.usage.updated", sessionId: input.sessionId, runId: input.runId, providerId: provider.id, summary });
  }

  async testProvider(id: string): Promise<ProviderTestResult> {
    this.assertReady();
    const provider = this.requireProvider(id);
    return this.adapterFor(provider).test();
  }

  async listProviderModels(id: string): Promise<ModelListResult> {
    this.assertReady();
    const provider = this.requireProvider(id);
    const result = await this.adapterFor(provider).listModels();
    let models = result.models;
    if (provider.kind === "uncensoredtokens" && provider.apiKey && provider.apiKey.trim()) {
      try {
        const entitlements = await this.getUtEntitlements(id, false);
        models = annotateModelsWithEntitlements(models, entitlements);
      } catch {
        // Offline or legacy server without entitlements endpoint: keep raw catalog list.
      }
    }
    this.modelCache.set(id, { models, fetchedAt: Date.now() });
    return { ...result, models };
  }

  private utSeedKey(providerId: string): string {
    return `ut-seed:${providerId}`;
  }

  async getUtEntitlements(providerId: string, refresh = false): Promise<UtEntitlements> {
    this.assertReady();
    const provider = this.requireProvider(providerId);
    if (provider.kind !== "uncensoredtokens") {
      throw new EngineError("Entitlements are only available for UncensoredTokens providers.", "unsupported_provider", 400);
    }
    const cached = this.utEntitlementsCache.get(providerId);
    if (!refresh && cached && Date.now() - cached.fetchedAt < 60_000) {
      return cached.data;
    }
    const data = await fetchUtEntitlements(provider);
    this.utEntitlementsCache.set(providerId, { data, fetchedAt: Date.now() });
    if (refresh) {
      this.modelCache.delete(providerId);
    }
    return data;
  }

  async createUtHandoff(
    providerId: string,
    target: "subscription" | "wallet" | "keys" | "dashboard",
    model?: string,
  ): Promise<UtHandoffResult> {
    this.assertReady();
    const provider = this.requireProvider(providerId);
    if (provider.kind !== "uncensoredtokens") {
      throw new EngineError("Browser handoff is only available for UncensoredTokens providers.", "unsupported_provider", 400);
    }
    return createUtHandoffUrl(provider, target, model);
  }

  async getUtSignInKey(providerId: string, reveal = false): Promise<UtSignInKeyResult> {
    this.assertReady();
    const provider = this.requireProvider(providerId);
    if (provider.kind !== "uncensoredtokens") {
      throw new EngineError("Sign-in keys are only available for UncensoredTokens providers.", "unsupported_provider", 400);
    }
    const raw = (await this.secretStore.get(this.utSeedKey(providerId))) ?? "";
    const ent = this.utEntitlementsCache.get(providerId)?.data;
    if (!raw.trim()) {
      return {
        providerId,
        hasKey: false,
        authMethod: ent?.authMethod,
        username: ent?.username ?? provider.accountLabel,
      };
    }
    return {
      providerId,
      hasKey: true,
      masked: maskUtSignInKey(raw),
      key: reveal ? raw.trim() : undefined,
      authMethod: ent?.authMethod ?? "token",
      username: ent?.username ?? provider.accountLabel,
    };
  }

  private async finalizeUtConnect(
    flow: {
      apiBase: string;
      clientLabel: string;
      status: "pending" | "completed" | "failed" | "expired";
      providerId?: string;
      accountId?: string;
      username?: string;
      hasSignInKey?: boolean;
      error?: string;
    },
    apiKey: string,
    signInKey: string | undefined,
    entitlements: UtEntitlements,
  ): Promise<void> {
    let existing = [...this.providers.values()].find(
      (p) => p.kind === "uncensoredtokens" && utApiBase(p.baseUrl) === utApiBase(flow.apiBase),
    );
    const catalogModels = await this.adapterFor(
      existing ?? {
        id: "temp-ut",
        name: "UncensoredTokens",
        kind: "uncensoredtokens",
        preset: "uncensoredtokens",
        baseUrl: utApiBase(flow.apiBase),
        apiKey,
        models: [],
        createdAt: nowIso(),
        updatedAt: nowIso(),
      },
    )
      .listModels()
      .then((res) => annotateModelsWithEntitlements(res.models, entitlements))
      .catch(() => [] as ModelInfo[]);
    const unlockedIds = catalogModels.filter((m) => !m.locked).map((m) => m.id);
    const defaultModel = unlockedIds[0] ?? catalogModels[0]?.id;
    const pickedModels = catalogModels.map((m) => m.id).slice(0, 60);

    if (existing) {
      await this.updateProvider(existing.id, {
        apiKey,
        models: pickedModels.length > 0 ? pickedModels : existing.models,
        defaultModel: unlockedIds.includes(existing.defaultModel ?? "") ? existing.defaultModel : defaultModel,
      });
      const refreshed = this.providers.get(existing.id);
      if (refreshed) {
        refreshed.accountLabel = entitlements.username || entitlements.accountId;
        this.persistProviders();
      }
    } else {
      const created = await this.createProvider({
        name: "UncensoredTokens",
        kind: "uncensoredtokens",
        preset: "uncensoredtokens",
        baseUrl: utApiBase(flow.apiBase),
        apiKey,
        models: pickedModels,
        defaultModel,
      });
      existing = this.providers.get(created.id);
      if (existing) {
        existing.accountLabel = entitlements.username || entitlements.accountId;
        this.persistProviders();
        if (!this.config.defaultProviderId) {
          this.config.defaultProviderId = existing.id;
          if (defaultModel) this.config.defaultModelId = defaultModel;
          this.persistConfig();
        }
      }
    }
    if (existing && signInKey) {
      await this.secretStore.set(this.utSeedKey(existing.id), signInKey);
    }
    if (existing) {
      this.utEntitlementsCache.set(existing.id, { data: entitlements, fetchedAt: Date.now() });
      this.modelCache.set(existing.id, { models: catalogModels, fetchedAt: Date.now() });
      flow.providerId = existing.id;
    }
    flow.accountId = entitlements.accountId;
    flow.username = entitlements.username;
    flow.hasSignInKey = Boolean(signInKey);
    flow.status = "completed";
  }

  async startUtConnect(input: { mode?: "pkce" | "device"; clientLabel?: string; baseUrl?: string } = {}): Promise<UtConnectStartResult> {
    this.assertReady();
    // Prune expired flows and cap pending loopback listeners to prevent DoS (M2).
    const nowMs = Date.now();
    for (const [key, existing] of this.utConnectFlows.entries()) {
      if (nowMs > existing.expiresAtMs + 5 * 60_000) {
        try { existing.server?.stop(true); } catch { void 0; }
        this.utConnectFlows.delete(key);
      }
    }
    const pendingCount = [...this.utConnectFlows.values()].filter((f) => f.status === "pending").length;
    if (pendingCount >= 5) {
      throw new EngineError("Too many active UncensoredTokens connect flows. Finish or wait for one to expire.", "too_many_flows", 429);
    }
    const apiBase = validateAllowedUtApiBase(input.baseUrl ?? DEFAULT_UNCENSOREDTOKENS_BASE_URL);
    const siteOrigin = utSiteOrigin(apiBase);
    const clientLabel = (input.clientLabel ?? "UncensoredCode").trim().slice(0, 64) || "UncensoredCode";
    const mode: "pkce" | "device" = input.mode === "device" ? "device" : "pkce";
    const pkce = await createPkcePair();
    const flowId = crypto.randomUUID();
    const expiresAtMs = Date.now() + 10 * 60_000;

    if (mode === "device") {
      const started = await startUtDeviceCode(apiBase, pkce.challenge, clientLabel);
      this.utConnectFlows.set(flowId, {
        flowId,
        mode: "device",
        apiBase,
        verifier: pkce.verifier,
        state: pkce.state,
        clientLabel,
        deviceCode: started.deviceCode,
        userCode: started.userCode,
        expiresAtMs,
        status: "pending",
        lastPollMs: 0,
      });
      return {
        flowId,
        mode: "device",
        authorizeUrl: started.verificationUri,
        userCode: started.userCode,
        expiresAt: started.expiresAt || new Date(expiresAtMs).toISOString(),
        intervalSec: started.intervalSec || 5,
      };
    }

    const flowState: {
      flowId: string;
      mode: "pkce";
      apiBase: string;
      verifier: string;
      state: string;
      clientLabel: string;
      expiresAtMs: number;
      status: "pending" | "completed" | "failed" | "expired";
      providerId?: string;
      accountId?: string;
      username?: string;
      hasSignInKey?: boolean;
      error?: string;
      server?: { stop: (closeActiveConnections?: boolean) => void };
      lastPollMs: number;
    } = {
      flowId,
      mode: "pkce",
      apiBase,
      verifier: pkce.verifier,
      state: pkce.state,
      clientLabel,
      expiresAtMs,
      status: "pending",
      lastPollMs: 0,
    };

    let handled = false;
    const callbackServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (req) => {
        if (req.method !== "GET") {
          return new Response("Method not allowed", { status: 405 });
        }
        const u = new URL(req.url);
        if (u.pathname !== "/callback") {
          return new Response("Not found", { status: 404 });
        }
        if (handled) {
          return new Response("Authorization already processed.", { status: 409 });
        }
        const cbState = u.searchParams.get("state") ?? "";
        const code = u.searchParams.get("code") ?? "";
        const stateA = Buffer.from(cbState);
        const stateB = Buffer.from(pkce.state);
        if (!code || stateA.length !== stateB.length || !timingSafeEqual(stateA, stateB)) {
          return new Response("Invalid connection callback.", { status: 400 });
        }
        handled = true;
        try {
          const res = await exchangeUtCode(apiBase, code, pkce.verifier);
          if (res.status !== "ok") {
            throw new Error("Authorization is still pending.");
          }
          await this.finalizeUtConnect(flowState, res.data.apiKey, res.data.signInKey, res.data.entitlements);
          queueMicrotask(() => {
            try { callbackServer.stop(true); } catch { void 0; }
            flowState.server = undefined;
          });
          return new Response(
            "<!doctype html><html><body style='font-family:system-ui;padding:40px;text-align:center'><h2>UncensoredCode Connected</h2><p>You can close this tab and return to UncensoredCode.</p></body></html>",
            { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        } catch (err) {
          flowState.status = "failed";
          flowState.error = err instanceof Error ? err.message : "Connection failed.";
          queueMicrotask(() => {
            try { callbackServer.stop(true); } catch { void 0; }
            flowState.server = undefined;
          });
          return new Response("Could not finish connecting UncensoredCode. Please try again.", { status: 400 });
        }
      },
    });
    flowState.server = callbackServer;
    this.utConnectFlows.set(flowId, flowState);
    const expiryTimer = setTimeout(() => {
      if (flowState.status === "pending") flowState.status = "expired";
      if (flowState.server) {
        try { flowState.server.stop(true); } catch { void 0; }
        flowState.server = undefined;
      }
    }, 10 * 60_000);
    if (typeof expiryTimer === "object" && "unref" in expiryTimer) expiryTimer.unref();
    const redirectUri = `http://127.0.0.1:${callbackServer.port}/callback`;
    const authorizeUrl = `${siteOrigin}/#/connect?challenge=${encodeURIComponent(pkce.challenge)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(pkce.state)}&client_label=${encodeURIComponent(clientLabel)}`;
    return {
      flowId,
      mode: "pkce",
      authorizeUrl,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async getUtConnectStatus(flowId: string): Promise<UtConnectStatusResult> {
    this.assertReady();
    const flow = this.utConnectFlows.get(flowId);
    if (!flow) {
      throw new EngineError("Connect flow not found.", "not_found", 404);
    }
    if (flow.status === "pending" && Date.now() > flow.expiresAtMs) {
      flow.status = "expired";
      if (flow.server) {
        try { flow.server.stop(true); } catch { void 0; }
        flow.server = undefined;
      }
    }
    if (flow.mode === "device" && flow.status === "pending" && flow.deviceCode && Date.now() - flow.lastPollMs >= 5_500) {
      flow.lastPollMs = Date.now();
      try {
        const res = await exchangeUtCode(flow.apiBase, flow.deviceCode, flow.verifier);
        if (res.status === "ok") {
          await this.finalizeUtConnect(flow, res.data.apiKey, res.data.signInKey, res.data.entitlements);
        } else if (res.status === "retry") {
          // Back off on HTTP 429 / 5xx instead of killing the device flow (M6).
          flow.lastPollMs = Date.now() + 5_000;
        }
      } catch (err) {
        if (err instanceof TypeError) {
          // Transient offline/network glitch: keep polling.
          flow.lastPollMs = Date.now() + 3_000;
        } else {
          flow.status = "failed";
          flow.error = err instanceof Error ? err.message : "Device connection failed.";
        }
      }
    }
    return {
      flowId: flow.flowId,
      status: flow.status,
      providerId: flow.providerId,
      accountId: flow.accountId,
      username: flow.username,
      hasSignInKey: flow.hasSignInKey,
      error: flow.error,
    };
  }

  private async resolveModelInfo(provider: ProviderConfig, _adapter: ProviderAdapter, modelId: string): Promise<ModelInfo | undefined> {
    let entry = this.modelCache.get(provider.id);
    if (!entry || Date.now() - entry.fetchedAt > MODEL_CACHE_TTL_MS) {
      try {
        const result = await this.listProviderModels(provider.id);
        entry = { models: result.models, fetchedAt: Date.now() };
      } catch {
        if (!entry) entry = { models: [], fetchedAt: Date.now() };
      }
    }
    return entry.models.find((model) => model.id === modelId);
  }

  private toSummary(session: SessionRecord): SessionSummary {
    const summary: SessionSummary = {
      id: session.id,
      title: session.title,
      workspace: session.workspace,
      mode: session.mode,
      status: session.status,
      providerId: session.providerId,
      modelId: session.modelId,
      thinkingLevel: session.thinkingLevel,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      usage: deepClone(session.usage),
      contextTokens: session.contextTokens ?? 0,
      messageCount: session.messages.length,
      subagents: session.subagents.map((record) => this.toSubagentSummary(record)),
      access: session.access,
      approvedTools: [...session.approvedTools],
      outsideDirectories: [...(session.outsideDirectories ?? [])],
    };
    if (session.plan) summary.plan = deepClone(session.plan);
    if (session.swarm) summary.swarm = deepClone(session.swarm);
    if (session.lastError) summary.lastError = session.lastError;
    return summary;
  }

  private toSubagentSummary(record: SubagentRecord): SubagentSummary {
    const summary: SubagentSummary = {
      id: record.id,
      title: record.title,
      task: record.task,
      access: record.access,
      status: record.status,
      createdAt: record.createdAt,
    };
    if (record.toolCallId) summary.toolCallId = record.toolCallId;
    if (record.activity) summary.activity = record.activity;
    if (record.summary !== undefined) summary.summary = record.summary;
    if (record.error !== undefined) summary.error = record.error;
    if (record.usage) summary.usage = deepClone(record.usage);
    if (record.startedAt) summary.startedAt = record.startedAt;
    if (record.finishedAt) summary.finishedAt = record.finishedAt;
    return summary;
  }

  private toSubagentDetail(record: SubagentRecord): SubagentDetail {
    return { ...this.toSubagentSummary(record), messages: deepClone(record.messages) };
  }

  private toSession(session: SessionRecord): Session {
    const summary = this.toSummary(session);
    return {
      ...summary,
      messages: deepClone(session.messages),
      planHistory: deepClone(session.planHistory ?? []),
      compactions: deepClone(session.compactions),
      checkpoints: deepClone(session.checkpoints),
      pinnedFacts: [...session.pinnedFacts],
      enabledSkills: [...(session.enabledSkills ?? [])],
      undoneCount: session.undone.length,
      queue: deepClone(session.queue),
    };
  }

  private withSessionSkills(session: SessionRecord, prompt: string): string {
    const block = buildSkillsPrompt(loadEnabledSkills(this.home, session.workspace, session.enabledSkills));
    return block ? `${prompt}\n\n${block}` : prompt;
  }

  listSkills(workspace?: string): SkillsResponse {
    this.assertReady();
    const resolvedWorkspace = workspace?.trim() ? path.resolve(expandHome(workspace.trim())) : undefined;
    const roots = skillRoots(this.home, resolvedWorkspace);
    const skills: SkillInfo[] = listSkillRecords(this.home, resolvedWorkspace).map((skill) => ({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      scope: skill.scope,
      path: skill.path,
    }));
    return {
      skills,
      userDir: roots.userDir,
      ...(roots.projectDir ? { projectDir: roots.projectDir } : {}),
    };
  }

  createSkill(input: CreateSkillInput): SkillInfo {
    this.assertReady();
    const validated = parseInput(createSkillSchema, input, "skill");
    const scope = validated.scope === "project" ? "project" : "user";
    const workspace = validated.workspace?.trim() ? path.resolve(expandHome(validated.workspace.trim())) : undefined;
    if (scope === "project" && !workspace) throw new EngineError("A workspace is required to create a project skill.", "invalid_workspace", 400);
    let record: SkillRecord;
    try {
      record = createSkillRecordFromContent(this.home, workspace, {
        ...(validated.name !== undefined ? { name: validated.name } : {}),
        ...(validated.description !== undefined ? { description: validated.description } : {}),
        ...(validated.instructions !== undefined ? { instructions: validated.instructions } : {}),
        ...(validated.content !== undefined ? { content: validated.content } : {}),
        scope,
      });
    } catch (err) {
      const message = errorMessage(err);
      throw new EngineError(message, message.includes("already exists") ? "skill_exists" : "invalid_input", message.includes("already exists") ? 409 : 400);
    }
    return { id: record.id, name: record.name, description: record.description, scope: record.scope, path: record.path };
  }

  private emitSessionUpdated(session: SessionRecord, runId?: string): void {
    this.emit({ type: "session.updated", sessionId: session.id, runId, session: this.toSummary(session) });
  }

  private save(session: SessionRecord): void {
    this.store.save(session);
  }

  private requireSession(id: string): SessionRecord {
    const session = this.sessions.get(id);
    if (!session) throw new EngineError(`Session not found: ${id}`, "session_not_found", 404);
    return session;
  }

  listSessions(): SessionSummary[] {
    this.assertReady();
    return [...this.sessions.values()]
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      .map((session) => this.toSummary(session));
  }

  getSession(id: string): Session {
    this.assertReady();
    return this.toSession(this.requireSession(id));
  }

  listDirectories(inputPath?: string): DirectoryListing {
    this.assertReady();
    const home = os.homedir();
    const target = inputPath?.trim() ? path.resolve(expandHome(inputPath.trim())) : home;
    let stats;
    try {
      stats = statSync(target);
    } catch (err) {
      throw new EngineError(`Folder not found: ${target} (${errorMessage(err)})`, "directory_not_found", 404);
    }
    if (!stats.isDirectory()) throw new EngineError(`Not a folder: ${target}`, "not_a_directory", 400);
    let entries;
    try {
      entries = readdirSync(target, { withFileTypes: true });
    } catch (err) {
      throw new EngineError(`Cannot read folder ${target}: ${errorMessage(err)}`, "directory_unreadable", 400);
    }
    const directories = entries
      .filter((entry) => {
        if (entry.isDirectory()) return true;
        if (!entry.isSymbolicLink()) return false;
        try {
          return statSync(path.join(target, entry.name)).isDirectory();
        } catch {
          return false;
        }
      })
      .map((entry) => ({ name: entry.name, path: path.join(target, entry.name) }))
      .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
    const parent = path.dirname(target) !== target ? path.dirname(target) : undefined;
    const roots: string[] = [];
    if (process.platform === "win32") {
      for (let code = 65; code <= 90; code++) {
        const drive = `${String.fromCharCode(code)}:\\`;
        if (existsSync(drive)) roots.push(drive);
      }
    } else {
      roots.push("/");
    }
    return {
      path: target,
      ...(parent ? { parent } : {}),
      home,
      roots,
      directories,
    };
  }

  async createSession(input: CreateSessionInput = {}): Promise<Session> {
    this.assertReady();
    const validated = parseInput(createSessionSchema, input, "session");
    const workspaceInput = validated.workspace && validated.workspace.trim() ? validated.workspace.trim() : process.cwd();
    const workspace = path.resolve(expandHome(workspaceInput));
    try {
      mkdirSync(workspace, { recursive: true });
      if (!existsSync(workspace)) throw new Error("directory was not created");
    } catch (err) {
      throw new EngineError(`Workspace path is not usable: ${workspace} (${errorMessage(err)})`, "invalid_workspace", 400);
    }
    let provider: ProviderConfig | undefined;
    if (validated.providerId) provider = this.requireProvider(validated.providerId);
    else if (this.config.defaultProviderId && this.providers.has(this.config.defaultProviderId)) provider = this.providers.get(this.config.defaultProviderId);
    else provider = [...this.providers.values()][0];
    if (!provider) {
      throw new EngineError("No providers are configured. Add a provider before creating a session.", "no_providers", 400);
    }
    let modelId = validated.modelId?.trim() ?? "";
    if (!modelId) {
      if (provider.id === this.config.defaultProviderId && this.config.defaultModelId) modelId = this.config.defaultModelId;
      else if (provider.defaultModel) modelId = provider.defaultModel;
      else if (provider.models.length > 0) modelId = provider.models[0];
    }
    if (!modelId) {
      try {
        const list = await this.adapterFor(provider).listModels();
        this.modelCache.set(provider.id, { models: list.models, fetchedAt: Date.now() });
        modelId = list.models[0]?.id ?? "";
      } catch {
        modelId = "";
      }
    }
    if (!modelId) {
      throw new EngineError(`Provider "${provider.name}" has no model selected and no models could be listed. Specify modelId explicitly.`, "no_model", 400);
    }
    const now = nowIso();
    const record: SessionRecord = {
      id: newId("ses"),
      title: validated.title?.trim() || DEFAULT_TITLE,
      workspace,
      mode: validated.mode ?? "build",
      status: "idle",
      providerId: provider.id,
      modelId,
      thinkingLevel: validated.thinkingLevel ?? DEFAULT_THINKING_LEVEL,
      createdAt: now,
      updatedAt: now,
      messages: [],
      usage: zeroUsage(),
      contextTokens: 0,
      compactions: [],
      checkpoints: [],
      pinnedFacts: [],
      enabledSkills: [],
      subagents: [],
      queue: [],
      access: "full",
      approvedTools: [],
      outsideDirectories: [],
      compactedUpTo: 0,
      undone: [],
    };
    this.sessions.set(record.id, record);
    this.save(record);
    this.emit({ type: "session.created", sessionId: record.id, session: this.toSummary(record) });
    return this.toSession(record);
  }

  async updateSession(id: string, input: UpdateSessionInput): Promise<Session> {
    this.assertReady();
    const session = this.requireSession(id);
    const validated = parseInput(updateSessionSchema, input, "session update");
    const activeRun = this.runs.get(id);
    const accessKeys = new Set(["access", "approvedTools", "outsideDirectories", "thinkingLevel"]);
    const touchesOtherFields = Object.entries(input as Record<string, unknown>).some(([key, value]) => value !== undefined && !accessKeys.has(key));
    if (activeRun && touchesOtherFields) throw new EngineError("Cannot update a session while it is running.", "session_busy", 409);
    if (validated.title !== undefined) session.title = validated.title.trim() || session.title;
    if (validated.providerId !== undefined && validated.providerId !== session.providerId) {
      const provider = this.requireProvider(validated.providerId);
      session.providerId = provider.id;
      if (validated.modelId === undefined) {
        const nextModel = provider.defaultModel ?? provider.models[0];
        if (nextModel) session.modelId = nextModel;
      }
    }
    if (validated.modelId !== undefined) session.modelId = validated.modelId.trim() || session.modelId;
    if (validated.mode !== undefined) session.mode = validated.mode;
    if (validated.thinkingLevel !== undefined) session.thinkingLevel = validated.thinkingLevel;
    if (validated.pinnedFacts !== undefined) session.pinnedFacts = dedupeStrings(validated.pinnedFacts);
    if (validated.enabledSkills !== undefined) session.enabledSkills = dedupeStrings(validated.enabledSkills);
    if (validated.access !== undefined) session.access = validated.access;
    if (validated.approvedTools !== undefined) session.approvedTools = [...new Set(validated.approvedTools)];
    if (validated.outsideDirectories !== undefined) {
      const normalized: string[] = [];
      for (const directory of validated.outsideDirectories) {
        const resolved = path.resolve(directory.trim());
        if (resolved && !normalized.includes(resolved)) normalized.push(resolved);
      }
      session.outsideDirectories = normalized;
    }
    if (activeRun) {
      // Access changes apply to the in-flight run immediately.
      activeRun.approvedTools.clear();
      for (const tool of session.approvedTools) activeRun.approvedTools.add(tool);
    }
    if (!activeRun) {
      if (session.status === "waiting") session.status = "idle";
      if (validated.mode !== undefined) session.contextTokens = this.estimateSessionContext(session);
    }
    session.updatedAt = nowIso();
    this.save(session);
    if (validated.access === "full") {
      const pending = [...this.approvals.values()].filter((entry) => entry.approval.sessionId === id).map((entry) => entry.approval.id);
      for (const approvalId of pending) await this.resolveApproval(approvalId, "allow_once");
    }
    this.emitSessionUpdated(session);
    return this.toSession(session);
  }

  private userMessageIndex(session: SessionRecord, messageId: string): number {
    const index = session.messages.findIndex((message) => message.id === messageId);
    if (index === -1) throw new EngineError(`Message not found: ${messageId}`, "message_not_found", 404);
    if (session.messages[index].role !== "user") {
      throw new EngineError("Only user messages can be edited or retracted.", "invalid_message", 400);
    }
    return index;
  }

  private parseTaskUpdateCall(call: ToolCall): { taskId: string; status: TaskStatus; notes?: string } | undefined {
    if (call.name !== "update_task") return undefined;
    let raw: unknown;
    try {
      raw = JSON.parse(call.arguments);
    } catch {
      return undefined;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const args = raw as Record<string, unknown>;
    const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
    const status = args.status;
    if (!taskId || (status !== "pending" && status !== "in_progress" && status !== "done" && status !== "blocked" && status !== "cancelled")) return undefined;
    const notes = typeof args.notes === "string" && args.notes.trim() ? args.notes.trim() : undefined;
    return { taskId, status, ...(notes ? { notes } : {}) };
  }

  private replayPlanTasks(plan: Plan, messages: Message[]): Plan {
    const next = deepClone(plan);
    for (const task of next.tasks) {
      task.status = "pending";
      delete task.notes;
    }
    let updatedAt = next.createdAt;
    const planStart = Date.parse(next.createdAt);
    const results = new Map<string, Message>();
    for (const message of messages) {
      if (message.role === "tool" && message.toolCallId) results.set(message.toolCallId, message);
    }
    for (const message of messages) {
      if (message.role !== "assistant" || !message.toolCalls?.length) continue;
      if (Number.isFinite(planStart)) {
        const stamp = Date.parse(message.createdAt);
        if (Number.isFinite(stamp) && stamp < planStart) continue;
      }
      for (const call of message.toolCalls) {
        const parsed = this.parseTaskUpdateCall(call);
        if (!parsed) continue;
        const result = results.get(call.id);
        if (!result || result.isError || result.interrupted === "cancelled" || !result.content.startsWith("Task ")) continue;
        const task = next.tasks.find((item) => item.id === parsed.taskId);
        if (!task) continue;
        task.status = parsed.status;
        if (parsed.notes !== undefined) task.notes = parsed.notes;
        updatedAt = result.createdAt || message.createdAt || updatedAt;
      }
    }
    next.updatedAt = updatedAt;
    return next;
  }

  private rewindPlans(session: SessionRecord, cutoffIso?: string): void {
    const cutoff = Date.parse(cutoffIso ?? "");
    const atOrAfter = (iso?: string) => {
      if (!Number.isFinite(cutoff)) return true;
      const stamp = Date.parse(iso ?? "");
      return !Number.isFinite(stamp) || stamp >= cutoff;
    };
    const kept: Plan[] = [];
    let restored: Plan | undefined;
    for (const item of session.planHistory ?? []) {
      if (atOrAfter(item.createdAt)) continue;
      if (atOrAfter(item.updatedAt)) {
        restored = item;
        continue;
      }
      kept.push(item);
    }
    if (kept.length > 0) session.planHistory = kept;
    else delete session.planHistory;
    if (session.plan) {
      if (atOrAfter(session.plan.createdAt)) session.plan = undefined;
      else session.plan = this.replayPlanTasks(session.plan, session.messages);
    }
    if (!session.plan && restored) {
      const replayed = this.replayPlanTasks(restored, session.messages);
      if (isPlanComplete(replayed)) session.planHistory = appendPlanHistory(session.planHistory, replayed);
      else session.plan = replayed;
    }
  }

  private rewindSessionTo(session: SessionRecord, index: number): void {
    const target = session.messages[index];
    const removed = session.messages.slice(index);
    const targetTime = Date.parse(target.createdAt);
    const hasTime = Number.isFinite(targetTime);
    const createdAtOrLater = (iso?: string) => {
      if (!hasTime) return true;
      const stamp = Date.parse(iso ?? "");
      return !Number.isFinite(stamp) || stamp >= targetTime;
    };
    let removedUsage: Usage | undefined;
    for (const message of removed) {
      if (message.role === "assistant" && message.usage) removedUsage = addUsageTotals(removedUsage, message.usage);
    }
    for (const record of session.subagents) {
      if (createdAtOrLater(record.createdAt) && record.usage) removedUsage = addUsageTotals(removedUsage, record.usage);
    }
    if (removedUsage) {
      session.usage.inputTokens = Math.max(0, session.usage.inputTokens - removedUsage.inputTokens);
      session.usage.outputTokens = Math.max(0, session.usage.outputTokens - removedUsage.outputTokens);
      session.usage.totalTokens = Math.max(0, session.usage.totalTokens - removedUsage.totalTokens);
      if (session.usage.costUsd !== undefined || removedUsage.costUsd !== undefined) {
        session.usage.costUsd = Math.max(0, (session.usage.costUsd ?? 0) - (removedUsage.costUsd ?? 0));
      }
      if (session.usage.reasoningTokens !== undefined) {
        session.usage.reasoningTokens = Math.max(0, session.usage.reasoningTokens - (removedUsage.reasoningTokens ?? 0));
      }
      if (session.usage.cachedInputTokens !== undefined) {
        session.usage.cachedInputTokens = Math.max(0, session.usage.cachedInputTokens - (removedUsage.cachedInputTokens ?? 0));
      }
    }
    session.messages = session.messages.slice(0, index);
    session.compactedUpTo = Math.min(session.compactedUpTo, session.messages.length);
    session.compactions = hasTime ? session.compactions.filter((record) => !createdAtOrLater(record.createdAt)) : [];
    session.checkpoints = session.checkpoints.filter((checkpoint) => checkpoint.messageIndex < index);
    session.undone = [];
    session.lastError = undefined;
    this.rewindPlans(session, target.createdAt);
    if (session.swarm && createdAtOrLater(session.swarm.startedAt)) session.swarm = undefined;
    session.subagents = session.subagents.filter((record) => !createdAtOrLater(record.createdAt));
    const targetTitle = this.deriveTitle(target.content) || (target.images?.length ? "Shared image" : "");
    if (index === 0 && session.title === targetTitle) session.title = DEFAULT_TITLE;
    session.contextTokens = this.estimateSessionContext(session);
  }

  async retractMessage(sessionId: string, input: { messageId: string }): Promise<RetractMessageResponse> {
    this.assertReady();
    const validated = parseInput(retractMessageSchema, input, "message retraction");
    const session = this.requireSession(sessionId);
    if (this.runs.has(sessionId)) {
      throw new EngineError("Cannot retract a message while the session is running.", "session_busy", 409);
    }
    const index = this.userMessageIndex(session, validated.messageId);
    this.rewindSessionTo(session, index);
    session.status = this.statusAfterHistoryChange();
    session.updatedAt = nowIso();
    this.save(session);
    const snapshot = this.toSession(session);
    this.emit({ type: "session.rewound", sessionId, session: deepClone(snapshot) });
    return { session: snapshot };
  }

  async editMessage(sessionId: string, input: { messageId: string; text: string }): Promise<EditMessageResponse> {
    this.assertReady();
    const validated = parseInput(editMessageSchema, input, "message edit");
    if (!validated.text.trim()) throw new EngineError("Message text must not be empty.", "invalid_input", 400);
    const session = this.requireSession(sessionId);
    if (this.runs.has(sessionId)) {
      throw new EngineError("Cannot edit a message while the session is running.", "session_busy", 409);
    }
    const index = this.userMessageIndex(session, validated.messageId);
    const original = session.messages[index];
    const images = original.images?.length ? deepClone(original.images) : undefined;
    this.rewindSessionTo(session, index);
    session.status = this.statusAfterHistoryChange();
    session.updatedAt = nowIso();
    this.save(session);
    this.emit({ type: "session.rewound", sessionId, session: deepClone(this.toSession(session)) });
    const started = await this.startAgentRun(session, {
      text: validated.text,
      images,
      mode: session.mode === "plan" ? "plan" : "build",
      autoApprove: false,
    });
    return { session: this.toSession(session), runId: started.runId };
  }

  async deleteSession(id: string): Promise<void> {
    this.assertReady();
    const session = this.requireSession(id);
    const run = this.runs.get(id);
    if (run) {
      this.cancelRun(run);
      await Promise.race([run.done.catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, 5000))]);
    }
    for (const agent of session.subagents) this.disposeShell(`subagent:${agent.id}`);
    for (const worker of session.swarm?.workers ?? []) this.disposeShell(`swarm:${worker.id}`);
    this.disposeShell(`session:${id}`);
    this.jobs.disposeOwner(id);
    this.sessions.delete(id);
    this.store.delete(id);
    forceRemoveDir(checkpointRepoDir(this.home, id));
    this.emit({ type: "session.deleted", sessionId: id });
  }

  private isDefaultTitle(title: string): boolean {
    return !title || title === DEFAULT_TITLE;
  }

  private validateImages(images: MessageImage[] | undefined): MessageImage[] | undefined {
    if (!images || images.length === 0) return undefined;
    if (images.length > MAX_MESSAGE_IMAGES) throw new EngineError(`A message can include at most ${MAX_MESSAGE_IMAGES} images.`, "invalid_image", 400);
    const validated: MessageImage[] = [];
    for (const image of images) {
      if (!(MESSAGE_IMAGE_MIME_TYPES as readonly string[]).includes(image.mimeType)) {
        throw new EngineError(`Image "${image.name}" has an unsupported image type.`, "invalid_image", 400);
      }
      const data = typeof image.data === "string" ? image.data.replace(/\s+/g, "") : "";
      const decodedLength = base64DecodedLength(data);
      if (decodedLength <= 0 || decodedLength > MAX_MESSAGE_IMAGE_BYTES) {
        throw new EngineError(`Image "${image.name}" must be valid base64 and no larger than 5 MB.`, "invalid_image", 400);
      }
      const bytes = Buffer.from(data, "base64");
      if (bytes.length > MAX_MESSAGE_IMAGE_BYTES || !matchesImageSignature(bytes, image.mimeType)) {
        throw new EngineError(`Image "${image.name}" is not a valid ${image.mimeType} file.`, "invalid_image", 400);
      }
      validated.push({ ...image, data, size: bytes.length });
    }
    return validated;
  }

  private deriveTitle(text: string): string {
    const firstLine = text
      .split(/\r?\n/)
      .map((line) => line.replace(/^[#>\-*\s]+/, "").trim())
      .find((line) => line.length > 0);
    if (!firstLine) return "";
    return truncateText(firstLine.replace(/\s+/g, " "), 60);
  }

  private async createCheckpoint(session: SessionRecord, run: RunContext, messageIndex: number, label: string): Promise<Checkpoint | undefined> {
    const cleanLabel = describeCheckpoint(this.deriveTitle(label));
    const snapshot = await snapshotWorkspace(this.home, session.id, session.workspace, cleanLabel);
    if (!snapshot.ok) {
      this.emitNotice(session.id, "warning", `Checkpoints are unavailable for this run (${snapshot.error}). Undo will not be possible.`, run.runId);
      return undefined;
    }
    const checkpoint: Checkpoint = {
      id: newId("ckpt"),
      runId: run.runId,
      label: cleanLabel,
      beforeSha: snapshot.sha,
      messageIndex,
      createdAt: nowIso(),
    };
    session.checkpoints.push(checkpoint);
    return checkpoint;
  }

  async sendMessage(sessionId: string, input: SendMessageInput): Promise<SendMessageResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const validated = parseInput(sendMessageSchema, input, "message");
    const images = this.validateImages(validated.images);
    if (!hasMessageContent(validated.text, images)) throw new EngineError("Message text or at least one image is required.", "invalid_input", 400);
    if (this.runs.has(sessionId)) {
      throw new EngineError("This session already has an active run. Wait for it to finish or cancel it first.", "session_busy", 409);
    }
    return this.startAgentRun(session, { text: validated.text, images, mode: validated.mode, autoApprove: validated.autoApprove === true });
  }

  private emitQueue(session: SessionRecord, runId?: string): void {
    this.emit({ type: "queue.updated", sessionId: session.id, runId, queue: deepClone(session.queue) });
  }

  private queueBlocked(session: SessionRecord): boolean {
    return session.status === "waiting";
  }

  private pruneQueue(session: SessionRecord): void {
    const finished = session.queue.filter((item) => item.status !== "queued" && item.status !== "sending");
    const overflow = finished.length - 30;
    if (overflow <= 0) return;
    const drop = new Set(finished.slice(0, overflow).map((item) => item.id));
    session.queue = session.queue.filter((item) => !drop.has(item.id));
  }

  async enqueueMessage(sessionId: string, input: EnqueueMessageInput): Promise<EnqueueMessageResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const validated = parseInput(enqueueMessageSchema, input, "queued message");
    const images = this.validateImages(validated.images);
    if (!hasMessageContent(validated.text, images)) throw new EngineError("Message text or at least one image is required.", "invalid_input", 400);
    const mode = validated.mode ?? (session.mode === "plan" ? "plan" : session.mode === "swarm" ? "swarm" : "build");
    if (mode === "swarm" && images) throw new EngineError("Swarm mode does not support images.", "invalid_input", 400);
    const item: SessionQueueItem = {
      id: newId("q"),
      text: validated.text,
      ...(images ? { images } : {}),
      mode,
      autoApprove: validated.autoApprove === true,
      status: "queued",
      createdAt: nowIso(),
    };
    session.queue.push(item);
    this.pruneQueue(session);
    session.updatedAt = nowIso();
    this.save(session);
    this.emitQueue(session);
    const snapshot = deepClone(item);
    if (!this.runs.has(sessionId) && !this.queueBlocked(session)) void this.dispatchQueue(sessionId);
    return { item: snapshot };
  }

  async removeQueueItem(sessionId: string, itemId: string): Promise<void> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const index = session.queue.findIndex((item) => item.id === itemId);
    if (index === -1) throw new EngineError(`Queued message not found: ${itemId}`, "queue_item_not_found", 404);
    if (session.queue[index].status === "sending") {
      throw new EngineError("This message is already being sent and can no longer be removed from the queue.", "queue_item_sending", 409);
    }
    session.queue.splice(index, 1);
    session.updatedAt = nowIso();
    this.save(session);
    this.emitQueue(session);
  }

  clearQueue(sessionId: string, input: ClearQueueInput = {}): SessionQueueItem[] {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const validated = parseInput(clearQueueSchema, input, "queue clear");
    if (validated.scope === "all") {
      if (session.queue.some((item) => item.status === "sending")) {
        throw new EngineError("A queued message is being sent right now. Try again in a moment.", "queue_item_sending", 409);
      }
      session.queue = [];
    } else {
      session.queue = session.queue.filter((item) => item.status === "queued" || item.status === "sending");
    }
    session.updatedAt = nowIso();
    this.save(session);
    this.emitQueue(session);
    return deepClone(session.queue);
  }

  async retryQueueItem(sessionId: string, itemId: string): Promise<EnqueueMessageResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const index = session.queue.findIndex((item) => item.id === itemId);
    if (index === -1) throw new EngineError(`Queued message not found: ${itemId}`, "queue_item_not_found", 404);
    const previous = session.queue[index];
    if (previous.status !== "failed" && previous.status !== "cancelled") {
      throw new EngineError("Only failed or cancelled messages can be retried.", "queue_item_not_retryable", 409);
    }
    session.queue.splice(index, 1);
    const item: SessionQueueItem = {
      id: newId("q"),
      text: previous.text,
      ...(previous.images?.length ? { images: deepClone(previous.images) } : {}),
      mode: previous.mode,
      autoApprove: previous.autoApprove,
      status: "queued",
      createdAt: nowIso(),
    };
    session.queue.push(item);
    this.pruneQueue(session);
    session.updatedAt = nowIso();
    this.save(session);
    this.emitQueue(session);
    const snapshot = deepClone(item);
    if (!this.runs.has(sessionId) && !this.queueBlocked(session)) void this.dispatchQueue(sessionId);
    return { item: snapshot };
  }

  async resumeQueue(sessionId: string): Promise<void> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    if (this.runs.has(sessionId) || this.queueDraining.has(sessionId)) throw new EngineError("This session already has an active run.", "session_busy", 409);
    if (this.queueBlocked(session)) throw new EngineError("Resolve the pending approval or plan before resuming the queue.", "session_waiting", 409);
    await this.dispatchQueue(sessionId);
  }

  private async dispatchQueue(sessionId: string): Promise<void> {
    if (this.closed || this.queueDraining.has(sessionId)) return;
    this.queueDraining.add(sessionId);
    try {
      while (!this.closed) {
        await Promise.resolve();
        if (this.closed) break;
        const session = this.sessions.get(sessionId);
        if (!session || this.runs.has(sessionId) || this.queueBlocked(session)) break;
        const item = session.queue.find((candidate) => candidate.status === "queued");
        if (!item) break;
        item.status = "sending";
        item.startedAt = nowIso();
        delete item.error;
        this.save(session);
        this.emitQueue(session);
        let runId: string;
        try {
          const started =
            item.mode === "swarm"
              ? await this.runSwarm(sessionId, { goal: item.text })
              : await this.startAgentRun(session, {
                  text: item.text,
                  images: item.images,
                  mode: item.mode === "plan" ? "plan" : "build",
                  autoApprove: item.autoApprove,
                });
          runId = started.runId;
        } catch (err) {
          if (this.closed) return;
          if (item.status === "sending") {
            item.status = "failed";
            item.error = errorMessage(err);
            item.finishedAt = nowIso();
            session.updatedAt = nowIso();
            this.save(session);
            this.emitQueue(session);
          }
          continue;
        }
        if (this.closed) return;
        if (item.status !== "sending") {
          const active = this.runs.get(sessionId);
          if (active) this.cancelRun(active);
          break;
        }
        item.status = "sent";
        item.runId = runId;
        item.sentAt = nowIso();
        item.finishedAt = item.sentAt;
        session.updatedAt = nowIso();
        this.save(session);
        this.emitQueue(session, runId);
        if (this.runs.has(sessionId)) break;
      }
    } finally {
      this.queueDraining.delete(sessionId);
      const session = this.sessions.get(sessionId);
      if (!this.closed && session && !this.runs.has(sessionId) && !this.queueBlocked(session) && session.queue.some((item) => item.status === "queued")) {
        queueMicrotask(() => {
          void this.dispatchQueue(sessionId);
        });
      }
    }
  }

  private createRunDone(run: RunContext): void {
    run.done = new Promise<void>((resolve) => {
      run.resolveDone = resolve;
    });
  }

  private resolveRunDone(run: RunContext): void {
    const resolve = run.resolveDone;
    run.resolveDone = undefined;
    resolve?.();
  }

  private async startAgentRun(session: SessionRecord, options: AgentStartOptions): Promise<SendMessageResponse> {
    const mode: "build" | "plan" = options.mode ?? (session.mode === "plan" ? "plan" : "build");
    const images = this.validateImages(options.images);
    const runId = newId("run");
    const run: RunContext = {
      runId,
      sessionId: session.id,
      kind: "agent",
      mode,
      autoApprove: options.autoApprove,
      abort: new AbortController(),
      cancelled: false,
      finished: false,
      approvedTools: new Set<string>(session.approvedTools),
      pendingApprovals: new Map<string, ApprovalEntry>(),
      done: Promise.resolve(),
      verificationDirty: false,
      verificationPassed: false,
      verificationFailures: 0,
    };
    this.createRunDone(run);
    this.runs.set(session.id, run);
    this.runStartedMs.set(runId, Date.now());
    this.runUsage.delete(runId);
    const messageIndex = session.messages.length;
    try {
      const checkpoint = await this.createCheckpoint(session, run, messageIndex, options.text);
      if (run.cancelled || run.abort.signal.aborted || this.sessions.get(session.id) !== session) {
        throw new EngineError("Run cancelled before it started.", "cancelled", 409);
      }
      if (checkpoint) run.checkpoint = checkpoint;
      session.mode = mode;
      if (this.isDefaultTitle(session.title)) {
        const title = this.deriveTitle(options.text) || (images ? "Shared image" : "");
        if (title) session.title = title;
      }
      if (session.undone.length > 0) session.undone = [];
      const userMessage: Message = {
        id: newId("msg"),
        role: "user",
        content: options.text,
        ...(images ? { images: deepClone(images) } : {}),
        createdAt: nowIso(),
      };
      session.messages.push(userMessage);
      session.status = "running";
      session.lastError = undefined;
      session.updatedAt = nowIso();
      this.save(session);
      this.emitSessionUpdated(session, run.runId);
    } catch (err) {
      if (this.runs.get(session.id) === run) this.runs.delete(session.id);
      this.resolveRunDone(run);
      throw err;
    }
    void this.executeRun(run, session, options.text).finally(() => this.resolveRunDone(run));
    return { sessionId: session.id, runId };
  }

  private buildContext(session: SessionRecord): { messages: ChatMessage[]; tools: ChatTool[] } {
    const mode: "build" | "plan" = session.mode === "plan" ? "plan" : "build";
    const tools = toolDefinitionsForMode(mode);
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: this.withSessionSkills(session, buildSystemPrompt(mode, session.workspace, session.plan, mode === "plan" ? this.stepLimits.plan : undefined)),
      },
    ];
    const hasCompaction = session.compactedUpTo > 0 && session.compactions.length > 0;
    if (hasCompaction) {
      const summary = session.compactions[session.compactions.length - 1].summary;
      messages.push({ role: "user", content: buildCompactionHandoff(summary, session.pinnedFacts, session.plan) });
    } else if (session.pinnedFacts.length > 0) {
      messages.push({ role: "user", content: buildPinnedFactsMessage(session.pinnedFacts) });
    }
    const start = hasCompaction ? Math.min(session.compactedUpTo, session.messages.length) : 0;
    messages.push(...this.sanitizeHistory(session.messages.slice(start)));
    return { messages, tools };
  }

  private sanitizeHistory(messages: Message[]): ChatMessage[] {
    const out: ChatMessage[] = [];
    let pending: ToolCall[] = [];
    const flushPending = () => {
      for (const call of pending) {
        out.push({
          role: "tool",
          content: "[Tool result unavailable: the run was interrupted before this tool call completed.]",
          toolCallId: call.id,
          toolName: call.name,
        });
      }
      pending = [];
    };
    for (const message of messages) {
      if (message.role === "tool") {
        if (pending.length === 0) continue;
        const index = pending.findIndex((call) => call.id === message.toolCallId);
        if (index === -1) continue;
        const toolMessage: ChatMessage = {
          role: "tool",
          content: message.content ?? "",
          toolCallId: message.toolCallId,
          toolName: message.toolName,
        };
        if (message.isError) toolMessage.isError = true;
        out.push(toolMessage);
        pending.splice(index, 1);
        continue;
      }
      flushPending();
      if (message.role === "user") {
        const user: ChatMessage = { role: "user", content: message.content ?? "" };
        if (message.images?.length) user.images = deepClone(message.images);
        out.push(user);
      } else if (message.role === "assistant") {
        const calls = message.toolCalls && message.toolCalls.length > 0 ? message.toolCalls : undefined;
        const content = message.content ?? "";
        if (!calls && !content) continue;
        const assistant: ChatMessage = { role: "assistant", content };
        if (calls) {
          assistant.toolCalls = calls;
          pending = [...calls];
        }
        out.push(assistant);
      }
    }
    flushPending();
    return out;
  }

  private buildMessagesFromHistory(systemPrompt: string, history: Message[]): ChatMessage[] {
    return [{ role: "system", content: systemPrompt }, ...this.sanitizeHistory(history)];
  }

  private isCompactionEligible(session: SessionRecord): boolean {
    if (session.messages.length >= 6) return true;
    let userTurns = 0;
    for (const message of session.messages) if (message.role === "user") userTurns += 1;
    return userTurns > 2;
  }

  private addUsage(session: SessionRecord, delta: Usage, runId?: string): Usage {
    session.usage = addUsageTotals(session.usage, delta);
    if (runId) this.runUsage.set(runId, addUsageTotals(this.runUsage.get(runId), delta));
    this.emit({ type: "usage.updated", sessionId: session.id, runId, usage: deepClone(session.usage) });
    return session.usage;
  }

  private buildRunStats(run: RunContext): RunStats {
    const startedMs = this.runStartedMs.get(run.runId) ?? Date.now();
    const finishedMs = Date.now();
    const durationMs = Math.max(0, finishedMs - startedMs);
    const usage = normalizeUsage(this.runUsage.get(run.runId));
    const stats: RunStats = {
      startedAt: new Date(startedMs).toISOString(),
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      tokensPerSecond: durationMs > 0 ? Math.round((usage.totalTokens / (durationMs / 1000)) * 10) / 10 : 0,
    };
    if (usage.reasoningTokens !== undefined) stats.reasoningTokens = usage.reasoningTokens;
    if (usage.cachedInputTokens !== undefined) stats.cachedInputTokens = usage.cachedInputTokens;
    return stats;
  }

  private lastRunAssistant(session: SessionRecord, fromIndex: number): Message | undefined {
    for (let index = session.messages.length - 1; index >= fromIndex; index--) {
      const message = session.messages[index];
      if (message.role === "assistant") return message;
    }
    return undefined;
  }

  private clearRunAccounting(runId: string): void {
    this.runUsage.delete(runId);
    this.runStartedMs.delete(runId);
  }

  private finalizeStepUsage(
    usage: Usage,
    providerMeta: ProviderMeta | undefined,
    modelInfo: ModelInfo | undefined,
    record?: { provider: ProviderConfig; sessionId?: string; runId?: string; model: string; eventKey: string },
  ): Usage {
    const finalized = normalizeUsage(usage);
    if (record?.provider.kind === "openai-chatgpt") {
      finalized.costUsd = 0;
      this.recordPlanUsage(record.provider, finalized, {
        sessionId: record.sessionId,
        runId: record.runId,
        model: record.model,
        eventKey: record.eventKey,
        providerMeta,
      });
    } else if (providerMeta?.billedCostUsd !== undefined) finalized.costUsd = providerMeta.billedCostUsd;
    else {
      const estimated = estimateCostUsd(modelInfo, finalized);
      if (estimated !== undefined) finalized.costUsd = estimated;
    }
    return finalized;
  }

  private looksLikeReasoningModel(modelId: string): boolean {
    const id = modelId.toLowerCase();
    return /(^|[/:_-])(o[1-9]([-:]|$)|o[1-9]-|gpt-5|gpt-6|deepseek-r1|deepseek-v[3-9]|deepseek-chat|qwq|reasoner|thinking|kimi-k[23]|glm-(4\.[5-9]|5)|qwen.*(think|qwq)|claude.*(opus|sonnet)|gemini.*(2\.5|3))/.test(id);
  }

  /**
   * Decide whether a model accepts a thinking/effort parameter. Provider metadata wins;
   * known model families are inferred; otherwise a one-time cached minimal probe is sent.
   */
  private knownThinkingSupport(provider: ProviderConfig, modelInfo: ModelInfo | undefined): ThinkingSupport {
    const modelId = modelInfo?.id ?? provider.defaultModel ?? provider.models[0] ?? "";
    if (provider.kind === "openai-chatgpt") return modelInfo?.capabilities.reasoning ? "supported" : "unsupported";
    if (modelInfo?.capabilities.reasoning) return "supported";
    if (provider.kind === "uncensoredtokens" || provider.kind === "anthropic" || provider.kind === "mock") return "unsupported";
    if (this.looksLikeReasoningModel(modelId)) return "supported";
    return this.thinkingSupportCache.get(`${provider.id}:${modelId}`) ?? "unknown";
  }

  private async ensureThinkingSupport(provider: ProviderConfig, adapter: ProviderAdapter, modelInfo: ModelInfo | undefined): Promise<ThinkingSupport> {
    const known = this.knownThinkingSupport(provider, modelInfo);
    if (known !== "unknown") return known;
    const modelId = modelInfo?.id ?? provider.defaultModel ?? provider.models[0] ?? "";
    const key = `${provider.id}:${modelId}`;
    const pending = this.thinkingProbePending.get(key);
    if (pending) return pending;
    const probe = (async (): Promise<ThinkingSupport> => {
      let sawReasoning = false;
      try {
        const request: ChatRequest = {
          model: modelId,
          messages: [{ role: "user", content: "Reply with OK." }],
          tools: [],
          reasoningEffort: "low",
          maxOutputTokens: 16,
        };
        for await (const event of adapter.stream(request)) {
          if (event.type === "reasoning_delta") sawReasoning = true;
          if (event.type === "usage" && (event.usage.reasoningTokens ?? 0) > 0) sawReasoning = true;
          if (event.type === "done" || event.type === "error") break;
        }
        return sawReasoning ? "supported" : "unknown";
      } catch (err) {
        if (err instanceof ProviderError && (err.status === 400 || err.status === 422) && /reasoning|effort|thinking|unsupported|unrecognized|unknown (field|parameter)/i.test(err.message)) {
          return "unsupported";
        }
        return "unknown";
      }
    })();
    this.thinkingProbePending.set(key, probe);
    try {
      const support = await probe;
      this.thinkingSupportCache.set(key, support);
      return support;
    } finally {
      this.thinkingProbePending.delete(key);
    }
  }

  /** Report whether the selected model supports thinking levels, using cached metadata or a one-time probe. */
  async getThinkingSupport(providerId: string, modelId?: string): Promise<{ support: ThinkingSupport; modelId: string }> {
    this.assertReady();
    const provider = this.requireProvider(providerId);
    const adapter = this.adapterFor(provider);
    const selected = modelId?.trim() || provider.defaultModel || provider.models[0] || "";
    const modelInfo = selected ? await this.resolveModelInfo(provider, adapter, selected) : undefined;
    const support = await this.ensureThinkingSupport(provider, adapter, modelInfo);
    return { support, modelId: selected };
  }

  private withReasoning(request: ChatRequest, session: SessionRecord, supported: boolean): ChatRequest {
    return supported ? { ...request, reasoningEffort: session.thinkingLevel } : request;
  }

  private saveInterruptedAssistant(
    session: SessionRecord,
    runId: string,
    messageId: string,
    text: string,
    reasoning: string,
    interrupted: "cancelled" | "error",
  ): void {
    if ((!text && !reasoning && interrupted !== "cancelled") || session.messages.some((message) => message.id === messageId)) return;
    const message: Message = {
      id: messageId,
      role: "assistant",
      content: text,
      createdAt: nowIso(),
      model: session.modelId,
      interrupted,
    };
    if (reasoning) message.reasoning = reasoning;
    session.messages.push(message);
    session.updatedAt = nowIso();
    this.save(session);
    this.emit({ type: "message.completed", sessionId: session.id, runId, message: deepClone(message) });
    this.emitSessionUpdated(session, runId);
  }

  private saveCancelledToolResults(session: SessionRecord, runId: string, calls: ToolCall[], handled: Set<string>): void {
    const interrupted: MessageInterruption = "cancelled";
    for (const call of calls) {
      if (handled.has(call.id)) continue;
      const toolMessage: Message = {
        id: newId("msg"),
        role: "tool",
        content: "Tool call cancelled because the run was stopped.",
        toolCallId: call.id,
        toolName: call.name,
        createdAt: nowIso(),
        interrupted,
      };
      session.messages.push(toolMessage);
      session.updatedAt = nowIso();
      this.save(session);
      this.emit({
        type: "tool.completed",
        sessionId: session.id,
        runId,
        toolCallId: call.id,
        name: call.name,
        result: toolMessage.content,
        isError: false,
        interrupted,
      });
      this.emitSessionUpdated(session, runId);
    }
  }

  /** Record tool calls from the same batch that were not run because the turn ended early (e.g. submit_plan). */
  private saveSkippedToolResults(session: SessionRecord, runId: string, calls: ToolCall[], handled: Set<string>): void {
    for (const call of calls) {
      if (handled.has(call.id)) continue;
      const content = "Tool call skipped because the turn ended before it ran.";
      const toolMessage: Message = {
        id: newId("msg"),
        role: "tool",
        content,
        toolCallId: call.id,
        toolName: call.name,
        createdAt: nowIso(),
      };
      session.messages.push(toolMessage);
      session.updatedAt = nowIso();
      this.save(session);
      this.emit({
        type: "tool.completed",
        sessionId: session.id,
        runId,
        toolCallId: call.id,
        name: call.name,
        result: content,
        isError: false,
      });
      this.emitSessionUpdated(session, runId);
    }
  }

  private appendSubagentCancelledTools(record: SubagentRecord, calls: ToolCall[], handled: Set<string>): boolean {
    let changed = false;
    for (const call of calls) {
      if (handled.has(call.id)) continue;
      record.messages.push({
        id: newId("msg"),
        role: "tool",
        content: "Tool call cancelled because the run was stopped.",
        toolCallId: call.id,
        toolName: call.name,
        createdAt: nowIso(),
        interrupted: "cancelled",
      });
      handled.add(call.id);
      changed = true;
    }
    return changed;
  }

  private markCancelledTurnAssistant(session: SessionRecord, runId: string, turnStartIndex: number): void {
    let target: Message | undefined;
    for (let index = session.messages.length - 1; index >= turnStartIndex; index--) {
      if (session.messages[index].role === "assistant") {
        target = session.messages[index];
        break;
      }
    }
    if (!target) {
      target = { id: newId("msg"), role: "assistant", content: "", createdAt: nowIso(), model: session.modelId, interrupted: "cancelled" };
      session.messages.push(target);
    } else if (target.interrupted === "cancelled") {
      return;
    } else {
      target.interrupted = "cancelled";
    }
    session.updatedAt = nowIso();
    this.save(session);
    this.emit({ type: "message.completed", sessionId: session.id, runId, message: deepClone(target) });
    this.emitSessionUpdated(session, runId);
  }

  private async executeRun(run: RunContext, session: SessionRecord, userText: string): Promise<void> {
    const signal = run.abort.signal;
    const turnStartIndex = session.messages.length;
    let runStatus: "completed" | "cancelled" | "error" = "completed";
    let runError: string | undefined;
    let verificationNudge: string | undefined;
    let steps = 0;
    const toolHistory: string[] = [];
    const stepLimit = run.mode === "plan" ? this.stepLimits.plan : this.stepLimits.build;
    // Pure greetings/thanks never need project tools, so they cannot start a tool loop.
    const smallTalk = run.mode === "plan" && isPlanSmallTalk(userText);
    run.planDiscoveryRequired = run.mode === "plan" && !session.plan && workspaceHasProjectFiles(session.workspace);
    run.planDiscoverySatisfied = false;
    let wrapUp: WrapUpState | undefined;
    let wrapUpAttempted = false;
    const runTitle = userText.trim() || (session.messages[turnStartIndex - 1]?.images?.length ? "Shared image" : "");
    this.emit({ type: "run.started", sessionId: session.id, runId: run.runId, mode: run.mode, kind: run.kind, title: truncateText(runTitle.replace(/\s+/g, " ").trim(), 80) });
    try {
      // Keep going until the model stops calling tools, the run is cancelled, an error
      // ends the run, or the step ceiling / repeated-tool guard triggers a final wrap-up
      // request that asks the model to present its plan (or summary) with what it has.
      for (;;) {
        if (run.cancelled || signal.aborted) {
          runStatus = "cancelled";
          break;
        }
        if (!wrapUp && steps >= stepLimit) {
          run.planDiscoveryRequired = false;
          wrapUp = {
            reason: "step_limit",
            message: `Stopped after ${steps} steps: the model reached this turn's step limit (${stepLimit}) and did not finish the wrap-up request.`,
          };
          this.emitNotice(
            session.id,
            "info",
            run.mode === "plan"
              ? "Research budget reached — asking the model to wrap up with what it has found."
              : "Step budget reached — asking the model to wrap up with a summary of the work.",
            run.runId,
          );
        }
        if (wrapUp && wrapUpAttempted) {
          throw new EngineError(wrapUp.message, wrapUp.reason, 409);
        }
        if (wrapUp) wrapUpAttempted = true;
        else steps += 1;
        const provider = this.providers.get(session.providerId);
        if (!provider) {
          throw new EngineError(`Provider "${session.providerId}" is no longer configured. Choose another provider for this session.`, "provider_not_found", 400);
        }
        const presetInfo = getPreset(provider.preset);
        if (
          presetInfo &&
          presetInfo.requiresApiKey &&
          !presetInfo.allowBlankKey &&
          provider.kind !== "openai-chatgpt" &&
          provider.kind !== "mock" &&
          (!provider.apiKey || !provider.apiKey.trim())
        ) {
          throw new EngineError(
            `${provider.name} has no API key configured. Open Providers to add your key.`,
            "missing_api_key",
            401,
          );
        }
        const adapter = this.adapterFor(provider);
        const modelInfo = await this.resolveModelInfo(provider, adapter, session.modelId);
        const thinkingSupported = this.knownThinkingSupport(provider, modelInfo) === "supported";
        const estimateContext = this.buildContext(session);
        const estimated = estimateContextTokens(estimateContext.messages, estimateContext.tools);
        if (this.config.compaction.enabled) {
          const window = modelInfo?.contextWindow ?? FALLBACK_CONTEXT_WINDOW;
          const limit = window * this.config.compaction.threshold - this.config.compaction.reservedOutputTokens;
          const appliedPrefix = session.compactedUpTo > 0 && session.compactions.length > 0 ? session.compactedUpTo : 0;
          const nextCut = computeCompactionCut(session.messages);
          if (estimated > limit && nextCut > appliedPrefix && this.isCompactionEligible(session)) {
            try {
              await this.performCompaction(session, "auto", {
                provider,
                adapter,
                modelId: session.modelId,
                signal,
                runId: run.runId,
              });
            } catch (err) {
              if (run.cancelled || signal.aborted || (err instanceof EngineError && err.code === "cancelled")) {
                runStatus = "cancelled";
                break;
              }
              this.emitNotice(session.id, "warning", `Auto-compaction failed: ${errorMessage(err)}`, run.runId);
            }
          }
        }
        if (run.cancelled || signal.aborted) {
          runStatus = "cancelled";
          break;
        }
        const context = this.buildContext(session);
        if (verificationNudge && !wrapUp) {
          context.messages.push({ role: "user", content: verificationNudge });
          verificationNudge = undefined;
        }
        if (wrapUp) {
          context.messages.push({ role: "user", content: wrapUpNudgeFor(run.mode, wrapUp.reason) });
        }
        const offeredTools = wrapUp
          ? wrapUpToolsForMode(run.mode)
          : smallTalk
            ? toolDefinitionsForNames([])
            : context.tools;
        const requestEstimate = estimateContextTokens(context.messages, offeredTools);
        if (session.contextTokens !== requestEstimate) {
          session.contextTokens = requestEstimate;
          session.updatedAt = nowIso();
          this.save(session);
          this.emitSessionUpdated(session, run.runId);
        }
        const request = this.withReasoning({ model: session.modelId, messages: context.messages, tools: offeredTools }, session, thinkingSupported);
        const messageId = newId("msg");
        this.emit({ type: "message.started", sessionId: session.id, runId: run.runId, messageId, role: "assistant" });
        let text = "";
        let reasoning = "";
        const callMap = new Map<number, { id: string; name: string; arguments: string }>();
        let usage: Usage | undefined;
        let providerMeta: ProviderMeta | undefined;
        let finishReason = "stop";
        let streamError: unknown;
        let hasStreamError = false;
        try {
          for await (const event of adapter.stream(request, signal)) {
            if (run.cancelled || signal.aborted) throw new EngineError("Run cancelled.", "cancelled", 409);
            switch (event.type) {
              case "text_delta":
                if (event.delta) {
                  text += event.delta;
                  this.emit({ type: "message.delta", sessionId: session.id, runId: run.runId, messageId, delta: event.delta });
                }
                break;
              case "reasoning_delta":
                if (event.delta) {
                  reasoning += event.delta;
                  this.emit({ type: "reasoning.delta", sessionId: session.id, runId: run.runId, messageId, delta: event.delta });
                }
                break;
              case "tool_call_delta": {
                const current = callMap.get(event.index) ?? { id: "", name: "", arguments: "" };
                if (event.id && !current.id) current.id = event.id;
                if (event.name) current.name += event.name;
                if (event.argumentsDelta) current.arguments += event.argumentsDelta;
                callMap.set(event.index, current);
                break;
              }
              case "usage":
                usage = { ...event.usage };
                break;
              case "done":
                if (event.finishReason) finishReason = event.finishReason;
                if (event.usage) usage = { ...event.usage };
                if (event.providerMeta) providerMeta = { ...event.providerMeta };
                break;
              case "error":
                throw new ProviderError(event.message, event.code ?? "provider_error");
            }
          }
          if (run.cancelled || signal.aborted) throw new EngineError("Run cancelled.", "cancelled", 409);
        } catch (err) {
          streamError = err;
          hasStreamError = true;
        }
        if (hasStreamError) {
          const aborted =
            run.cancelled ||
            signal.aborted ||
            (streamError instanceof EngineError && streamError.code === "cancelled") ||
            (streamError instanceof ProviderError && streamError.code === "aborted");
          if (aborted) {
            this.saveInterruptedAssistant(session, run.runId, messageId, text, reasoning, "cancelled");
            runStatus = "cancelled";
            break;
          }
          this.saveInterruptedAssistant(session, run.runId, messageId, text, reasoning, "error");
          runStatus = "error";
          runError = errorMessage(streamError);
          this.emit({
            type: "error",
            sessionId: session.id,
            runId: run.runId,
            message: runError,
            code: streamError instanceof ProviderError ? streamError.code : errorCode(streamError),
          });
          break;
        }
        const calls: ToolCall[] = [...callMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, call]) => ({ id: call.id || newId("call"), name: call.name.trim(), arguments: call.arguments }))
          .filter((call) => call.name.length > 0);
        let loopError: EngineError | undefined;
        if (calls.length > 0 && !wrapUp) {
          toolHistory.push(toolBatchSignature(calls));
          const cycle = repeatedToolCycle(toolHistory);
          if (cycle > 0) {
            loopError = new EngineError(
              cycle === 1
                ? `The model repeated the same tool call ${TOOL_LOOP_REPEATS} times in a row without making progress.`
                : `The model repeated a cycle of ${cycle} tool calls ${TOOL_LOOP_REPEATS} times without making progress.`,
              "tool_loop",
              409,
            );
          }
        }
        // The final wrap-up request may only submit the plan (Plan mode) or answer
        // in prose; any further tool call means the model ignored the wrap-up.
        const wrapUpViolation = wrapUp !== undefined && calls.some((call) => !(run.mode === "plan" && call.name === "submit_plan"));
        const fatalError = loopError ?? (wrapUp && wrapUpViolation ? new EngineError(wrapUp.message, wrapUp.reason, 409) : undefined);
        if (usage) {
          usage = this.finalizeStepUsage(usage, providerMeta, modelInfo, {
            provider,
            sessionId: session.id,
            runId: run.runId,
            model: session.modelId,
            eventKey: `step:${run.runId}:${messageId}`,
          });
        }
        if (providerMeta) providerMeta = { ...providerMeta, finishReason: providerMeta.finishReason ?? finishReason };
        const assistantMessage: Message = { id: messageId, role: "assistant", content: text, createdAt: nowIso() };
        if (reasoning) assistantMessage.reasoning = reasoning;
        // On a detected loop or rejected wrap-up the rejected tool calls are not
        // executed or stored; usage is still billed and any prose is kept as incomplete.
        if (calls.length > 0 && !fatalError) assistantMessage.toolCalls = calls;
        if (fatalError) assistantMessage.interrupted = "error";
        assistantMessage.model = session.modelId;
        if (usage) assistantMessage.usage = deepClone(usage);
        if (providerMeta) assistantMessage.providerMeta = deepClone(providerMeta);
        session.messages.push(assistantMessage);
        // Context occupancy is the latest request + its response — never the cumulative
        // session usage, which grows with every tool step and every run.
        if (usage) {
          const promptTokens = provider.kind === "anthropic" ? usage.inputTokens + (usage.cachedInputTokens ?? 0) : usage.inputTokens;
          session.contextTokens =
            promptTokens + usage.outputTokens > 0
              ? promptTokens + usage.outputTokens
              : requestEstimate + Math.ceil((text.length + reasoning.length) / 4);
        } else {
          session.contextTokens = requestEstimate + Math.ceil((text.length + reasoning.length) / 4);
        }
        session.updatedAt = nowIso();
        if (usage) this.addUsage(session, usage, run.runId);
        this.save(session);
        this.emit({ type: "message.completed", sessionId: session.id, runId: run.runId, message: deepClone(assistantMessage) });
        this.emitSessionUpdated(session, run.runId);
        if (loopError) {
          run.planDiscoveryRequired = false;
          wrapUp = { reason: "tool_loop", message: `Stopped: ${loopError.message}` };
          this.emitNotice(session.id, "info", "Repeated tool calls detected — asking the model to wrap up with what it has found.", run.runId);
          continue;
        }
        if (fatalError) throw fatalError;
        if (calls.length === 0) {
          if (!wrapUp && this.verificationGate && run.mode === "build" && run.verificationDirty && !run.verificationPassed) {
            if ((run.verificationFailures ?? 0) >= MAX_VERIFICATION_FAILURES) {
              runStatus = "error";
              runError = `Verification failed after ${MAX_VERIFICATION_FAILURES} attempts. Resolve the verifier findings and run again.`;
              this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: runError, code: "verification_failed" });
              break;
            }
            run.verificationFailures = (run.verificationFailures ?? 0) + 1;
            verificationNudge =
              'Verification is required before finishing. Workspace files changed since the last successful verification. Use the subagent tool with access "verify" to review the changes and run relevant checks. If the verifier returns VERDICT: FAIL, fix every finding and verify again before giving your final answer.';
            this.emitNotice(session.id, "info", "Verification required before finishing.", run.runId);
            continue;
          }
          runStatus = "completed";
          break;
        }
        let stopAfterTools = false;
        let cancelledInTools = false;
        const handledCalls = new Set<string>();
        const parallelBatch = calls.length > 1 && calls.every((call) => this.toolCallCanRunInParallel(run, session, call));
        const parallelOutcomes = parallelBatch
          ? await Promise.all(
              calls.map(async (call) => {
                try {
                  return { result: await this.runToolCall(run, session, call) };
                } catch (err) {
                  return { error: err };
                }
              }),
            )
          : undefined;
        for (let callIndex = 0; callIndex < calls.length; callIndex++) {
          const call = calls[callIndex];
          if (run.cancelled || signal.aborted) {
            cancelledInTools = true;
            break;
          }
          let result: ToolRunResult;
          const outcome = parallelOutcomes?.[callIndex];
          if (outcome) {
            if (outcome.result) {
              result = outcome.result;
            } else {
              const err = outcome.error;
              if (run.cancelled || signal.aborted || (err instanceof EngineError && err.code === "cancelled")) {
                cancelledInTools = true;
                break;
              }
              result = { output: `Tool "${call.name}" failed: ${errorMessage(err)}`, isError: true };
            }
          } else {
            try {
              result = await this.runToolCall(run, session, call);
            } catch (err) {
              if (run.cancelled || signal.aborted || (err instanceof EngineError && err.code === "cancelled")) {
                cancelledInTools = true;
                break;
              }
              result = { output: `Tool "${call.name}" failed: ${errorMessage(err)}`, isError: true };
            }
          }
          if (run.mode === "build" && !result.isError) {
            let mutates = call.name === "write" || call.name === "edit";
            if (!mutates && call.name === "bash") {
              const parsed = this.parseToolArguments(call);
              const command = parsed.args && typeof parsed.args.command === "string" ? parsed.args.command : "";
              mutates = Boolean(command) && isMutatingBashCommand(command);
            }
            if (mutates) {
              run.verificationDirty = true;
              run.verificationPassed = false;
            }
          }
          const toolMessage: Message = {
            id: newId("msg"),
            role: "tool",
            content: result.output,
            toolCallId: call.id,
            toolName: call.name,
            createdAt: nowIso(),
          };
          if (result.isError) toolMessage.isError = true;
          if ((run.cancelled || signal.aborted) && result.isError) toolMessage.interrupted = "cancelled";
          session.messages.push(toolMessage);
          handledCalls.add(call.id);
          session.updatedAt = nowIso();
          this.save(session);
          this.emit({
            type: "tool.completed",
            sessionId: session.id,
            runId: run.runId,
            toolCallId: call.id,
            name: call.name,
            result: result.output,
            isError: result.isError === true,
            ...(toolMessage.interrupted ? { interrupted: toolMessage.interrupted } : {}),
          });
          this.emitSessionUpdated(session, run.runId);
          if (result.submittedPlan) {
            stopAfterTools = true;
            break;
          }
        }
        if (cancelledInTools) {
          this.saveCancelledToolResults(session, run.runId, calls, handledCalls);
          runStatus = "cancelled";
          break;
        }
        if (stopAfterTools) {
          this.saveSkippedToolResults(session, run.runId, calls, handledCalls);
          runStatus = "completed";
          break;
        }
      }
    } catch (err) {
      if (run.cancelled || signal.aborted) {
        runStatus = "cancelled";
      } else {
        runStatus = "error";
        runError = errorMessage(err);
        this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: runError, code: errorCode(err) });
      }
    }
    try {
      if (run.cancelled && runStatus === "completed") runStatus = "cancelled";
      if (runStatus === "cancelled") this.markCancelledTurnAssistant(session, run.runId, turnStartIndex);
      if (runStatus === "cancelled") {
        session.status = "idle";
      } else if (runStatus === "error") {
        session.status = "error";
        session.lastError = runError ?? "Run failed.";
      } else {
        session.status = "idle";
      }
      if (run.checkpoint) {
        const snapshot = await snapshotWorkspace(this.home, session.id, session.workspace, run.checkpoint.label);
        if (snapshot.ok) {
          run.checkpoint.afterSha = snapshot.sha;
        } else {
          this.emitNotice(session.id, "warning", `Could not record the after-run checkpoint (${snapshot.error}). Undo will not include this run.`, run.runId);
        }
      }
      let stats: RunStats | undefined;
      let messageId: string | undefined;
      if (runStatus === "completed") {
        stats = this.buildRunStats(run);
        const target = this.lastRunAssistant(session, turnStartIndex);
        if (target) {
          target.runStats = stats;
          messageId = target.id;
        }
      }
      if (this.sessions.get(session.id) !== session) {
        this.runs.delete(session.id);
        this.clearRunAccounting(run.runId);
        this.resolveRunDone(run);
        return;
      }
      session.updatedAt = nowIso();
      run.finished = true;
      this.save(session);
      this.runs.delete(session.id);
      this.emitSessionUpdated(session, run.runId);
      this.emit({
        type: "run.completed",
        sessionId: session.id,
        runId: run.runId,
        kind: run.kind,
        status: runStatus,
        queueContinues: session.queue.some((item) => item.status === "queued"),
        ...(stats ? { stats } : {}),
        ...(messageId ? { messageId } : {}),
        ...(runError ? { error: runError } : {}),
      });
      this.clearRunAccounting(run.runId);
      this.resolveRunDone(run);
      if (!this.closed) void this.dispatchQueue(session.id);
    } catch (err) {
      this.runs.delete(session.id);
      this.clearRunAccounting(run.runId);
      this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: `Failed to finalize run: ${errorMessage(err)}` });
      this.emit({ type: "run.completed", sessionId: session.id, runId: run.runId, kind: run.kind, status: "error", error: errorMessage(err) });
      this.resolveRunDone(run);
      if (!this.closed) void this.dispatchQueue(session.id);
    }
  }

  private effectivePermission(run: RunContext, session: SessionRecord, tool: keyof ProviderPermissions): "allow" | "ask" | "deny" {
    const configured = this.config.permissions[tool] ?? "ask";
    if (configured === "deny") return "deny";
    if (session.access === "full") return "allow";
    if (configured === "ask" && (run.autoApprove || run.approvedTools.has(tool) || session.approvedTools.includes(tool))) return "allow";
    return configured;
  }

  /** Persist an outside folder grant for the rest of the session. */
  private grantOutsideDirectory(session: SessionRecord, directory: string, runId?: string): void {
    const resolved = path.resolve(directory);
    if (!session.outsideDirectories.includes(resolved)) {
      session.outsideDirectories.push(resolved);
      session.updatedAt = nowIso();
      this.save(session);
      this.emitSessionUpdated(session, runId);
    }
  }

  private grantSessionTool(run: RunContext, session: SessionRecord, tool: string): void {
    run.approvedTools.add(tool);
    if (!(PERMISSION_TOOL_NAMES as readonly string[]).includes(tool)) return;
    const name = tool as PermissionToolName;
    if (session.approvedTools.includes(name)) return;
    session.approvedTools.push(name);
    session.updatedAt = nowIso();
    this.save(session);
    this.emitSessionUpdated(session, run.runId);
  }

  private async requestApproval(
    run: RunContext,
    session: SessionRecord,
    call: ToolCall,
    args: Record<string, unknown>,
    control?: SubagentControl,
    options?: { kind?: ApprovalKind; outsidePaths?: string[]; outsideDirectory?: string },
  ): Promise<ApprovalDecision> {
    const approval: ApprovalRequest = {
      id: newId("apr"),
      sessionId: session.id,
      runId: run.runId,
      toolCallId: call.id,
      toolName: call.name,
      arguments: call.arguments,
      summary: summarizeToolCall(call.name, args, call.arguments) ?? `${call.name} tool call`,
      createdAt: nowIso(),
      kind: options?.kind ?? "tool",
    };
    if (options?.outsidePaths && options.outsidePaths.length > 0) approval.outsidePaths = [...options.outsidePaths];
    if (options?.outsideDirectory) approval.outsideDirectory = options.outsideDirectory;
    if (control) control.approvals.add(approval.id);
    if (control?.record && !control.cancelled) {
      control.record.status = "waiting";
      control.record.activity = `Waiting for approval: ${call.name}`;
      this.publishSubagent(session, control.record, run.runId);
    }
    let entry!: ApprovalEntry;
    const promise = new Promise<ApprovalDecision>((resolve, reject) => {
      entry = { approval, resolve, reject };
    });
    run.pendingApprovals.set(approval.id, entry);
    this.approvals.set(approval.id, { ...entry, run });
    session.status = "waiting";
    session.updatedAt = nowIso();
    this.save(session);
    this.emitSessionUpdated(session, run.runId);
    this.emit({ type: "approval.requested", sessionId: session.id, runId: run.runId, approval: deepClone(approval) });
    const timer = setTimeout(() => {
      const pending = run.pendingApprovals.get(approval.id);
      if (!pending) return;
      run.pendingApprovals.delete(approval.id);
      this.approvals.delete(approval.id);
      this.emitNotice(session.id, "warning", `Approval request for "${call.name}" timed out after 10 minutes and was denied.`, run.runId);
      this.emit({ type: "approval.resolved", sessionId: session.id, runId: run.runId, approvalId: approval.id, decision: "deny" });
      pending.resolve("deny");
    }, APPROVAL_TIMEOUT_MS);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      run.pendingApprovals.delete(approval.id);
      this.approvals.delete(approval.id);
      if (control) control.approvals.delete(approval.id);
      if (control?.record && control.record.status === "waiting" && !this.subagentStopped(run, control)) {
        control.record.status = "running";
        control.record.activity = "Continuing…";
        this.publishSubagent(session, control.record, run.runId);
      }
      if (!run.cancelled && !run.finished && this.runs.get(session.id) === run && session.status === "waiting") {
        session.status = "running";
        session.updatedAt = nowIso();
        this.save(session);
        this.emitSessionUpdated(session, run.runId);
      }
    }
  }

  async resolveApproval(approvalId: string, decision: ApprovalDecision): Promise<void> {
    this.assertReady();
    if (decision !== "allow_once" && decision !== "allow_session" && decision !== "deny") {
      throw new EngineError(`Invalid approval decision: ${String(decision)}`, "invalid_decision", 400);
    }
    const entry = this.approvals.get(approvalId);
    if (!entry) throw new EngineError(`Approval request not found or already resolved: ${approvalId}`, "approval_not_found", 404);
    this.approvals.delete(approvalId);
    entry.run.pendingApprovals.delete(approvalId);
    this.emit({
      type: "approval.resolved",
      sessionId: entry.approval.sessionId,
      runId: entry.approval.runId,
      approvalId,
      decision,
    });
    // Allowing an outside-workspace request grants that whole folder for the session,
    // so probing the directory does not ask again for every file inside it.
    if (entry.approval.kind === "outside_workspace" && decision !== "deny" && entry.approval.outsideDirectory) {
      const session = this.sessions.get(entry.approval.sessionId);
      if (session) this.grantOutsideDirectory(session, entry.approval.outsideDirectory, entry.approval.runId);
    }
    entry.resolve(decision);
  }

  private parseToolArguments(call: ToolCall): { args?: Record<string, unknown>; error?: string } {
    const trimmed = (call.arguments ?? "").trim();
    if (!trimmed) return { args: {} };
    try {
      const value: unknown = JSON.parse(trimmed);
      if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "arguments must be a JSON object" };
      return { args: value as Record<string, unknown> };
    } catch (err) {
      return { error: errorMessage(err) };
    }
  }

  private async runToolCall(run: RunContext, session: SessionRecord, call: ToolCall): Promise<ToolRunResult> {
    const argumentsString = call.arguments ?? "";
    const parsed = this.parseToolArguments(call);
    const started: UncensoredCodeEventInput = {
      type: "tool.started",
      sessionId: session.id,
      runId: run.runId,
      toolCallId: call.id,
      name: call.name,
      arguments: argumentsString,
    };
    if (parsed.args) {
      const summary = summarizeToolCall(call.name, parsed.args, argumentsString);
      if (summary) started.summary = summary;
      if (call.name === "update_task" && session.plan) {
        const taskId = typeof parsed.args.taskId === "string" ? parsed.args.taskId.trim() : "";
        const task = session.plan.tasks.find((item) => item.id === taskId);
        if (task) {
          const status = typeof parsed.args.status === "string" ? parsed.args.status : "updated";
          started.summary = `${task.title} → ${status}`;
        }
      }
    }
    this.emit(started);
    if (parsed.error !== undefined || !parsed.args) {
      return {
        output: `Invalid JSON arguments for tool "${call.name}": ${parsed.error ?? "expected a JSON object"}. Provide a valid JSON object matching the tool schema.`,
        isError: true,
      };
    }
    const args = parsed.args;
    const name = call.name as ToolName;
    if (run.mode === "plan" && !PLAN_TOOL_NAMES.includes(name)) {
      return { output: `Tool "${call.name}" is not available in plan mode. Use read, glob, grep, web_search, web_fetch, subagent, or submit_plan.`, isError: true };
    }
    if (run.mode === "build" && name === "submit_plan") {
      return { output: 'Tool "submit_plan" is only available in plan mode.', isError: true };
    }
    if (name === "subagent") return this.subagentTool(run, session, args, call.id);
    if (name === "submit_plan") return this.submitPlanTool(session, args, run);
    if (name === "update_task") return this.updateTaskTool(session, args, run);
    if (name === "bash_job") {
      if (run.kind !== "agent" || run.mode !== "build") return { output: "Background jobs are only available to the main agent in Build mode.", isError: true };
      const jobPermission = this.effectivePermission(run, session, "bash");
      if (jobPermission === "deny") return { output: "Tool \"bash_job\" is denied by the current permission settings.", isError: true };
      if (jobPermission === "ask") {
        const decision = await this.requestApproval(run, session, call, args);
        if (decision === "deny") return { output: "The user denied permission to manage background jobs. Do not retry unless the user asks again.", isError: true };
        if (decision === "allow_session") this.grantSessionTool(run, session, "bash");
      }
      return this.executeToolWithOutput("bash_job", args, { workspace: session.workspace, signal: run.abort.signal, jobs: this.jobs, backgroundOwner: session.id }, undefined);
    }
    if (!CORE_TOOL_NAMES.includes(name)) return { output: `Unknown tool: ${call.name}`, isError: true };
    const shell = name === "bash" ? this.shellFor(`session:${session.id}`, session.workspace) : undefined;
    const jobContext = name === "bash" && run.kind === "agent" && run.mode === "build" ? { jobs: this.jobs, backgroundOwner: session.id } : {};
    const outputRelay = name === "bash" ? this.toolOutputEmitter(session.id, run.runId, call.id, call.name) : undefined;
    const permission = this.effectivePermission(run, session, name as keyof ProviderPermissions);
    if (permission === "deny") {
      return { output: `Tool "${call.name}" is denied by the current permission settings.`, isError: true };
    }
    // Outside the session folder: ask once per folder (session grant). Full Access
    // skips the outside prompt, and a granted folder is full access for file tools.
    const outside = inspectOutsideWorkspace(name, args, session.workspace);
    if (outside.outside && outside.directory) {
      const granted = session.outsideDirectories;
      const alreadyGranted = outside.paths.every((target) => granted.some((directory) => isWithinDirectory(directory, target)));
      if (session.access === "full" || alreadyGranted) {
        return this.executeToolWithOutput(
          name,
          args,
          {
            workspace: session.workspace,
            signal: run.abort.signal,
            allowedOutsidePaths: alreadyGranted ? granted : [...granted, outside.directory],
            web: this.options.webTransport,
            ...(shell ? { shell } : {}),
            ...jobContext,
            ...(outputRelay ? { onOutput: outputRelay.onOutput } : {}),
          },
          outputRelay,
        );
      }
      const decision = await this.requestApproval(run, session, call, args, undefined, {
        kind: "outside_workspace",
        outsidePaths: outside.paths,
        outsideDirectory: outside.directory,
      });
      if (decision === "deny") {
        return {
          output: `The user denied access to the folder "${outside.directory}" outside the workspace (${session.workspace}). Do not retry accessing it; continue inside the workspace or ask the user to allow that folder.`,
          isError: true,
        };
      }
      return this.executeToolWithOutput(
        name,
        args,
        {
          workspace: session.workspace,
          signal: run.abort.signal,
          allowedOutsidePaths: [outside.directory],
          web: this.options.webTransport,
          ...(shell ? { shell } : {}),
          ...jobContext,
          ...(outputRelay ? { onOutput: outputRelay.onOutput } : {}),
        },
        outputRelay,
      );
    }
    if (permission === "ask") {
      const decision = await this.requestApproval(run, session, call, args);
      if (decision === "deny") {
        return {
          output: `The user denied permission to run "${call.name}". Do not retry this tool call unless the user asks again; explain what you would have done instead.`,
          isError: true,
        };
      }
      if (decision === "allow_session") this.grantSessionTool(run, session, name);
    }
    return this.executeToolWithOutput(
      name,
      args,
      {
        workspace: session.workspace,
        signal: run.abort.signal,
        web: this.options.webTransport,
        ...(shell ? { shell } : {}),
        ...jobContext,
        ...(outputRelay ? { onOutput: outputRelay.onOutput } : {}),
      },
      outputRelay,
    );
  }

  private async executeToolWithOutput(
    name: string,
    args: Record<string, unknown>,
    context: Parameters<typeof executeCoreTool>[2],
    relay: ToolOutputRelay | undefined,
  ): Promise<ToolResult> {
    try {
      return await executeCoreTool(name, args, context);
    } finally {
      relay?.flush();
    }
  }

  private toolCallCanRunInParallel(run: RunContext, session: SessionRecord, call: ToolCall): boolean {
    if (!PARALLEL_SAFE_TOOLS.has(call.name) || !CORE_TOOL_NAMES.includes(call.name as ToolName)) return false;
    const permission = this.effectivePermission(run, session, call.name as keyof ProviderPermissions);
    if (permission !== "allow") return false;
    const parsed = this.parseToolArguments(call);
    if (!parsed.args) return false;
    const outside = inspectOutsideWorkspace(call.name, parsed.args, session.workspace);
    if (!outside.outside) return true;
    if (!outside.directory) return false;
    if (session.access === "full") return true;
    const granted = session.outsideDirectories;
    return outside.paths.every((target) => granted.some((directory) => isWithinDirectory(directory, target)));
  }

  private shellFor(key: string, workspace: string): ShellSession {
    const existing = this.shells.get(key);
    if (existing) return existing;
    const shell = new ShellSession(workspace);
    this.shells.set(key, shell);
    return shell;
  }

  private disposeShell(key: string): void {
    const shell = this.shells.get(key);
    if (!shell) return;
    shell.dispose();
    this.shells.delete(key);
  }

  private toolOutputEmitter(sessionId: string, runId: string, toolCallId: string, name: string): ToolOutputRelay {
    let pending = "";
    let timer: NodeJS.Timeout | undefined;
    let lastEmit = 0;
    const emit = () => {
      timer = undefined;
      if (!pending) return;
      const delta = pending;
      pending = "";
      lastEmit = Date.now();
      this.emit({ type: "tool.delta", sessionId, runId, toolCallId, name, delta });
    };
    const onOutput = (chunk: string) => {
      if (!chunk) return;
      pending += chunk;
      if (pending.length > 16384) {
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        emit();
        return;
      }
      const wait = 80 - (Date.now() - lastEmit);
      if (wait <= 0) emit();
      else if (!timer) {
        timer = setTimeout(emit, wait);
        timer.unref?.();
      }
    };
    const flush = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      emit();
    };
    return { onOutput, flush };
  }

  private publishSubagent(session: SessionRecord, record: SubagentRecord, runId?: string): void {
    this.save(session);
    this.emit({ type: "subagent.updated", sessionId: session.id, runId, subagent: this.toSubagentSummary(record) });
  }

  private createSubagentControl(run: RunContext, record?: SubagentRecord): SubagentControl {
    const control: SubagentControl = { abort: new AbortController(), cancelled: false, approvals: new Set<string>(), ...(record ? { record } : {}) };
    const abortChild = () => {
      try {
        control.abort.abort();
      } catch {
        void 0;
      }
    };
    if (run.abort.signal.aborted) abortChild();
    else run.abort.signal.addEventListener("abort", abortChild, { once: true });
    return control;
  }

  private subagentStopped(run: RunContext, control: SubagentControl): boolean {
    return control.cancelled || control.abort.signal.aborted || run.cancelled || run.abort.signal.aborted;
  }

  private createSubagentRecord(
    session: SessionRecord,
    input: { title: string; task: string; access: SubagentAccess; toolCallId?: string },
  ): SubagentRecord {
    const record: SubagentRecord = {
      id: newId("sub"),
      title: truncateText(input.title.replace(/\s+/g, " ").trim() || this.deriveTitle(input.task) || "Subagent", 80),
      task: input.task.trim(),
      access: input.access,
      status: "queued",
      createdAt: nowIso(),
      messages: [],
    };
    if (input.toolCallId) record.toolCallId = input.toolCallId;
    session.subagents.push(record);
    return record;
  }

  private async runSubagent(run: RunContext, session: SessionRecord, record: SubagentRecord, control: SubagentControl): Promise<"done" | "failed" | "cancelled"> {
    const signal = control.abort.signal;
    record.status = "running";
    record.startedAt = record.startedAt ?? nowIso();
    record.messages = [];
    record.activity = "Starting…";
    record.summary = undefined;
    record.error = undefined;
    this.publishSubagent(session, record, run.runId);
    let completed = false;
    let finalText = "";
    let activeCalls: ToolCall[] = [];
    const handledCalls = new Set<string>();
    try {
      const provider = this.providers.get(session.providerId);
      if (!provider) throw new EngineError(`Provider "${session.providerId}" is no longer configured.`, "provider_not_found", 400);
      const adapter = this.adapterFor(provider);
      const modelInfo = await this.resolveModelInfo(provider, adapter, session.modelId);
      const thinkingSupported = this.knownThinkingSupport(provider, modelInfo) === "supported";
      const access: SubagentAccess = run.mode === "plan" ? "research" : record.access;
      record.access = access;
      const toolNames = access === "research" ? RESEARCH_TOOL_NAMES : access === "verify" ? VERIFY_TOOL_NAMES : CORE_TOOL_NAMES;
      const tools = toolDefinitionsForNames(toolNames);
      const basePrompt =
        access === "verify"
          ? `${buildVerifierSystemPrompt({ workspace: session.workspace })}\n\nDelegated verification task:\n${record.task}`
          : buildSubagentSystemPrompt({ title: record.title, task: record.task, access, workspace: session.workspace, mode: run.mode === "plan" ? "plan" : "build" });
      const systemPrompt = this.withSessionSkills(session, basePrompt);
      const history: ChatMessage[] = [{ role: "user", content: `Execute this delegated task and report back:\n\n${record.task}` }];
      const allowed = new Set<string>(toolNames);
      const toolHistory: string[] = [];
      const stepLimit = run.mode === "plan" ? this.stepLimits.planSubagent : this.stepLimits.subagent;
      for (let step = 0; ; step++) {
        if (this.subagentStopped(run, control)) break;
        if (step >= stepLimit) {
          throw new EngineError(`Subagent stopped after ${stepLimit} steps without finishing. Give it a narrower task or try again.`, "step_limit", 409);
        }
        record.activity = step === 0 ? "Thinking…" : "Continuing…";
        this.publishSubagent(session, record, run.runId);
        const request = this.withReasoning({ model: session.modelId, messages: [{ role: "system", content: systemPrompt }, ...history], tools }, session, thinkingSupported);
        const messageId = newId("msg");
        let text = "";
        let reasoning = "";
        const callMap = new Map<number, { id: string; name: string; arguments: string }>();
        let usage: Usage | undefined;
        let providerMeta: ProviderMeta | undefined;
        let stepError: unknown;
        try {
          for await (const event of adapter.stream(request, signal)) {
            if (this.subagentStopped(run, control)) throw new EngineError("Subagent cancelled.", "cancelled", 409);
            switch (event.type) {
              case "text_delta":
                if (event.delta) {
                  text += event.delta;
                  record.activity = "Writing response…";
                }
                break;
              case "reasoning_delta":
                if (event.delta) reasoning += event.delta;
                break;
              case "tool_call_delta": {
                const current = callMap.get(event.index) ?? { id: "", name: "", arguments: "" };
                if (event.id && !current.id) current.id = event.id;
                if (event.name) current.name += event.name;
                if (event.argumentsDelta) current.arguments += event.argumentsDelta;
                callMap.set(event.index, current);
                break;
              }
              case "usage":
                usage = { ...event.usage };
                break;
              case "done":
                if (event.usage) usage = { ...event.usage };
                if (event.providerMeta) providerMeta = { ...event.providerMeta };
                break;
              case "error":
                throw new ProviderError(event.message, event.code ?? "provider_error");
            }
          }
        } catch (err) {
          stepError = err;
        }
        if (stepError) {
          const stopped =
            this.subagentStopped(run, control) ||
            (stepError instanceof EngineError && stepError.code === "cancelled") ||
            (stepError instanceof ProviderError && stepError.code === "aborted");
          if (text || reasoning) {
            const partial: SubagentMessage = {
              id: messageId,
              role: "assistant",
              content: text,
              createdAt: nowIso(),
              interrupted: stopped ? "cancelled" : "error",
            };
            if (reasoning) partial.reasoning = reasoning;
            record.messages.push(partial);
            this.publishSubagent(session, record, run.runId);
          }
          throw stepError;
        }
        if (this.subagentStopped(run, control)) {
          if (text || reasoning) {
            const partial: SubagentMessage = { id: messageId, role: "assistant", content: text, createdAt: nowIso(), interrupted: "cancelled" };
            if (reasoning) partial.reasoning = reasoning;
            record.messages.push(partial);
            this.publishSubagent(session, record, run.runId);
          }
          throw new EngineError("Subagent cancelled.", "cancelled", 409);
        }
        if (usage) {
          const finalized = this.finalizeStepUsage(usage, providerMeta, modelInfo, {
            provider,
            sessionId: session.id,
            runId: run.runId,
            model: session.modelId,
            eventKey: `subagent:${run.runId}:${record.id}:${messageId}`,
          });
          record.usage = addUsageTotals(record.usage, finalized);
          this.addUsage(session, finalized, run.runId);
        }
        const calls: ToolCall[] = [...callMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, call]) => ({ id: call.id || newId("call"), name: call.name.trim(), arguments: call.arguments }))
          .filter((call) => call.name.length > 0);
        let loopError: EngineError | undefined;
        if (calls.length > 0) {
          toolHistory.push(toolBatchSignature(calls));
          if (repeatedToolCycle(toolHistory) > 0) {
            loopError = new EngineError(`Subagent stopped: it repeated the same tool calls ${TOOL_LOOP_REPEATS} times without making progress.`, "tool_loop", 409);
          }
        }
        activeCalls = calls;
        handledCalls.clear();
        const assistantRecord: SubagentMessage = { id: messageId, role: "assistant", content: text, createdAt: nowIso() };
        if (reasoning) assistantRecord.reasoning = reasoning;
        if (calls.length > 0 && !loopError) assistantRecord.toolCalls = calls;
        if (loopError) {
          assistantRecord.interrupted = "error";
          record.messages.push(assistantRecord);
          this.publishSubagent(session, record, run.runId);
          throw loopError;
        }
        record.messages.push(assistantRecord);
        const assistantChat: ChatMessage = { role: "assistant", content: text };
        if (calls.length > 0) assistantChat.toolCalls = calls;
        history.push(assistantChat);
        if (calls.length === 0) {
          finalText = text.trim();
          completed = true;
          record.activity = "Finishing…";
          this.publishSubagent(session, record, run.runId);
          break;
        }
        for (const call of calls) {
          if (this.subagentStopped(run, control)) break;
          const parsed = this.parseToolArguments(call);
          let output = "";
          let isError = true;
          if (!parsed.args) {
            output = `Invalid JSON arguments for tool "${call.name}": ${parsed.error ?? "expected a JSON object"}`;
          } else if (!allowed.has(call.name)) {
            output = `Tool "${call.name}" is not available to this ${access === "research" ? "research (read-only)" : "workspace"} subagent. Available tools: ${toolNames.join(", ")}.`;
          } else {
            const toolName = call.name as keyof ProviderPermissions;
            const permission = this.effectivePermission(run, session, toolName);
            const outside = inspectOutsideWorkspace(call.name, parsed.args, session.workspace);
            if (permission === "deny") {
              output = `Tool "${call.name}" is denied by the current permission settings.`;
            } else if (outside.outside && outside.directory) {
              record.activity = summarizeToolCall(call.name, parsed.args, call.arguments) ?? `Running ${call.name}…`;
              this.publishSubagent(session, record, run.runId);
              const granted = session.outsideDirectories;
              const alreadyGranted = outside.paths.every((target) => granted.some((directory) => isWithinDirectory(directory, target)));
              let allowedOutside: string[] | null = null;
              if (session.access === "full" || alreadyGranted) {
                allowedOutside = alreadyGranted ? [...granted] : [...granted, outside.directory];
              } else {
                const decision = await this.requestApproval(run, session, call, parsed.args, control, {
                  kind: "outside_workspace",
                  outsidePaths: outside.paths,
                  outsideDirectory: outside.directory,
                });
                if (decision === "deny") {
                  output = `The user denied access to the folder "${outside.directory}" outside the workspace (${session.workspace}). Do not retry accessing it.`;
                } else {
                  allowedOutside = [outside.directory];
                }
              }
              if (allowedOutside) {
                const result = await executeCoreTool(call.name, parsed.args, {
                  workspace: session.workspace,
                  signal,
                  allowedOutsidePaths: allowedOutside,
                  web: this.options.webTransport,
                  ...(call.name === "bash" ? { shell: this.shellFor(`subagent:${record.id}`, session.workspace) } : {}),
                });
                output = result.output;
                isError = result.isError;
              }
            } else {
              record.activity = summarizeToolCall(call.name, parsed.args, call.arguments) ?? `Running ${call.name}…`;
              this.publishSubagent(session, record, run.runId);
              let permitted = permission === "allow";
              if (permission === "ask") {
                const decision = await this.requestApproval(run, session, call, parsed.args, control);
                if (decision === "deny") {
                  output = `The user denied permission to run "${call.name}". Do not retry this tool call unless the user asks again.`;
                } else {
                  if (decision === "allow_session") this.grantSessionTool(run, session, toolName);
                  permitted = true;
                }
              }
              if (permitted) {
                const result = await executeCoreTool(call.name, parsed.args, {
                  workspace: session.workspace,
                  signal,
                  web: this.options.webTransport,
                  ...(call.name === "bash" ? { shell: this.shellFor(`subagent:${record.id}`, session.workspace) } : {}),
                });
                output = result.output;
                isError = result.isError;
              }
            }
          }
          if (this.subagentStopped(run, control)) break;
          const toolRecord: SubagentMessage = {
            id: newId("msg"),
            role: "tool",
            content: output,
            toolCallId: call.id,
            toolName: call.name,
            createdAt: nowIso(),
          };
          if (isError) toolRecord.isError = true;
          record.messages.push(toolRecord);
          handledCalls.add(call.id);
          const toolChat: ChatMessage = { role: "tool", content: output, toolCallId: call.id, toolName: call.name };
          if (isError) toolChat.isError = true;
          history.push(toolChat);
          this.publishSubagent(session, record, run.runId);
        }
        if (this.subagentStopped(run, control) && this.appendSubagentCancelledTools(record, activeCalls, handledCalls)) {
          this.publishSubagent(session, record, run.runId);
        }
      }
      if (this.subagentStopped(run, control)) {
        record.status = "cancelled";
        record.error = "Cancelled.";
      } else if (completed) {
        record.status = "done";
        record.summary = finalText || "Subagent finished without a written report.";
      } else {
        record.status = "failed";
        record.error = "Subagent stopped before finishing.";
      }
    } catch (err) {
      const stopped =
        this.subagentStopped(run, control) ||
        (err instanceof EngineError && err.code === "cancelled") ||
        (err instanceof ProviderError && err.code === "aborted");
      if (stopped && this.appendSubagentCancelledTools(record, activeCalls, handledCalls)) {
        this.publishSubagent(session, record, run.runId);
      }
      record.status = stopped ? "cancelled" : "failed";
      record.error = stopped ? "Cancelled." : errorMessage(err);
      if (!stopped) {
        this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: record.error, code: errorCode(err) });
      }
    }
    record.finishedAt = nowIso();
    delete record.activity;
    this.subagentRuns.delete(record.id);
    this.disposeShell(`subagent:${record.id}`);
    this.save(session);
    this.emit({ type: "subagent.updated", sessionId: session.id, runId: run.runId, subagent: this.toSubagentSummary(record) });
    return record.status === "done" ? "done" : record.status === "cancelled" ? "cancelled" : "failed";
  }

  private async subagentTool(run: RunContext, session: SessionRecord, args: Record<string, unknown>, toolCallId?: string): Promise<ToolRunResult> {
    const parsed = startSubagentSchema.safeParse(args);
    if (!parsed.success) {
      return { output: `subagent failed: ${parsed.error.issues[0]?.message ?? "invalid arguments"}`, isError: true };
    }
    const task = parsed.data.task.trim();
    if (!task) return { output: 'subagent failed: "task" must not be empty.', isError: true };
    const requestedAccess: SubagentAccess =
      parsed.data.access === "workspace" ? "workspace" : parsed.data.access === "verify" ? "verify" : "research";
    const access: SubagentAccess = run.mode === "plan" ? "research" : requestedAccess;
    const record = this.createSubagentRecord(session, {
      title: parsed.data.title ?? "",
      task,
      access,
      ...(toolCallId ? { toolCallId } : {}),
    });
    this.publishSubagent(session, record, run.runId);
    const control = this.createSubagentControl(run, record);
    this.subagentRuns.set(record.id, control);
    const status = await this.runSubagent(run, session, record, control);
    if (run.mode === "plan" && status === "done") run.planDiscoverySatisfied = true;
    if (run.mode === "build" && status === "done") {
      if (access === "verify") {
        const verdict = verificationVerdict(record.summary);
        if (verdict === "pass") {
          run.verificationDirty = false;
          run.verificationPassed = true;
        } else {
          run.verificationPassed = false;
          run.verificationFailures = (run.verificationFailures ?? 0) + 1;
        }
      } else if (access === "workspace") {
        run.verificationDirty = true;
        run.verificationPassed = false;
      }
    } else if (run.mode === "build" && access === "verify") {
      run.verificationPassed = false;
      run.verificationFailures = (run.verificationFailures ?? 0) + 1;
    }
    if (status === "done") {
      return {
        output: `Subagent "${record.title}" finished (${record.access}).\n\n${record.summary ?? ""}\n\n[Subagent id: ${record.id}]`,
        isError: false,
      };
    }
    if (status === "cancelled") return { output: `Subagent "${record.title}" was cancelled before it finished.`, isError: true };
    return { output: `Subagent "${record.title}" failed: ${record.error ?? "unknown error"}`, isError: true };
  }

  listSubagents(sessionId: string): SubagentSummary[] {
    this.assertReady();
    return this.requireSession(sessionId).subagents.map((record) => this.toSubagentSummary(record));
  }

  getSubagent(sessionId: string, subagentId: string): SubagentDetail {
    this.assertReady();
    const record = this.requireSession(sessionId).subagents.find((item) => item.id === subagentId);
    if (!record) throw new EngineError(`Subagent not found: ${subagentId}`, "subagent_not_found", 404);
    return this.toSubagentDetail(record);
  }

  async startSubagent(sessionId: string, input: StartSubagentInput): Promise<SubagentResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const validated = parseInput(startSubagentSchema, input, "subagent");
    const task = validated.task.trim();
    if (!task) throw new EngineError("Subagent task must not be empty.", "invalid_input", 400);
    if (this.runs.has(sessionId)) {
      throw new EngineError("This session already has an active run. Wait for it to finish or cancel it first.", "session_busy", 409);
    }
    if (!this.providers.has(session.providerId)) {
      throw new EngineError(`Provider "${session.providerId}" is not configured.`, "provider_not_found", 400);
    }
    const mode: "build" | "plan" = session.mode === "plan" ? "plan" : "build";
    const runId = newId("run");
    const run: RunContext = {
      runId,
      sessionId,
      kind: "subagent",
      mode,
      autoApprove: false,
      abort: new AbortController(),
      cancelled: false,
      finished: false,
      approvedTools: new Set<string>(session.approvedTools),
      pendingApprovals: new Map<string, ApprovalEntry>(),
      done: Promise.resolve(),
    };
    this.createRunDone(run);
    this.runs.set(sessionId, run);
    this.runStartedMs.set(runId, Date.now());
    this.runUsage.delete(runId);
    const title = truncateText((validated.title ?? "").trim() || this.deriveTitle(task) || "Subagent", 80);
    try {
      const checkpoint = await this.createCheckpoint(session, run, session.messages.length, `Subagent: ${title}`);
      if (run.cancelled || run.abort.signal.aborted || this.sessions.get(sessionId) !== session) {
        throw new EngineError("Subagent cancelled before it started.", "cancelled", 409);
      }
      if (checkpoint) run.checkpoint = checkpoint;
      if (this.isDefaultTitle(session.title)) {
        const derived = this.deriveTitle(task);
        if (derived) session.title = truncateText(`Agent: ${derived}`, 60);
      }
      if (session.undone.length > 0) session.undone = [];
      const now = nowIso();
      session.messages.push({ id: newId("msg"), role: "user", content: `Delegate to subagent · ${title}\n\n${task}`, createdAt: now });
      session.mode = mode;
      session.status = "running";
      session.lastError = undefined;
      session.updatedAt = now;
      const access: SubagentAccess =
        mode === "plan" ? "research" : validated.access === "workspace" ? "workspace" : validated.access === "verify" ? "verify" : "research";
      const record = this.createSubagentRecord(session, { title, task, access });
      this.save(session);
      this.emitSessionUpdated(session, runId);
      const control = this.createSubagentControl(run, record);
      this.subagentRuns.set(record.id, control);
      void this.executeManagedSubagent(run, session, record, control).finally(() => this.resolveRunDone(run));
      return { subagent: this.toSubagentSummary(record), runId };
    } catch (err) {
      if (this.runs.get(sessionId) === run) this.runs.delete(sessionId);
      this.resolveRunDone(run);
      throw err;
    }
  }

  private async executeManagedSubagent(run: RunContext, session: SessionRecord, record: SubagentRecord, control: SubagentControl): Promise<void> {
    let runStatus: "completed" | "cancelled" | "error" = "completed";
    let runError: string | undefined;
    this.emit({ type: "run.started", sessionId: session.id, runId: run.runId, mode: run.mode, kind: run.kind, title: `Agent: ${record.title}` });
    try {
      const result = await this.runSubagent(run, session, record, control);
      if (result === "cancelled") {
        runStatus = "cancelled";
      } else if (result === "failed") {
        runStatus = "error";
        runError = record.error ?? "Subagent failed.";
      }
      const content =
        result === "done"
          ? (record.summary ?? "Subagent finished.")
          : result === "cancelled"
            ? "Subagent cancelled."
            : `Subagent failed: ${record.error ?? "unknown error"}`;
      const message: Message = { id: newId("msg"), role: "assistant", content, createdAt: nowIso(), model: session.modelId };
      session.messages.push(message);
      session.updatedAt = nowIso();
      this.save(session);
      this.emit({ type: "message.completed", sessionId: session.id, runId: run.runId, message: deepClone(message) });
    } catch (err) {
      if (this.subagentStopped(run, control)) {
        runStatus = "cancelled";
      } else {
        runStatus = "error";
        runError = errorMessage(err);
        this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: runError, code: errorCode(err) });
      }
    }
    try {
      if (run.cancelled && runStatus === "completed") runStatus = "cancelled";
      if (runStatus === "cancelled") session.status = "idle";
      else if (runStatus === "error") {
        session.status = "error";
        session.lastError = runError ?? "Subagent failed.";
      } else {
        session.status = "idle";
      }
      if (run.checkpoint) {
        const snapshot = await snapshotWorkspace(this.home, session.id, session.workspace, run.checkpoint.label);
        if (snapshot.ok) run.checkpoint.afterSha = snapshot.sha;
        else this.emitNotice(session.id, "warning", `Could not record the after-run checkpoint (${snapshot.error}).`, run.runId);
      }
      session.updatedAt = nowIso();
      run.finished = true;
      this.save(session);
      this.runs.delete(session.id);
      this.emitSessionUpdated(session, run.runId);
      this.emit({
        type: "run.completed",
        sessionId: session.id,
        runId: run.runId,
        kind: run.kind,
        status: runStatus,
        queueContinues: session.queue.some((item) => item.status === "queued"),
        ...(runError ? { error: runError } : {}),
      });
      this.clearRunAccounting(run.runId);
      if (!this.closed) void this.dispatchQueue(session.id);
    } catch (err) {
      this.runs.delete(session.id);
      this.clearRunAccounting(run.runId);
      this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: `Failed to finalize subagent: ${errorMessage(err)}` });
      this.emit({ type: "run.completed", sessionId: session.id, runId: run.runId, kind: run.kind, status: "error", error: errorMessage(err) });
    }
  }

  cancelSubagent(sessionId: string, subagentId: string): SubagentSummary {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const record = session.subagents.find((item) => item.id === subagentId);
    if (!record) throw new EngineError(`Subagent not found: ${subagentId}`, "subagent_not_found", 404);
    const control = this.subagentRuns.get(subagentId);
    if (!control) return this.toSubagentSummary(record);
    const entry = this.approvals;
    for (const approvalId of [...control.approvals]) {
      const pending = entry.get(approvalId);
      if (!pending) continue;
      entry.delete(approvalId);
      pending.run.pendingApprovals.delete(approvalId);
      control.approvals.delete(approvalId);
      this.emit({ type: "approval.resolved", sessionId, runId: pending.approval.runId, approvalId, decision: "deny" });
      pending.resolve("deny");
    }
    control.cancelled = true;
    try {
      control.abort.abort();
    } catch {
      void 0;
    }
    return this.toSubagentSummary(record);
  }

  async retrySubagent(sessionId: string, subagentId: string): Promise<SubagentResponse> {
    this.assertReady();
    const record = this.requireSession(sessionId).subagents.find((item) => item.id === subagentId);
    if (!record) throw new EngineError(`Subagent not found: ${subagentId}`, "subagent_not_found", 404);
    if (record.status === "running" || record.status === "queued" || record.status === "waiting") {
      throw new EngineError("This subagent is still running.", "subagent_active", 409);
    }
    return this.startSubagent(sessionId, { title: record.title, task: record.task, access: record.access });
  }

  private normalizePlanTasks(rawTasks: unknown, options: { defaultStatus: TaskStatus; preserveStatus: boolean }): PlanTask[] | undefined {
    if (!Array.isArray(rawTasks)) return undefined;
    const validStatuses: TaskStatus[] = ["pending", "in_progress", "done", "blocked", "cancelled"];
    const tasks: PlanTask[] = [];
    const used = new Set<string>();
    let counter = 0;
    for (const raw of rawTasks) {
      if (!isRecord(raw)) continue;
      const title = typeof raw.title === "string" ? raw.title.trim() : "";
      const description = typeof raw.description === "string" ? raw.description.trim() : "";
      if (!title && !description) continue;
      let id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().replace(/\s+/g, "-").slice(0, 40) : "";
      if (!id || used.has(id)) {
        do {
          counter += 1;
          id = `t${counter}`;
        } while (used.has(id));
      }
      used.add(id);
      const status = options.preserveStatus && validStatuses.includes(raw.status as TaskStatus) ? (raw.status as TaskStatus) : options.defaultStatus;
      const task: PlanTask = {
        id,
        title: title || truncateText(description, 80),
        description: description || title,
        status,
      };
      if (typeof raw.notes === "string" && raw.notes.trim()) task.notes = raw.notes.trim();
      if (typeof raw.owner === "string" && raw.owner.trim()) task.owner = raw.owner.trim();
      const files = toStringArray(raw.files);
      if (files.length > 0) task.files = files;
      const acceptance = toStringArray(raw.acceptance);
      if (acceptance.length > 0) task.acceptance = acceptance;
      const dependsOn = toStringArray(raw.dependsOn);
      if (dependsOn.length > 0) task.dependsOn = dependsOn;
      tasks.push(task);
    }
    if (tasks.length === 0) return undefined;
    const ids = new Set(tasks.map((task) => task.id));
    for (const task of tasks) {
      if (!task.dependsOn) continue;
      const filtered = [...new Set(task.dependsOn.filter((dep) => ids.has(dep) && dep !== task.id))];
      if (filtered.length > 0) task.dependsOn = filtered;
      else delete task.dependsOn;
    }
    return tasks;
  }

  private submitPlanTool(session: SessionRecord, args: Record<string, unknown>, run: RunContext): ToolRunResult {
    if (run.planDiscoveryRequired && !run.planDiscoverySatisfied) {
      return {
        output:
          'submit_plan rejected: this project has not been discovered by a research subagent yet. Call the subagent tool with access "research" first to inspect the project (entry points, relevant feature area, tests/build setup, and risks), then synthesize its findings and call submit_plan.',
        isError: true,
      };
    }
    const goal = typeof args.goal === "string" ? args.goal.trim() : "";
    const summary = typeof args.summary === "string" ? args.summary.trim() : "";
    const tasks = this.normalizePlanTasks(args.tasks, { defaultStatus: "pending", preserveStatus: false });
    if (!goal) return { output: 'submit_plan failed: "goal" must be a non-empty string.', isError: true };
    if (!tasks) return { output: 'submit_plan failed: "tasks" must be a non-empty array of tasks with title and description.', isError: true };
    const now = nowIso();
    const plan: Plan = {
      id: newId("plan"),
      goal,
      summary: summary || goal,
      tasks,
      risks: toStringArray(args.risks),
      createdAt: now,
      updatedAt: now,
    };
    session.plan = plan;
    session.updatedAt = now;
    this.save(session);
    this.emit({ type: "plan.updated", sessionId: session.id, runId: run.runId, plan: deepClone(plan) });
    this.emitSessionUpdated(session, run.runId);
    const lines = [`Plan submitted with ${plan.tasks.length} task${plan.tasks.length === 1 ? "" : "s"}: ${plan.goal}`];
    for (const task of plan.tasks) {
      lines.push(`- [ ] ${task.id}: ${task.title}${task.files && task.files.length > 0 ? ` (files: ${task.files.join(", ")})` : ""}`);
    }
    return { output: lines.join("\n"), isError: false, submittedPlan: true };
  }

  private updateTaskTool(session: SessionRecord, args: Record<string, unknown>, run: RunContext): ToolRunResult {
    const taskId = typeof args.taskId === "string" ? args.taskId.trim() : "";
    const status = typeof args.status === "string" ? args.status : "";
    const validStatuses: TaskStatus[] = ["pending", "in_progress", "done", "blocked", "cancelled"];
    if (!session.plan) {
      return { output: "update_task failed: this session has no plan. Present a plan in Plan mode first.", isError: true };
    }
    if (!taskId) return { output: "update_task failed: taskId is required.", isError: true };
    if (!validStatuses.includes(status as TaskStatus)) {
      return { output: `update_task failed: status must be one of ${validStatuses.join(", ")}.`, isError: true };
    }
    const task = session.plan.tasks.find((item) => item.id === taskId);
    if (!task) {
      return { output: `update_task failed: task "${taskId}" does not exist. Available tasks: ${session.plan.tasks.map((item) => item.id).join(", ")}.`, isError: true };
    }
    task.status = status as TaskStatus;
    const notes = typeof args.notes === "string" ? args.notes.trim() : undefined;
    if (notes !== undefined) task.notes = notes;
    const now = nowIso();
    if (isPlanComplete(session.plan)) {
      session.plan.updatedAt = now;
      const planId = session.plan.id;
      const completedPlan = deepClone(session.plan);
      session.plan = undefined;
      session.planHistory = appendPlanHistory(session.planHistory, completedPlan);
      session.updatedAt = now;
      this.save(session);
      this.emit({ type: "plan.cleared", sessionId: session.id, runId: run.runId, planId, plan: completedPlan });
      this.emitSessionUpdated(session, run.runId);
      return {
        output: `Task ${taskId} "${task.title}" -> ${status}.${notes ? `\nNotes: ${notes}` : ""}\nAll tasks are done, so the current plan has been cleared. Do not call update_task again; finish with a concise summary of what was completed and verified.`,
        isError: false,
      };
    }
    session.plan.updatedAt = now;
    session.updatedAt = now;
    this.save(session);
    this.emit({ type: "plan.updated", sessionId: session.id, runId: run.runId, plan: deepClone(session.plan) });
    this.emitSessionUpdated(session, run.runId);
    return {
      output: `Task ${taskId} "${task.title}" -> ${status}.${notes ? `\nNotes: ${notes}` : ""}`,
      isError: false,
    };
  }

  private async performCompaction(
    session: SessionRecord,
    reason: "auto" | "manual",
    options: {
      provider?: ProviderConfig;
      adapter?: ProviderAdapter;
      modelId?: string;
      signal?: AbortSignal;
      instructions?: string;
      runId?: string;
    },
  ): Promise<CompactionRecord> {
    const messages = session.messages;
    const cut = computeCompactionCut(messages);
    if (cut <= 0) {
      throw new EngineError("There is nothing to compact yet. Exchange a few more messages first.", "nothing_to_compact", 400);
    }
    const beforeContext = this.buildContext(session);
    const beforeTokens = estimateContextTokens(beforeContext.messages, beforeContext.tools);
    this.emit({ type: "compaction.started", sessionId: session.id, runId: options.runId, reason, beforeTokens });
    const prefix = messages.slice(0, cut);
    const fallback = fallbackCompactionSummary(prefix, session.plan, session.pinnedFacts);
    let llmSummary: CompactionSummary | undefined;
    if (options.adapter) {
      const abortSignal = options.signal ?? AbortSignal.timeout(60000);
      try {
        const request: ChatRequest = {
          model: options.modelId ?? session.modelId,
          messages: [
            { role: "system", content: buildCompactionSystemPrompt() },
            { role: "user", content: buildCompactionUserPrompt(prefix, session.plan, options.instructions) },
          ],
          tools: [],
        };
        let summaryText = "";
        let usage: Usage | undefined;
        let providerMeta: ProviderMeta | undefined;
        for await (const event of options.adapter.stream(request, abortSignal)) {
          if (abortSignal.aborted) throw new EngineError("Compaction cancelled.", "cancelled", 409);
          if (event.type === "text_delta") summaryText += event.delta;
          else if (event.type === "usage") usage = { ...event.usage };
          else if (event.type === "error") throw new ProviderError(event.message, event.code ?? "provider_error");
          else if (event.type === "done") {
            if (event.usage) usage = { ...event.usage };
            if (event.providerMeta) providerMeta = { ...event.providerMeta };
            break;
          }
        }
        if (abortSignal.aborted) throw new EngineError("Compaction cancelled.", "cancelled", 409);
        if (usage) {
          const modelId = options.modelId ?? session.modelId;
          this.finalizeStepUsage(
            usage,
            providerMeta,
            undefined,
            options.provider
              ? {
                  provider: options.provider,
                  sessionId: session.id,
                  runId: options.runId,
                  model: modelId,
                  eventKey: `compaction:${options.runId ?? "manual"}:${cut}:${newId("cmp")}`,
                }
              : undefined,
          );
        }
        llmSummary = parseCompactionSummary(summaryText);
      } catch (err) {
        if (options.signal?.aborted) {
          throw err instanceof EngineError ? err : new EngineError("Compaction cancelled.", "cancelled", 409);
        }
        llmSummary = undefined;
      }
    }
    const summary = mergeCompactionSummaries(llmSummary, fallback);
    const previousUpTo = session.compactedUpTo > 0 && session.compactions.length > 0 ? session.compactedUpTo : 0;
    const record: CompactionRecord = {
      id: newId("cmp"),
      reason,
      summary,
      beforeTokens,
      afterTokens: 0,
      removedMessageCount: Math.max(0, cut - previousUpTo),
      createdAt: nowIso(),
    };
    session.compactions.push(record);
    session.compactedUpTo = cut;
    const afterContext = this.buildContext(session);
    record.afterTokens = estimateContextTokens(afterContext.messages, afterContext.tools);
    session.contextTokens = record.afterTokens;
    session.updatedAt = nowIso();
    this.save(session);
    this.emit({ type: "compaction.completed", sessionId: session.id, runId: options.runId, compaction: deepClone(record) });
    this.emitSessionUpdated(session, options.runId);
    return record;
  }

  async compact(sessionId: string, input?: CompactInput): Promise<{ compaction: CompactionRecord; session: Session }> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const validated = parseInput(compactSchema, input ?? {}, "compaction");
    if (this.runs.has(sessionId)) throw new EngineError("Cannot compact a session while it is running.", "session_busy", 409);
    const provider = this.providers.get(session.providerId);
    if (!provider) throw new EngineError(`Provider "${session.providerId}" is not configured.`, "provider_not_found", 400);
    const adapter = this.adapterFor(provider);
    const record = await this.performCompaction(session, "manual", {
      provider,
      adapter,
      modelId: session.modelId,
      instructions: validated.instructions,
    });
    return { compaction: deepClone(record), session: this.toSession(session) };
  }

  private statusAfterHistoryChange(): SessionStatus {
    return "idle";
  }

  /** Changed files and unified diffs for the whole session or the latest applied run, derived from shadow checkpoints. */
  async getSessionChanges(sessionId: string, scope: "session" | "run" = "session"): Promise<SessionChanges> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const applied = session.checkpoints.filter((checkpoint) => Boolean(checkpoint.afterSha));
    if (applied.length === 0) {
      return { scope, files: [], truncated: false, createdAt: nowIso() };
    }
    const first = applied[0];
    const last = applied[applied.length - 1];
    const baseSha = scope === "run" ? last.beforeSha : first.beforeSha;
    const headSha = last.afterSha as string;
    try {
      return await diffShadowCheckpoints(this.home, session.id, session.workspace, baseSha, headSha, scope);
    } catch (err) {
      throw new EngineError(`Could not read session changes: ${errorMessage(err)}`, "changes_unavailable", 500);
    }
  }

  async undo(sessionId: string): Promise<UndoRedoResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    if (this.runs.has(sessionId)) throw new EngineError("Cannot undo while the session is running.", "session_busy", 409);
    let index = -1;
    for (let i = session.checkpoints.length - 1; i >= 0; i--) {
      if (session.checkpoints[i].afterSha) {
        index = i;
        break;
      }
    }
    if (index === -1) {
      this.emitNotice(sessionId, "warning", "Nothing to undo: no applied checkpoint is available for this session.");
      return { session: this.toSession(session), restored: false };
    }
    const checkpoint = session.checkpoints[index];
    const afterSha = checkpoint.afterSha;
    if (!afterSha) {
      this.emitNotice(sessionId, "warning", "Nothing to undo: the latest checkpoint has no recorded snapshot.");
      return { session: this.toSession(session), restored: false };
    }
    const restoredWorkspace = await restoreWorkspace(this.home, session.id, session.workspace, checkpoint.beforeSha);
    if (!restoredWorkspace.ok) {
      this.emitNotice(sessionId, "error", `Undo could not restore the workspace: ${restoredWorkspace.error}`);
      return { session: this.toSession(session), restored: false };
    }
    const messageIndex = Math.max(0, Math.min(checkpoint.messageIndex, session.messages.length));
    const removed = session.messages.slice(messageIndex);
    const record: UndoneRecord = {
      checkpoint: deepClone(checkpoint),
      messages: deepClone(removed),
      afterSha,
      undoneAt: nowIso(),
      compactedUpTo: session.compactedUpTo,
      planState: true,
      ...(session.plan ? { plan: deepClone(session.plan) } : {}),
      ...(session.planHistory?.length ? { planHistory: deepClone(session.planHistory) } : {}),
    };
    session.undone.push(record);
    session.checkpoints.splice(index, 1);
    session.messages = session.messages.slice(0, messageIndex);
    if (removed.length > 0) this.rewindPlans(session, removed[0].createdAt);
    if (session.compactedUpTo > session.messages.length) session.compactedUpTo = session.messages.length;
    session.status = this.statusAfterHistoryChange();
    session.updatedAt = nowIso();
    this.save(session);
    this.emitSessionUpdated(session);
    this.emitNotice(sessionId, "info", `Undid "${checkpoint.label}": restored the workspace and removed ${removed.length} message${removed.length === 1 ? "" : "s"}.`);
    return { session: this.toSession(session), restored: true };
  }

  async redo(sessionId: string): Promise<UndoRedoResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    if (this.runs.has(sessionId)) throw new EngineError("Cannot redo while the session is running.", "session_busy", 409);
    const record = session.undone[session.undone.length - 1];
    if (!record) {
      this.emitNotice(sessionId, "warning", "Nothing to redo for this session.");
      return { session: this.toSession(session), restored: false };
    }
    const restoredWorkspace = await restoreWorkspace(this.home, session.id, session.workspace, record.afterSha);
    if (!restoredWorkspace.ok) {
      this.emitNotice(sessionId, "error", `Redo could not restore the workspace: ${restoredWorkspace.error}`);
      return { session: this.toSession(session), restored: false };
    }
    session.undone.pop();
    session.messages = [...session.messages, ...deepClone(record.messages)];
    if (record.planState) {
      if (record.plan) session.plan = deepClone(record.plan);
      else delete session.plan;
      if (record.planHistory?.length) session.planHistory = deepClone(record.planHistory);
      else delete session.planHistory;
    }
    session.compactedUpTo = Math.min(record.compactedUpTo, session.messages.length);
    session.checkpoints.push(deepClone(record.checkpoint));
    session.status = this.statusAfterHistoryChange();
    session.updatedAt = nowIso();
    this.save(session);
    this.emitSessionUpdated(session);
    this.emitNotice(sessionId, "info", `Redid "${record.checkpoint.label}": restored the workspace and ${record.messages.length} message${record.messages.length === 1 ? "" : "s"}.`);
    return { session: this.toSession(session), restored: true };
  }

  private cancelRun(run: RunContext): void {
    if (run.cancelled) return;
    run.cancelled = true;
    try {
      run.abort.abort();
    } catch {
      void 0;
    }
    for (const [approvalId, entry] of [...run.pendingApprovals.entries()]) {
      run.pendingApprovals.delete(approvalId);
      this.approvals.delete(approvalId);
      this.emit({ type: "approval.resolved", sessionId: run.sessionId, runId: run.runId, approvalId, decision: "deny" });
      entry.reject(new EngineError(CANCELLED_RUN_MESSAGE, "cancelled", 409));
    }
  }

  async cancel(sessionId: string): Promise<void> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const now = nowIso();
    let queueChanged = false;
    for (const item of session.queue) {
      if (item.status === "queued" || item.status === "sending") {
        item.status = "cancelled";
        item.error = "Stopped with the current run.";
        item.finishedAt = now;
        queueChanged = true;
      }
    }
    if (queueChanged) {
      session.updatedAt = now;
      this.save(session);
      this.emitQueue(session);
    }
    const run = this.runs.get(sessionId);
    if (!run) {
      if (session.status === "waiting" && !queueChanged) {
        session.status = "idle";
        session.updatedAt = now;
        this.save(session);
        this.emitSessionUpdated(session);
      }
      return;
    }
    if (run.finished) return;
    this.cancelRun(run);
    await Promise.race([run.done.catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, 5000))]);
  }

  async waitForIdle(sessionId: string, timeoutMs = 30000): Promise<void> {
    this.assertReady();
    const started = Date.now();
    while (true) {
      const run = this.runs.get(sessionId);
      if (!run) return;
      const remaining = timeoutMs - (Date.now() - started);
      if (remaining <= 0) {
        throw new EngineError(`Timed out after ${timeoutMs} ms waiting for session ${sessionId} to become idle.`, "wait_timeout", 408);
      }
      await Promise.race([
        run.done.catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, Math.min(remaining, 20))),
      ]);
    }
  }

  async runSwarm(sessionId: string, input: RunSwarmInput): Promise<SendMessageResponse> {
    this.assertReady();
    const session = this.requireSession(sessionId);
    const validated = parseInput(swarmSchema, input, "swarm");
    const goal = validated.goal.trim();
    if (!goal) throw new EngineError("Swarm goal must not be empty.", "invalid_input", 400);
    if (this.runs.has(sessionId)) {
      throw new EngineError("This session already has an active run. Wait for it to finish or cancel it first.", "session_busy", 409);
    }
    const provider = this.providers.get(session.providerId);
    if (!provider) throw new EngineError(`Provider "${session.providerId}" is not configured.`, "provider_not_found", 400);
    const concurrency = Math.min(8, Math.max(1, validated.concurrency ?? this.config.swarmConcurrency ?? 3));
    const runId = newId("run");
    const run: RunContext = {
      runId,
      sessionId,
      kind: "swarm",
      mode: "swarm",
      autoApprove: true,
      abort: new AbortController(),
      cancelled: false,
      finished: false,
      approvedTools: new Set<string>(),
      pendingApprovals: new Map<string, ApprovalEntry>(),
      done: Promise.resolve(),
    };
    const now = nowIso();
    session.mode = "swarm";
    session.status = "running";
    session.lastError = undefined;
    session.swarm = undefined;
    session.undone = [];
    if (this.isDefaultTitle(session.title)) {
      const title = truncateText(`Swarm: ${goal.replace(/\s+/g, " ").trim()}`, 60);
      if (title) session.title = title;
    }
    session.messages.push({ id: newId("msg"), role: "user", content: goal, createdAt: now });
    session.updatedAt = now;
    this.createRunDone(run);
    this.runs.set(sessionId, run);
    this.runStartedMs.set(runId, Date.now());
    this.runUsage.delete(runId);
    this.save(session);
    this.emitSessionUpdated(session, runId);
    void this.executeSwarm(run, session, goal, concurrency).finally(() => this.resolveRunDone(run));
    return { sessionId, runId };
  }

  private publishSwarm(session: SessionRecord, run?: RunContext): void {
    if (!session.swarm) return;
    this.save(session);
    this.emit({ type: "swarm.updated", sessionId: session.id, runId: run?.runId, swarm: deepClone(session.swarm) });
    this.emitSessionUpdated(session, run?.runId);
  }

  private async cleanupSwarmWorktrees(
    session: SessionRecord,
    swarm: SwarmState,
    created: Array<{ worktree: string; branch: string }>,
    isolation?: SwarmIsolation,
  ): Promise<void> {
    const workspace = session.workspace;
    const gitOptions: { cwd: string; env?: Record<string, string> } = { cwd: workspace };
    if (isolation?.env) gitOptions.env = isolation.env;
    for (const entry of created) {
      await runGit(["worktree", "remove", "--force", entry.worktree], gitOptions);
      if (existsSync(entry.worktree)) forceRemoveDir(entry.worktree);
      await runGit(["branch", "-D", entry.branch], gitOptions);
    }
    if (created.length > 0) await runGit(["worktree", "prune"], gitOptions);
    const dir = path.join(this.home, "worktrees", swarm.id);
    if (existsSync(dir)) forceRemoveDir(dir);
    if (isolation?.repoDir && existsSync(isolation.repoDir)) forceRemoveDir(isolation.repoDir);
  }

  private async planSwarmTasks(
    run: RunContext,
    session: SessionRecord,
    adapter: ProviderAdapter,
    goal: string,
    modelInfo: ModelInfo | undefined,
  ): Promise<SwarmTaskSpec[]> {
    const signal = run.abort.signal;
    const request: ChatRequest = {
      model: session.modelId,
      messages: [
        { role: "system", content: this.withSessionSkills(session, buildSwarmPlannerSystemPrompt()) },
        { role: "user", content: buildSwarmPlannerUserPrompt(goal) },
      ],
      tools: [],
    };
    let text = "";
    let usage: Usage | undefined;
    let providerMeta: ProviderMeta | undefined;
    try {
      for await (const event of adapter.stream(request, signal)) {
        if (run.cancelled || signal.aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
        if (event.type === "text_delta") text += event.delta;
        else if (event.type === "usage") usage = { ...event.usage };
        else if (event.type === "done") {
          if (event.usage) usage = { ...event.usage };
          if (event.providerMeta) providerMeta = { ...event.providerMeta };
        } else if (event.type === "error") throw new ProviderError(event.message, event.code ?? "provider_error");
      }
    } catch (err) {
      const aborted = run.cancelled || signal.aborted || (err instanceof ProviderError && err.code === "aborted");
      if (aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
      this.emitNotice(session.id, "warning", `Swarm planner call failed (${errorMessage(err)}). Falling back to a single task.`, run.runId);
    }
    if (usage) {
      const provider = this.providers.get(session.providerId);
      const finalized = this.finalizeStepUsage(
        usage,
        providerMeta,
        modelInfo,
        provider
          ? {
              provider,
              sessionId: session.id,
              runId: run.runId,
              model: session.modelId,
              eventKey: `swarm-planner:${run.runId}:${newId("plan")}`,
            }
          : undefined,
      );
      this.addUsage(session, finalized, run.runId);
    }
    const rawTasks = parseSwarmPlan(text);
    if (rawTasks.length === 0) {
      this.emitNotice(session.id, "warning", "The swarm planner did not return a usable task list; falling back to a single task.", run.runId);
    }
    return normalizeSwarmTasks(rawTasks, goal);
  }

  private async runSwarmWorker(
    run: RunContext,
    session: SessionRecord,
    swarm: SwarmState,
    worker: SwarmWorker,
    task: SwarmTaskSpec,
    adapter: ProviderAdapter,
    modelInfo: ModelInfo | undefined,
    createdWorktrees: Array<{ worktree: string; branch: string }>,
    isolation: SwarmIsolation,
  ): Promise<void> {
    const signal = run.abort.signal;
    const publish = () => this.publishSwarm(session, run);
    const finish = (status: SwarmWorkerStatus, extra?: { summary?: string; error?: string }) => {
      this.disposeShell(`swarm:${worker.id}`);
      worker.status = status;
      worker.finishedAt = nowIso();
      if (extra?.summary !== undefined) worker.summary = extra.summary;
      if (extra?.error !== undefined) worker.error = extra.error;
      publish();
    };
    const branch = worker.branch ?? "";
    const worktree = worker.worktree ?? "";
    if (!branch || !worktree) {
      finish("failed", { error: "Worker is missing a branch or worktree path." });
      return;
    }
    try {
      mkdirSync(path.dirname(worktree), { recursive: true });
    } catch (err) {
      finish("failed", { error: `Could not prepare the worktree directory: ${errorMessage(err)}` });
      return;
    }
    const addOptions: { cwd: string; env?: Record<string, string> } = { cwd: session.workspace };
    if (isolation.env) addOptions.env = isolation.env;
    const add = await runGit(["worktree", "add", "-b", branch, worktree, "HEAD"], addOptions);
    if (add.exitCode !== 0) {
      finish("failed", { error: `Could not create worktree: ${(add.stderr || add.stdout || "git worktree add failed").slice(0, 400)}` });
      return;
    }
    createdWorktrees.push({ worktree, branch });
    try {
      if (run.cancelled || signal.aborted) {
        finish("cancelled", { error: "Swarm cancelled." });
        return;
      }
      const systemPrompt = this.withSessionSkills(session, buildSwarmWorkerSystemPrompt(task, worktree, swarm.goal));
      const history: Message[] = [{ id: newId("msg"), role: "user", content: buildSwarmWorkerUserPrompt(task, swarm.goal), createdAt: nowIso() }];
      const toolDefinitions = toolDefinitionsForNames(SWARM_WORKER_TOOL_NAMES);
      const swarmProvider = this.providers.get(session.providerId);
      const thinkingSupported = swarmProvider ? this.knownThinkingSupport(swarmProvider, modelInfo) === "supported" : false;
      let lastText = "";
      let failure: string | undefined;
      let steps = 0;
      const toolHistory: string[] = [];
      for (;;) {
        if (run.cancelled || signal.aborted) break;
        if (steps >= this.stepLimits.swarmWorker) {
          failure = `Worker stopped after ${this.stepLimits.swarmWorker} steps without finishing.`;
          break;
        }
        steps += 1;
        const request = this.withReasoning(
          { model: session.modelId, messages: this.buildMessagesFromHistory(systemPrompt, history), tools: toolDefinitions },
          session,
          thinkingSupported,
        );
        let text = "";
        const callMap = new Map<number, { id: string; name: string; arguments: string }>();
        let usage: Usage | undefined;
        let providerMeta: ProviderMeta | undefined;
        let stepError: unknown;
        let hasStepError = false;
        try {
          for await (const event of adapter.stream(request, signal)) {
            if (run.cancelled || signal.aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
            switch (event.type) {
              case "text_delta":
                text += event.delta;
                break;
              case "reasoning_delta":
                break;
              case "tool_call_delta": {
                const current = callMap.get(event.index) ?? { id: "", name: "", arguments: "" };
                if (event.id && !current.id) current.id = event.id;
                if (event.name) current.name += event.name;
                if (event.argumentsDelta) current.arguments += event.argumentsDelta;
                callMap.set(event.index, current);
                break;
              }
              case "usage":
                usage = { ...event.usage };
                break;
              case "done":
                if (event.usage) usage = { ...event.usage };
                if (event.providerMeta) providerMeta = { ...event.providerMeta };
                break;
              case "error":
                throw new ProviderError(event.message, event.code ?? "provider_error");
            }
          }
          if (run.cancelled || signal.aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
        } catch (err) {
          stepError = err;
          hasStepError = true;
        }
        if (hasStepError) {
          // Only a swarm cancel counts as cancelled; provider/stream errors (including
          // provider-side aborts or timeouts) fail the worker instead of committing.
          if (run.cancelled || signal.aborted) break;
          failure = errorMessage(stepError);
          break;
        }
        if (usage) {
          const finalized = this.finalizeStepUsage(
            usage,
            providerMeta,
            modelInfo,
            swarmProvider
              ? {
                  provider: swarmProvider,
                  sessionId: session.id,
                  runId: run.runId,
                  model: session.modelId,
                  eventKey: `swarm-worker:${run.runId}:${worker.id}:${newId("step")}`,
                }
              : undefined,
          );
          worker.usage = addUsageTotals(worker.usage, finalized);
          this.addUsage(session, finalized, run.runId);
        }
        const calls: ToolCall[] = [...callMap.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, call]) => ({ id: call.id || newId("call"), name: call.name.trim(), arguments: call.arguments }))
          .filter((call) => call.name.length > 0);
        if (calls.length > 0) {
          toolHistory.push(toolBatchSignature(calls));
          if (repeatedToolCycle(toolHistory) > 0) {
            failure = `Worker stopped: it repeated the same tool calls ${TOOL_LOOP_REPEATS} times without making progress.`;
            break;
          }
        }
        const assistant: Message = { id: newId("msg"), role: "assistant", content: text, createdAt: nowIso(), model: session.modelId };
        if (calls.length > 0) assistant.toolCalls = calls;
        history.push(assistant);
        if (text.trim()) lastText = text.trim();
        if (calls.length === 0) break;
        for (const call of calls) {
          if (run.cancelled || signal.aborted) break;
          const parsed = this.parseToolArguments(call);
          let output: string;
          let isError: boolean;
          if (!parsed.args) {
            output = `Invalid JSON arguments for tool "${call.name}": ${parsed.error ?? "expected a JSON object"}`;
            isError = true;
          } else if (!CORE_TOOL_NAMES.includes(call.name as ToolName)) {
            output = `Unknown or unavailable tool: ${call.name}. Available tools: ${SWARM_WORKER_TOOL_NAMES.join(", ")}.`;
            isError = true;
          } else {
            const permission = this.config.permissions[call.name as keyof ProviderPermissions] ?? "ask";
            if (permission === "deny") {
              output = `Tool "${call.name}" is denied by the current permission settings.`;
              isError = true;
            } else {
              const result = await executeCoreTool(call.name, parsed.args, {
                workspace: worktree,
                signal,
                web: this.options.webTransport,
                ...(call.name === "bash" ? { shell: this.shellFor(`swarm:${worker.id}`, worktree) } : {}),
              });
              output = result.output;
              isError = result.isError;
            }
          }
          const toolMessage: Message = {
            id: newId("msg"),
            role: "tool",
            content: output,
            toolCallId: call.id,
            toolName: call.name,
            createdAt: nowIso(),
          };
          if (isError) toolMessage.isError = true;
          history.push(toolMessage);
        }
        if (run.cancelled || signal.aborted) break;
      }
      if (run.cancelled || signal.aborted) {
        finish("cancelled", { error: "Swarm cancelled." });
        return;
      }
      if (failure) {
        finish("failed", { error: failure });
        return;
      }
      const commit = await commitWorktreeChanges(worktree, `uncensoredcode swarm ${swarm.id}: ${worker.title}`);
      if (!commit.ok) {
        finish("failed", { error: `Could not commit worker changes: ${commit.error}` });
        return;
      }
      finish("done", { summary: lastText || "Worker finished without a written summary." });
    } catch (err) {
      if (run.cancelled || signal.aborted) finish("cancelled", { error: "Swarm cancelled." });
      else finish("failed", { error: errorMessage(err) });
    }
  }

  private async scheduleSwarmWorkers(
    run: RunContext,
    session: SessionRecord,
    swarm: SwarmState,
    adapter: ProviderAdapter,
    modelInfo: ModelInfo | undefined,
    createdWorktrees: Array<{ worktree: string; branch: string }>,
    isolation: SwarmIsolation,
  ): Promise<void> {
    const signal = run.abort.signal;
    const running = new Map<string, Promise<void>>();
    const byTask = new Map(swarm.workers.map((worker) => [worker.taskId, worker]));
    const isStopped = () => run.cancelled || signal.aborted;
    try {
      while (true) {
        if (isStopped()) break;
        let changed = true;
        while (changed) {
          changed = false;
          for (const worker of swarm.workers) {
            if (worker.status !== "queued") continue;
            const failedDep = worker.dependsOn.find((dep) => {
              const dependency = byTask.get(dep);
              return dependency !== undefined && ["failed", "cancelled", "conflict", "blocked"].includes(dependency.status);
            });
            if (failedDep) {
              worker.status = "blocked";
              worker.error = `Dependency ${failedDep} did not complete successfully.`;
              worker.finishedAt = nowIso();
              changed = true;
              this.publishSwarm(session, run);
            }
          }
        }
        const ready = swarm.workers.filter(
          (worker) => worker.status === "queued" && worker.dependsOn.every((dep) => byTask.get(dep)?.status === "done"),
        );
        while (ready.length > 0 && running.size < swarm.concurrency) {
          if (isStopped()) break;
          const worker = ready.shift();
          if (!worker) break;
          worker.status = "running";
          worker.startedAt = nowIso();
          this.publishSwarm(session, run);
          const task: SwarmTaskSpec = {
            id: worker.taskId,
            title: worker.title,
            description: worker.description,
            role: worker.role,
            files: [...worker.files],
            acceptance: [...worker.acceptance],
            dependsOn: [...worker.dependsOn],
          };
          const promise = this.runSwarmWorker(run, session, swarm, worker, task, adapter, modelInfo, createdWorktrees, isolation)
            .catch((err) => {
              if (worker.status === "running") {
                worker.status = isStopped() ? "cancelled" : "failed";
                worker.error = errorMessage(err);
                worker.finishedAt = nowIso();
                this.publishSwarm(session, run);
              }
            })
            .finally(() => {
              running.delete(worker.taskId);
            });
          running.set(worker.taskId, promise);
        }
        if (running.size === 0) break;
        await Promise.race([...running.values()]);
      }
    } finally {
      await Promise.allSettled([...running.values()]);
      for (const worker of swarm.workers) {
        if (worker.status === "queued") {
          worker.status = isStopped() ? "cancelled" : "blocked";
          worker.error = isStopped() ? "Swarm cancelled." : "Dependencies could not be satisfied.";
          worker.finishedAt = nowIso();
        }
      }
    }
  }

  private async applyShadowSwarmChanges(workspace: string, isolation: SwarmIsolation, integrationCwd: string): Promise<void> {
    const baseSha = isolation.baseSha ?? "";
    const diff = await runGit(["diff", "--name-status", "--no-renames", "-z", baseSha, "HEAD"], { cwd: integrationCwd });
    if (diff.exitCode !== 0) {
      throw new EngineError(`Could not compute the merged swarm changes: ${diff.stderr || diff.stdout || "git diff failed"}`, "swarm_git_error", 500);
    }
    const tokens = diff.stdout.split("\0").filter((token) => token.length > 0);
    const workspaceRoot = path.resolve(workspace);
    const integrationRoot = path.resolve(integrationCwd);
    const changes: Array<{ status: string; file: string; source: string; target: string }> = [];
    for (let index = 0; index + 1 < tokens.length; index += 2) {
      const status = tokens[index].replace(/^:/, "").trim().charAt(0);
      const file = tokens[index + 1];
      if (!status || !file) continue;
      const target = path.resolve(workspaceRoot, file);
      const targetRelative = path.relative(workspaceRoot, target);
      const source = path.resolve(integrationRoot, file);
      const sourceRelative = path.relative(integrationRoot, source);
      if (!targetRelative || targetRelative.startsWith("..") || path.isAbsolute(targetRelative) || !sourceRelative || sourceRelative.startsWith("..") || path.isAbsolute(sourceRelative)) {
        throw new EngineError(`Refusing to apply an unsafe swarm path: ${file}`, "swarm_git_error", 500);
      }
      changes.push({ status, file, source, target });
    }
    for (const change of changes) {
      if (change.status !== "D" && !existsSync(change.source)) {
        throw new EngineError(`Merged swarm file is missing from the integration workspace: ${change.file}`, "swarm_git_error", 500);
      }
      if (existsSync(change.target) && statSync(change.target).isDirectory()) {
        throw new EngineError(`Cannot apply merged swarm file because a directory exists at ${change.file}.`, "swarm_git_error", 409);
      }
    }
    for (const change of changes) {
      if (change.status === "D") {
        if (existsSync(change.target)) rmSync(change.target, { force: true });
        continue;
      }
      mkdirSync(path.dirname(change.target), { recursive: true });
      copyFileSync(change.source, change.target);
    }
  }

  private async executeSwarm(run: RunContext, session: SessionRecord, goal: string, concurrency: number): Promise<void> {
    const signal = run.abort.signal;
    let runStatus: "completed" | "cancelled" | "error" = "completed";
    let runError: string | undefined;
    let summaryMessage: Message | undefined;
    const swarm: SwarmState = {
      id: newId("sw"),
      goal,
      status: "planning",
      concurrency,
      workers: [],
      startedAt: nowIso(),
    };
    session.swarm = swarm;
    session.updatedAt = nowIso();
    this.emit({ type: "run.started", sessionId: session.id, runId: run.runId, mode: "swarm", kind: run.kind, title: truncateText(goal.replace(/\s+/g, " ").trim(), 80) });
    this.publishSwarm(session, run);
    const createdWorktrees: Array<{ worktree: string; branch: string }> = [];
    const isolation: SwarmIsolation = { mode: "git" };
    try {
      const provider = this.providers.get(session.providerId);
      if (!provider) {
        throw new EngineError(`Provider "${session.providerId}" is no longer configured.`, "provider_not_found", 400);
      }
      const adapter = this.adapterFor(provider);
      const modelInfo = await this.resolveModelInfo(provider, adapter, session.modelId);
      const tasks = await this.planSwarmTasks(run, session, adapter, goal, modelInfo);
      if (run.cancelled || signal.aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
      for (const task of tasks) {
        const segment = safeSegment(task.id);
        const branch = `uncensoredcode/swarm-${swarm.id}-${segment}`;
        const worktree = path.join(this.home, "worktrees", swarm.id, segment);
        swarm.workers.push({
          id: `w-${swarm.id}-${task.id}`,
          taskId: task.id,
          title: task.title,
          role: task.role,
          description: task.description,
          status: "queued",
          files: [...task.files],
          dependsOn: [...task.dependsOn],
          acceptance: [...task.acceptance],
          branch,
          worktree,
        });
      }
      this.publishSwarm(session, run);
      const repoCheck = await runGit(["rev-parse", "--is-inside-work-tree"], { cwd: session.workspace });
      let useNativeGit = repoCheck.exitCode === 0 && repoCheck.stdout.trim() === "true";
      if (useNativeGit) {
        const headCheck = await runGit(["rev-parse", "--verify", "HEAD"], { cwd: session.workspace });
        const statusCheck = await runGit(["status", "--porcelain"], { cwd: session.workspace });
        useNativeGit = headCheck.exitCode === 0 && statusCheck.exitCode === 0 && statusCheck.stdout.trim() === "";
      }
      if (!useNativeGit) {
        try {
          const shadow = await prepareShadowSwarmRepo(this.home, swarm.id, session.workspace);
          isolation.mode = "shadow";
          isolation.env = shadow.env;
          isolation.repoDir = shadow.repoDir;
          isolation.baseSha = shadow.baseSha;
        } catch (err) {
          throw new EngineError(`Could not prepare an isolated workspace for this swarm: ${errorMessage(err)}`, "swarm_git_error", 500);
        }
      }
      swarm.status = "running";
      this.publishSwarm(session, run);
      await this.scheduleSwarmWorkers(run, session, swarm, adapter, modelInfo, createdWorktrees, isolation);
      if (run.cancelled || signal.aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
      swarm.status = "integrating";
      this.publishSwarm(session, run);
      const cleanOptions: { cwd: string; env?: Record<string, string> } = { cwd: session.workspace };
      if (isolation.env) cleanOptions.env = isolation.env;
      const cleanCheck = await runGit(["status", "--porcelain"], cleanOptions);
      if (cleanCheck.exitCode === 0 && cleanCheck.stdout.trim() !== "") {
        throw new EngineError(
          "Swarm integration needs the workspace to stay unchanged while workers run, but files changed in the meantime. Revert or commit those changes and run the swarm again.",
          "swarm_dirty_workspace",
          409,
        );
      }
      let integrationCwd = session.workspace;
      if (isolation.mode === "shadow") {
        const integration = {
          worktree: path.join(this.home, "worktrees", swarm.id, "_integration"),
          branch: `uncensoredcode/swarm-${swarm.id}-integration`,
        };
        const addIntegration = await runGit(
          ["worktree", "add", "-b", integration.branch, integration.worktree, isolation.baseSha ?? "HEAD"],
          cleanOptions,
        );
        if (addIntegration.exitCode !== 0) {
          throw new EngineError(
            `Could not create the swarm integration worktree: ${(addIntegration.stderr || addIntegration.stdout || "git worktree add failed").slice(0, 400)}`,
            "swarm_git_error",
            500,
          );
        }
        createdWorktrees.push(integration);
        integrationCwd = integration.worktree;
      }
      const ordered = topologicalOrder(swarm.workers);
      const merged: SwarmWorker[] = [];
      let conflictWorker: SwarmWorker | undefined;
      for (const worker of ordered) {
        if (worker.status !== "done") continue;
        if (run.cancelled || signal.aborted) throw new EngineError("Swarm cancelled.", "cancelled", 409);
        const branch = worker.branch ?? "";
        const merge = await runGit([...GIT_IDENTITY_ARGS, "merge", "--no-edit", branch], { cwd: integrationCwd });
        if (merge.exitCode === 0) {
          merged.push(worker);
        } else {
          await runGit(["merge", "--abort"], { cwd: integrationCwd });
          const detail = (merge.stderr || merge.stdout || "git merge failed").replace(/\s+/g, " ").slice(0, 400);
          worker.status = "conflict";
          worker.error = `Merge conflict while integrating ${branch}: ${detail}`;
          worker.finishedAt = nowIso();
          conflictWorker = worker;
          break;
        }
      }
      if (conflictWorker) {
        for (const worker of ordered) {
          if (worker.status === "done" && !merged.includes(worker)) {
            worker.status = "blocked";
            worker.error = `Skipped after merge conflict in worker ${conflictWorker.taskId}.`;
            worker.finishedAt = nowIso();
          }
        }
      }
      if (isolation.mode === "shadow" && merged.length > 0) {
        await this.applyShadowSwarmChanges(session.workspace, isolation, integrationCwd);
      }
      const allDone = swarm.workers.every((worker) => worker.status === "done");
      if (allDone) swarm.status = "done";
      else if (merged.length > 0) swarm.status = "partial";
      else swarm.status = "failed";
      swarm.summary = buildSwarmSummary(swarm, merged);
      swarm.finishedAt = nowIso();
      await this.cleanupSwarmWorktrees(session, swarm, createdWorktrees, isolation);
      const message: Message = { id: newId("msg"), role: "assistant", content: swarm.summary, createdAt: nowIso() };
      session.messages.push(message);
      summaryMessage = message;
      if (swarm.status === "failed") {
        const total = swarm.workers.length;
        const failed = swarm.workers.filter((worker) => worker.status !== "done").length;
        swarm.error =
          failed > 0
            ? `${failed} of ${total} worker${total === 1 ? "" : "s"} did not finish successfully, so no changes were merged into the workspace.`
            : "No worker changes were merged into the workspace.";
        runStatus = "error";
        runError = swarm.summary;
        session.status = "error";
        session.lastError = swarm.summary;
      } else {
        runStatus = "completed";
        session.status = "idle";
        session.lastError = undefined;
      }
    } catch (err) {
      const cancelled = run.cancelled || signal.aborted || (err instanceof EngineError && err.code === "cancelled");
      for (const worker of swarm.workers) {
        if (worker.status === "running" || worker.status === "queued") {
          worker.status = cancelled ? "cancelled" : "blocked";
          if (!worker.error) worker.error = cancelled ? "Swarm cancelled." : "Swarm stopped before this worker completed.";
          worker.finishedAt = nowIso();
        }
      }
      await this.cleanupSwarmWorktrees(session, swarm, createdWorktrees, isolation).catch(() => undefined);
      if (cancelled) {
        swarm.status = "cancelled";
        swarm.error = "Swarm cancelled.";
        swarm.finishedAt = nowIso();
        runStatus = "cancelled";
        session.status = "idle";
      } else {
        const message = errorMessage(err);
        swarm.status = "failed";
        swarm.error = message;
        swarm.summary = `Swarm failed: ${message}`;
        swarm.finishedAt = nowIso();
        runStatus = "error";
        runError = message;
        session.status = "error";
        session.lastError = message;
        this.emit({ type: "error", sessionId: session.id, runId: run.runId, message, code: errorCode(err) });
      }
    }
    try {
      if (run.cancelled) runStatus = "cancelled";
      if (runStatus === "cancelled") session.status = "idle";
      let stats: RunStats | undefined;
      let messageId: string | undefined;
      if (runStatus === "completed") {
        stats = this.buildRunStats(run);
        if (summaryMessage) {
          summaryMessage.runStats = stats;
          messageId = summaryMessage.id;
        }
      }
      if (this.sessions.get(session.id) !== session) {
        this.runs.delete(session.id);
        this.clearRunAccounting(run.runId);
        this.resolveRunDone(run);
        return;
      }
      session.updatedAt = nowIso();
      run.finished = true;
      this.save(session);
      this.runs.delete(session.id);
      this.emit({ type: "swarm.updated", sessionId: session.id, runId: run.runId, swarm: deepClone(swarm) });
      this.emitSessionUpdated(session, run.runId);
      if (summaryMessage) {
        this.emit({ type: "message.completed", sessionId: session.id, runId: run.runId, message: deepClone(summaryMessage) });
      }
      this.emit({
        type: "run.completed",
        sessionId: session.id,
        runId: run.runId,
        kind: run.kind,
        status: runStatus,
        queueContinues: session.queue.some((item) => item.status === "queued"),
        ...(stats ? { stats } : {}),
        ...(messageId ? { messageId } : {}),
        ...(runError ? { error: runError } : {}),
      });
      this.clearRunAccounting(run.runId);
      this.resolveRunDone(run);
      if (!this.closed) void this.dispatchQueue(session.id);
    } catch (err) {
      this.runs.delete(session.id);
      this.clearRunAccounting(run.runId);
      this.emit({ type: "error", sessionId: session.id, runId: run.runId, message: `Failed to finalize swarm: ${errorMessage(err)}` });
      this.emit({ type: "run.completed", sessionId: session.id, runId: run.runId, kind: run.kind, status: "error", error: errorMessage(err) });
      this.resolveRunDone(run);
      if (!this.closed) void this.dispatchQueue(session.id);
    }
  }
}
