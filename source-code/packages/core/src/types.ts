import type {
  Checkpoint,
  CompactionConfig,
  CompactionRecord,
  Message,
  Mode,
  Plan,
  ProviderConfig,
  PermissionToolName,
  ProviderKind,
  ProviderPermissions,
  ProviderPreset,
  SessionAccess,
  SessionQueueItem,
  SessionStatus,
  SubagentMessage,
  ThinkingLevel,
  SubagentSummary,
  SwarmState,
  Usage,
} from "@uncensoredcode/protocol";
import type { ProviderAdapter } from "@uncensoredcode/providers";
import type { ChatGptEndpoints, ChatGptFetch } from "./chatgpt";
import type { WebTransport } from "./web";

export interface SecretStore {
  get(id: string): Promise<string | undefined>;
  set(id: string, value: string): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Per-turn model step safety ceilings. Each value must be a positive integer. */
export interface StepLimits {
  /** Plan mode main-model steps (default 1000). */
  plan: number;
  /** Build mode main-model steps (default 200). */
  build: number;
  /** Subagent steps in Build mode (default 100). */
  subagent: number;
  /** Research subagent steps in Plan mode (default 200). */
  planSubagent: number;
  /** Swarm worker steps (default 200). */
  swarmWorker: number;
}

export interface EngineOptions {
  homeDir?: string;
  secretStore?: SecretStore;
  providerFactory?: (config: ProviderConfig) => ProviderAdapter;
  eventId?: () => string;
  /** Override the internet search/fetch transport (tests or custom transports). */
  webTransport?: WebTransport;
  chatGptEndpoints?: Partial<ChatGptEndpoints>;
  chatGptFetch?: ChatGptFetch;
  verificationGate?: boolean;
  /** Override any of the per-turn model step safety ceilings. */
  stepLimits?: Partial<StepLimits>;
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

export interface UpdateConfigInput {
  defaultProviderId?: string;
  defaultModelId?: string;
  theme?: "light" | "dark";
  completionSound?: boolean;
  permissions?: Partial<ProviderPermissions>;
  compaction?: Partial<CompactionConfig>;
  swarmConcurrency?: number;
}

export interface CompactInput {
  instructions?: string;
}

export interface RunSwarmInput {
  goal: string;
  concurrency?: number;
}

export class EngineError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(message: string, code = "engine_error", status = 400, details?: unknown) {
    super(message);
    this.name = "EngineError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface SubagentRecord extends SubagentSummary {
  messages: SubagentMessage[];
}

export interface RunSubagentInput {
  title?: string;
  task: string;
  access?: "research" | "workspace";
}

export interface UndoneRecord {
  checkpoint: Checkpoint;
  messages: Message[];
  afterSha: string;
  undoneAt: string;
  compactedUpTo: number;
  planState?: boolean;
  plan?: Plan;
  planHistory?: Plan[];
}

export interface SessionRecord {
  id: string;
  title: string;
  workspace: string;
  mode: Mode;
  status: SessionStatus;
  providerId: string;
  modelId: string;
  thinkingLevel: ThinkingLevel;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  plan?: Plan;
  planHistory?: Plan[];
  usage: Usage;
  contextTokens: number;
  swarm?: SwarmState;
  subagents: SubagentRecord[];
  queue: SessionQueueItem[];
  lastError?: string;
  compactions: CompactionRecord[];
  checkpoints: Checkpoint[];
  pinnedFacts: string[];
  enabledSkills: string[];
  access: SessionAccess;
  approvedTools: PermissionToolName[];
  outsideDirectories: string[];
  compactedUpTo: number;
  undone: UndoneRecord[];
}
