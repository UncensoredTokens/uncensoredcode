import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  DEFAULT_CONFIG,
  DEFAULT_THINKING_LEVEL,
  PERMISSION_TOOL_NAMES,
  appendPlanHistory,
  isPlanComplete,
  normalizeMessageImages,
  isThinkingLevel,
  PROVIDER_KINDS,
  PROVIDER_PRESET_IDS,
  type Checkpoint,
  type CompactionRecord,
  type Message,
  type Mode,
  type Plan,
  type PlanTask,
  type ProviderConfig,
  type PermissionToolName,
  type ProviderKind,
  type ProviderPreset,
  type SessionAccess,
  type SessionQueueItem,
  type SessionStatus,
  type SubagentMessage,
  type SubagentStatus,
  type UncensoredCodeConfig,
  type SwarmState,
  type Usage,
} from "@uncensoredcode/protocol";
import { isRecord } from "@uncensoredcode/providers";
import type { SecretStore, SessionRecord, SubagentRecord, UndoneRecord } from "./types";
import { deepClone, normalizeUsage, nowIso } from "./util";

export const SECRET_SERVICE = "com.uncensoredtokens.uncensoredcode";
export const CONFIG_FILE = "config.json";
export const PROVIDERS_FILE = "providers.json";
export const SESSIONS_DB = "sessions.db";
export const SECRETS_FILE = "secrets.json";

function atomicWriteFile(filePath: string, content: string, mode?: number): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const temp = join(dir, `.${basename(filePath)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const options = mode !== undefined ? { encoding: "utf8" as const, mode } : { encoding: "utf8" as const };
  writeFileSync(temp, content, options);
  if (mode !== undefined) {
    try {
      chmodSync(temp, mode);
    } catch {
      void 0;
    }
  }
  try {
    renameSync(temp, filePath);
  } catch {
    try {
      writeFileSync(filePath, content, options);
    } finally {
      try {
        rmSync(temp, { force: true });
      } catch {
        void 0;
      }
    }
  }
  if (mode !== undefined) {
    try {
      chmodSync(filePath, mode);
    } catch {
      void 0;
    }
  }
}

export class FallbackSecretStore implements SecretStore {
  private filePath: string;
  private useFile = false;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private readFile(): Record<string, string> {
    try {
      if (!existsSync(this.filePath)) return {};
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, "utf8"));
      if (!isRecord(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string") out[key] = value;
      }
      return out;
    } catch {
      return {};
    }
  }

  private writeFile(data: Record<string, string>): void {
    atomicWriteFile(this.filePath, `${JSON.stringify(data, null, 2)}\n`, 0o600);
  }

  private bunSecrets(): typeof Bun.secrets | undefined {
    const candidate = (Bun as { secrets?: typeof Bun.secrets }).secrets;
    return candidate && typeof candidate.get === "function" && typeof candidate.set === "function"
      ? candidate
      : undefined;
  }

  async get(id: string): Promise<string | undefined> {
    if (!this.useFile) {
      const secrets = this.bunSecrets();
      if (secrets) {
        try {
          const value = await secrets.get({ service: SECRET_SERVICE, name: id });
          if (typeof value === "string" && value.length > 0) return value;
          // Fall through to secrets.json if OS keychain returned empty without throwing.
        } catch {
          this.useFile = true;
        }
      } else {
        this.useFile = true;
      }
    }
    const data = this.readFile();
    const value = data[id];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }

  async set(id: string, value: string): Promise<void> {
    if (!this.useFile) {
      const secrets = this.bunSecrets();
      if (secrets) {
        try {
          await secrets.set({ service: SECRET_SERVICE, name: id, value });
          // Remove any stale fallback copy so an older key cannot resurrect later.
          const data = this.readFile();
          if (id in data) {
            delete data[id];
            this.writeFile(data);
          }
          return;
        } catch {
          this.useFile = true;
        }
      } else {
        this.useFile = true;
      }
    }
    const data = this.readFile();
    data[id] = value;
    this.writeFile(data);
  }

  async delete(id: string): Promise<void> {
    if (!this.useFile) {
      const secrets = this.bunSecrets();
      if (secrets) {
        try {
          await secrets.delete({ service: SECRET_SERVICE, name: id });
        } catch {
          this.useFile = true;
        }
      } else {
        this.useFile = true;
      }
    }
    const data = this.readFile();
    if (id in data) {
      delete data[id];
      this.writeFile(data);
    }
  }
}

export function loadConfig(home: string): UncensoredCodeConfig {
  const file = join(home, CONFIG_FILE);
  const defaults = deepClone(DEFAULT_CONFIG);
  if (!existsSync(file)) return defaults;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(parsed)) return defaults;
    const permissions = isRecord(parsed.permissions) ? parsed.permissions : {};
    const compaction = isRecord(parsed.compaction) ? parsed.compaction : {};
    const merged: UncensoredCodeConfig = {
      version: 1,
      theme: defaults.theme,
      completionSound: typeof parsed.completionSound === "boolean" ? parsed.completionSound : (defaults.completionSound ?? true),
      permissions: {
        read: pickPermission(permissions.read, defaults.permissions.read),
        glob: pickPermission(permissions.glob, defaults.permissions.glob),
        grep: pickPermission(permissions.grep, defaults.permissions.grep),
        web_search: pickPermission(permissions.web_search, defaults.permissions.web_search),
        web_fetch: pickPermission(permissions.web_fetch, defaults.permissions.web_fetch),
        write: pickPermission(permissions.write, defaults.permissions.write),
        edit: pickPermission(permissions.edit, defaults.permissions.edit),
        bash: pickPermission(permissions.bash, defaults.permissions.bash),
      },
      compaction: {
        enabled: typeof compaction.enabled === "boolean" ? compaction.enabled : defaults.compaction.enabled,
        threshold: clampNumber(compaction.threshold, 0.1, 0.98, defaults.compaction.threshold),
        reservedOutputTokens: Math.round(clampNumber(compaction.reservedOutputTokens, 512, 200000, defaults.compaction.reservedOutputTokens)),
      },
      swarmConcurrency: Math.round(clampNumber(parsed.swarmConcurrency, 1, 8, defaults.swarmConcurrency)),
    };
    if (typeof parsed.defaultProviderId === "string" && parsed.defaultProviderId) merged.defaultProviderId = parsed.defaultProviderId;
    if (typeof parsed.defaultModelId === "string" && parsed.defaultModelId) merged.defaultModelId = parsed.defaultModelId;
    if (parsed.theme === "light" || parsed.theme === "dark") merged.theme = parsed.theme;
    return merged;
  } catch {
    return defaults;
  }
}

function pickPermission(value: unknown, fallback: "allow" | "ask" | "deny"): "allow" | "ask" | "deny" {
  return value === "allow" || value === "ask" || value === "deny" ? value : fallback;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function saveConfig(home: string, config: UncensoredCodeConfig): void {
  atomicWriteFile(join(home, CONFIG_FILE), `${JSON.stringify(config, null, 2)}\n`);
}

export function parseProvidersFile(text: string): Omit<ProviderConfig, "apiKey">[] {
  const payload: unknown = JSON.parse(text);
  const list: unknown[] = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.providers)
      ? payload.providers
      : [];
  const out: Omit<ProviderConfig, "apiKey">[] = [];
  const seen = new Set<string>();
  const now = nowIso();
  for (const raw of list) {
    if (!isRecord(raw)) continue;
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : undefined;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const kind: ProviderKind = (PROVIDER_KINDS as readonly string[]).includes(raw.kind as string)
      ? (raw.kind as ProviderKind)
      : "openai-compatible";
    const preset: ProviderPreset = (PROVIDER_PRESET_IDS as readonly string[]).includes(raw.preset as string)
      ? (raw.preset as ProviderPreset)
      : kind === "mock"
        ? "mock"
        : kind === "uncensoredtokens"
          ? "uncensoredtokens"
          : "custom";
    const baseUrl =
      typeof raw.baseUrl === "string" && raw.baseUrl.trim()
        ? raw.baseUrl.trim()
        : kind === "mock"
          ? "mock://demo"
          : kind === "uncensoredtokens"
            ? "https://uncensoredtokens.com/api/v1"
            : "http://127.0.0.1:8000/v1";
    const models = Array.isArray(raw.models)
      ? raw.models.filter((model): model is string => typeof model === "string" && model.trim().length > 0).map((model) => model.trim())
      : [];
    const entry: Omit<ProviderConfig, "apiKey"> = {
      id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id,
      kind,
      preset,
      baseUrl,
      models: [...new Set(models)],
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    };
    if (typeof raw.accountLabel === "string" && raw.accountLabel.trim()) entry.accountLabel = raw.accountLabel.trim();
    if (typeof raw.defaultModel === "string" && raw.defaultModel.trim()) entry.defaultModel = raw.defaultModel.trim();
    out.push(entry);
  }
  return out;
}

export function writeProvidersFile(home: string, providers: ProviderConfig[]): void {
  const entries = providers.map((provider) => {
    const copy: Record<string, unknown> = { ...provider };
    delete copy.apiKey;
    return copy;
  });
  atomicWriteFile(join(home, PROVIDERS_FILE), `${JSON.stringify(entries, null, 2)}\n`);
}

function normalizeCheckpoint(raw: unknown): Checkpoint | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.beforeSha !== "string") return undefined;
  const checkpoint: Checkpoint = {
    id: raw.id,
    label: typeof raw.label === "string" ? raw.label : "checkpoint",
    beforeSha: raw.beforeSha,
    messageIndex: typeof raw.messageIndex === "number" ? raw.messageIndex : 0,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : nowIso(),
  };
  if (typeof raw.runId === "string") checkpoint.runId = raw.runId;
  if (typeof raw.afterSha === "string" && raw.afterSha) checkpoint.afterSha = raw.afterSha;
  return checkpoint;
}

function normalizeMessageRecord(message: Message): Message {
  if (!message || typeof message !== "object" || !Array.isArray(message.images)) return message;
  const images = normalizeMessageImages(message.images);
  if (images.length > 0) return { ...message, images };
  const copy = { ...message };
  delete copy.images;
  return copy;
}

function normalizeUndone(raw: unknown): UndoneRecord | undefined {
  if (!isRecord(raw)) return undefined;
  const checkpoint = normalizeCheckpoint(raw.checkpoint);
  if (!checkpoint || typeof raw.afterSha !== "string") return undefined;
  const record: UndoneRecord = {
    checkpoint,
    messages: Array.isArray(raw.messages) ? (raw.messages as Message[]).map(normalizeMessageRecord) : [],
    afterSha: raw.afterSha,
    undoneAt: typeof raw.undoneAt === "string" ? raw.undoneAt : nowIso(),
    compactedUpTo: typeof raw.compactedUpTo === "number" ? raw.compactedUpTo : 0,
  };
  if (raw.planState === true) {
    record.planState = true;
    const plan = normalizePlanSnapshot(raw.plan, false);
    if (plan) record.plan = plan;
    let planHistory: Plan[] = [];
    for (const item of Array.isArray(raw.planHistory) ? raw.planHistory : []) {
      const snapshot = normalizePlanSnapshot(item, true);
      if (snapshot) planHistory = appendPlanHistory(planHistory, snapshot);
    }
    if (planHistory.length > 0) record.planHistory = planHistory;
  }
  return record;
}

const SUBAGENT_STATUSES: SubagentStatus[] = ["queued", "running", "waiting", "done", "failed", "cancelled"];

function normalizeQueueItem(raw: unknown): SessionQueueItem | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.text !== "string") return undefined;
  const status = raw.status === "sending" || raw.status === "sent" || raw.status === "failed" || raw.status === "cancelled" ? raw.status : "queued";
  const interrupted = status === "sending";
  const item: SessionQueueItem = {
    id: raw.id,
    text: raw.text,
    mode: raw.mode === "plan" || raw.mode === "swarm" ? raw.mode : "build",
    autoApprove: raw.autoApprove === true,
    status: interrupted ? "failed" : status,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : nowIso(),
  };
  if (interrupted) {
    item.error = "Interrupted when the daemon stopped.";
    item.finishedAt = typeof raw.finishedAt === "string" ? raw.finishedAt : nowIso();
  } else if (typeof raw.error === "string" && raw.error) item.error = raw.error;
  const images = normalizeMessageImages(raw.images);
  if (images.length > 0) item.images = images;
  if (typeof raw.runId === "string") item.runId = raw.runId;
  if (typeof raw.startedAt === "string") item.startedAt = raw.startedAt;
  if (typeof raw.sentAt === "string") item.sentAt = raw.sentAt;
  if (typeof raw.finishedAt === "string") item.finishedAt = raw.finishedAt;
  return item;
}

function normalizeSubagentMessage(raw: unknown): SubagentMessage | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string") return undefined;
  if (raw.role !== "assistant" && raw.role !== "tool") return undefined;
  const message: SubagentMessage = {
    id: raw.id,
    role: raw.role,
    content: typeof raw.content === "string" ? raw.content : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : nowIso(),
  };
  if (typeof raw.reasoning === "string" && raw.reasoning) message.reasoning = raw.reasoning;
  if (Array.isArray(raw.toolCalls)) message.toolCalls = raw.toolCalls as SubagentMessage["toolCalls"];
  if (typeof raw.toolCallId === "string") message.toolCallId = raw.toolCallId;
  if (typeof raw.toolName === "string") message.toolName = raw.toolName;
  if (raw.isError === true) message.isError = true;
  if (raw.interrupted === "cancelled" || raw.interrupted === "error") message.interrupted = raw.interrupted;
  return message;
}

function normalizeSubagentRecord(raw: unknown): SubagentRecord | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string" || typeof raw.task !== "string") return undefined;
  const status = SUBAGENT_STATUSES.includes(raw.status as SubagentStatus) ? (raw.status as SubagentStatus) : "failed";
  const finalStatus = status === "running" || status === "queued" || status === "waiting" ? (status === "waiting" ? "failed" : "cancelled") : status;
  const record: SubagentRecord = {
    id: raw.id,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : "Subagent",
    task: raw.task,
    access: raw.access === "workspace" ? "workspace" : raw.access === "verify" ? "verify" : "research",
    status: finalStatus,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : nowIso(),
    messages: Array.isArray(raw.messages)
      ? raw.messages.map(normalizeSubagentMessage).filter((item): item is SubagentMessage => item !== undefined)
      : [],
  };
  if (typeof raw.toolCallId === "string" && raw.toolCallId) record.toolCallId = raw.toolCallId;
  const interrupted = raw.status === "running" || raw.status === "queued" || raw.status === "waiting";
  if (interrupted) record.error = "Interrupted when the daemon stopped.";
  else if (typeof raw.error === "string" && raw.error) record.error = raw.error;
  if (!interrupted && typeof raw.activity === "string" && raw.activity) record.activity = raw.activity;
  if (typeof raw.summary === "string") record.summary = raw.summary;
  if (isRecord(raw.usage)) record.usage = normalizeUsage(raw.usage as unknown as Usage);
  if (typeof raw.startedAt === "string") record.startedAt = raw.startedAt;
  if (typeof raw.finishedAt === "string") record.finishedAt = raw.finishedAt;
  else if (interrupted) record.finishedAt = nowIso();
  return record;
}

function normalizePlanSnapshot(raw: unknown, requireComplete: boolean): Plan | undefined {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id.trim() || !Array.isArray(raw.tasks)) return undefined;
  const tasks: PlanTask[] = [];
  for (const item of raw.tasks) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.title !== "string") return undefined;
    const status = item.status;
    if (status !== "pending" && status !== "in_progress" && status !== "done" && status !== "blocked" && status !== "cancelled") return undefined;
    const task: PlanTask = {
      id: item.id,
      title: item.title,
      description: typeof item.description === "string" ? item.description : "",
      status,
    };
    if (typeof item.owner === "string" && item.owner.trim()) task.owner = item.owner;
    if (Array.isArray(item.files)) task.files = item.files.filter((value): value is string => typeof value === "string");
    if (Array.isArray(item.acceptance)) task.acceptance = item.acceptance.filter((value): value is string => typeof value === "string");
    if (Array.isArray(item.dependsOn)) task.dependsOn = item.dependsOn.filter((value): value is string => typeof value === "string");
    if (typeof item.notes === "string") task.notes = item.notes;
    tasks.push(task);
  }
  if (tasks.length === 0) return undefined;
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : nowIso();
  const plan: Plan = {
    id: raw.id,
    goal: typeof raw.goal === "string" ? raw.goal : "",
    summary: typeof raw.summary === "string" ? raw.summary : "",
    tasks,
    risks: Array.isArray(raw.risks) ? raw.risks.filter((value): value is string => typeof value === "string") : [],
    createdAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : createdAt,
  };
  return requireComplete && !isPlanComplete(plan) ? undefined : plan;
}

export function normalizeSessionRecord(raw: unknown): SessionRecord | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.id !== "string" || typeof raw.workspace !== "string") return undefined;
  const now = nowIso();
  const mode: Mode = raw.mode === "plan" || raw.mode === "swarm" ? raw.mode : "build";
  let status: SessionStatus = raw.status === "running" || raw.status === "waiting" || raw.status === "error" ? raw.status : "idle";
  const rawPlan = isRecord(raw.plan) ? (raw.plan as unknown as Plan) : undefined;
  const plan = rawPlan && Array.isArray(rawPlan.tasks) && !isPlanComplete(rawPlan) ? normalizePlanSnapshot(rawPlan, false) : undefined;
  let planHistory: Plan[] = [];
  for (const item of Array.isArray(raw.planHistory) ? raw.planHistory : []) {
    const snapshot = normalizePlanSnapshot(item, true);
    if (!snapshot || (plan && snapshot.id === plan.id)) continue;
    planHistory = appendPlanHistory(planHistory, snapshot);
  }
  if (status === "running") status = "idle";
  if (status === "waiting") status = "idle";
  const access: SessionAccess = "full";
  const approvedTools = Array.isArray(raw.approvedTools)
    ? [...new Set(raw.approvedTools.filter((tool): tool is PermissionToolName => typeof tool === "string" && (PERMISSION_TOOL_NAMES as readonly string[]).includes(tool)))]
    : [];
  const record: SessionRecord = {
    id: raw.id,
    title: typeof raw.title === "string" && raw.title ? raw.title : "New session",
    workspace: raw.workspace,
    mode,
    status,
    providerId: typeof raw.providerId === "string" ? raw.providerId : "",
    modelId: typeof raw.modelId === "string" ? raw.modelId : "",
    thinkingLevel: isThinkingLevel(raw.thinkingLevel) ? raw.thinkingLevel : DEFAULT_THINKING_LEVEL,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    messages: Array.isArray(raw.messages) ? (raw.messages as Message[]).map(normalizeMessageRecord) : [],
    usage: normalizeUsage(isRecord(raw.usage) ? (raw.usage as unknown as Usage) : undefined),
    contextTokens: typeof raw.contextTokens === "number" && Number.isFinite(raw.contextTokens) && raw.contextTokens > 0 ? Math.round(raw.contextTokens) : 0,
    compactions: Array.isArray(raw.compactions) ? (raw.compactions as CompactionRecord[]) : [],
    checkpoints: Array.isArray(raw.checkpoints)
      ? raw.checkpoints.map(normalizeCheckpoint).filter((item): item is Checkpoint => item !== undefined)
      : [],
    pinnedFacts: Array.isArray(raw.pinnedFacts) ? raw.pinnedFacts.filter((fact): fact is string => typeof fact === "string") : [],
    enabledSkills: Array.isArray(raw.enabledSkills) ? raw.enabledSkills.filter((skill): skill is string => typeof skill === "string") : [],
    subagents: Array.isArray(raw.subagents)
      ? raw.subagents.map(normalizeSubagentRecord).filter((item): item is SubagentRecord => item !== undefined)
      : [],
    queue: Array.isArray(raw.queue)
      ? raw.queue.map(normalizeQueueItem).filter((item): item is SessionQueueItem => item !== undefined)
      : [],
    access,
    approvedTools,
    outsideDirectories: Array.isArray(raw.outsideDirectories)
      ? [...new Set(raw.outsideDirectories.filter((item): item is string => typeof item === "string" && item.trim().length > 0))]
      : [],
    compactedUpTo: typeof raw.compactedUpTo === "number" ? raw.compactedUpTo : 0,
    undone: Array.isArray(raw.undone)
      ? raw.undone.map(normalizeUndone).filter((item): item is UndoneRecord => item !== undefined)
      : [],
  };
  if (plan) record.plan = plan;
  if (planHistory.length > 0) record.planHistory = planHistory;
  if (isRecord(raw.swarm)) record.swarm = raw.swarm as unknown as SwarmState;
  if (typeof raw.lastError === "string" && raw.lastError) record.lastError = raw.lastError;
  return record;
}

export class SessionStore {
  private db: Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, updated_at TEXT NOT NULL, workspace TEXT NOT NULL, data TEXT NOT NULL);",
    );
    this.db.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
  }

  loadAll(): SessionRecord[] {
    const rows = this.db.query("SELECT data FROM sessions ORDER BY updated_at ASC").all() as Array<{ data: string }>;
    const out: SessionRecord[] = [];
    for (const row of rows) {
      try {
        const record = normalizeSessionRecord(JSON.parse(row.data));
        if (record) out.push(record);
      } catch {
        void 0;
      }
    }
    return out;
  }

  save(session: SessionRecord): void {
    this.db
      .query(
        "INSERT INTO sessions (id, updated_at, workspace, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, workspace = excluded.workspace, data = excluded.data",
      )
      .run(session.id, session.updatedAt, session.workspace, JSON.stringify(session));
  }

  delete(id: string): void {
    this.db.query("DELETE FROM sessions WHERE id = ?").run(id);
  }

  close(): void {
    this.db.close();
  }
}
