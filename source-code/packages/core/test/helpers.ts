import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ModelInfo, ProviderConfig, ProviderMeta, UncensoredCodeEvent, Usage } from "@uncensoredcode/protocol";
import {
  ProviderError,
  type ChatRequest,
  type ProviderAdapter,
  type ProviderStreamEvent,
} from "@uncensoredcode/providers";
import { UncensoredCodeEngine, type SecretStore, type StepLimits, type WebTransport } from "../src";

export class MemorySecretStore implements SecretStore {
  values = new Map<string, string>();
  failSet = false;

  async get(id: string): Promise<string | undefined> {
    return this.values.get(id);
  }

  async set(id: string, value: string): Promise<void> {
    if (this.failSet) throw new Error("secret store unavailable");
    this.values.set(id, value);
  }

  async delete(id: string): Promise<void> {
    this.values.delete(id);
  }
}

export interface FakeStep {
  text?: string;
  reasoning?: string;
  toolCalls?: Array<{ id?: string; name: string; arguments: string }>;
  usage?: Usage;
  providerMeta?: ProviderMeta;
  finishReason?: string;
  error?: { message: string; code?: string };
  delayMs?: number;
  hang?: boolean;
  hangAfterText?: boolean;
  chunkSize?: number;
}

export interface FakeAdapterOptions {
  steps: FakeStep[] | ((request: ChatRequest, callIndex: number) => FakeStep | Promise<FakeStep>);
  contextWindow?: number;
  models?: ModelInfo[];
  info?: { inputPrice?: number; outputPrice?: number };
  text?: (providerName: string) => string;
}

export interface FakeAdapter extends ProviderAdapter {
  requests: ChatRequest[];
  callCount: () => number;
}

export function fakeModel(config: ProviderConfig, options: FakeAdapterOptions = {} as FakeAdapterOptions): ModelInfo {
  const id = config.defaultModel ?? config.models[0] ?? "fake-model";
  return {
    id,
    name: `Fake ${id}`,
    providerId: config.id,
    providerLabel: config.name,
    contextWindow: options.contextWindow ?? 128000,
    capabilities: { tools: true, reasoning: true, vision: false, streaming: true },
    ...(options.info?.inputPrice !== undefined ? { inputPrice: options.info.inputPrice } : {}),
    ...(options.info?.outputPrice !== undefined ? { outputPrice: options.info.outputPrice } : {}),
  };
}

function defaultUsage(step: FakeStep): Usage {
  const textChars = (step.text?.length ?? 0) + (step.toolCalls?.reduce((sum, call) => sum + call.name.length + call.arguments.length, 0) ?? 0);
  const outputTokens = Math.max(1, Math.ceil(textChars / 4));
  const inputTokens = 50;
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createFakeAdapter(config: ProviderConfig, options: FakeAdapterOptions): FakeAdapter {
  const requests: ChatRequest[] = [];
  let callIndex = 0;
  const adapter: FakeAdapter = {
    config,
    requests,
    callCount: () => callIndex,
    async listModels() {
      const models = options.models ?? [fakeModel(config, options)];
      return { models, source: "api" };
    },
    async test() {
      return { ok: true, message: "fake provider ok", latencyMs: 1, models: [fakeModel(config, options)] };
    },
    async *stream(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<ProviderStreamEvent> {
      requests.push(request);
      const index = callIndex;
      callIndex += 1;
      const step = typeof options.steps === "function" ? await options.steps(request, index) : options.steps[Math.min(index, options.steps.length - 1)];
      const chunkSize = step.chunkSize ?? 24;
      const delay = step.delayMs ?? 0;
      const ensure = () => {
        if (signal?.aborted) throw new ProviderError("Request aborted", "aborted");
      };
      ensure();
      if (step.hang) {
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new ProviderError("Request aborted", "aborted");
      }
      if (step.error) {
        yield { type: "error", message: step.error.message, code: step.error.code };
        return;
      }
      if (step.reasoning) {
        for (let i = 0; i < step.reasoning.length; i += chunkSize) {
          if (delay) await sleep(delay, signal);
          ensure();
          yield { type: "reasoning_delta", delta: step.reasoning.slice(i, i + chunkSize) };
        }
      }
      let position = 0;
      for (const call of step.toolCalls ?? []) {
        const id = call.id ?? `call_fake_${callIndex}_${position}`;
        if (delay) await sleep(delay, signal);
        ensure();
        yield { type: "tool_call_delta", index: position, id, name: call.name };
        const half = Math.max(1, Math.floor(call.arguments.length / 2));
        for (const piece of [call.arguments.slice(0, half), call.arguments.slice(half)]) {
          if (delay) await sleep(delay, signal);
          ensure();
          if (piece) yield { type: "tool_call_delta", index: position, argumentsDelta: piece };
        }
        position += 1;
      }
      if (step.text) {
        for (let i = 0; i < step.text.length; i += chunkSize) {
          if (delay) await sleep(delay, signal);
          ensure();
          yield { type: "text_delta", delta: step.text.slice(i, i + chunkSize) };
        }
      }
      if (step.hangAfterText) {
        await new Promise<void>((resolve) => {
          if (signal?.aborted) resolve();
          else signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new ProviderError("Request aborted", "aborted");
      }
      const usage = step.usage ?? defaultUsage(step);
      const finishReason = step.finishReason ?? (step.toolCalls && step.toolCalls.length > 0 ? "tool_calls" : "stop");
      yield { type: "usage", usage };
      yield {
        type: "done",
        finishReason,
        usage,
        providerMeta: { provider: "fake", finishReason, ...(step.providerMeta ?? {}) },
      };
    },
  };
  return adapter;
}

export function gitSync(args: string[], cwd: string): { exitCode: number; stdout: string; stderr: string } {
  const result = Bun.spawnSync({
    cmd: ["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return { exitCode: result.exitCode, stdout: result.stdout.toString().trim(), stderr: result.stderr.toString().trim() };
}

export function initGitRepo(dir: string, files: Record<string, string> = { "README.md": "# Test Repo\n" }): void {
  const init = gitSync(["init"], dir);
  if (init.exitCode !== 0) throw new Error(`git init failed: ${init.stderr}`);
  for (const [name, content] of Object.entries(files)) {
    const absolute = path.join(dir, name);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, content, "utf8");
  }
  const add = gitSync(["add", "-A"], dir);
  if (add.exitCode !== 0) throw new Error(`git add failed: ${add.stderr}`);
  const commit = gitSync(["commit", "-m", "initial commit"], dir);
  if (commit.exitCode !== 0) throw new Error(`git commit failed: ${commit.stderr} ${commit.stdout}`);
}

export interface TestContext {
  engine: UncensoredCodeEngine;
  home: string;
  workspace: string;
  root: string;
  secrets: MemorySecretStore;
  events: UncensoredCodeEvent[];
  cleanup: () => Promise<void>;
}

export async function setupEngine(options: {
  providerFactory?: (config: ProviderConfig) => ProviderAdapter;
  secretStore?: SecretStore;
  git?: boolean;
  files?: Record<string, string>;
  root?: string;
  seedMock?: boolean;
  webTransport?: WebTransport;
  verificationGate?: boolean;
  stepLimits?: Partial<StepLimits>;
} = {}): Promise<TestContext> {
  const root = options.root ?? mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-core-"));
  const home = path.join(root, "home");
  const workspace = path.join(root, "workspace");
  mkdirSync(home, { recursive: true });
  mkdirSync(workspace, { recursive: true });
  if (options.git) initGitRepo(workspace, options.files);
  else if (options.files) {
    for (const [name, content] of Object.entries(options.files)) {
      const absolute = path.join(workspace, name);
      mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileSync(absolute, content, "utf8");
    }
  }
  const secrets = (options.secretStore as MemorySecretStore | undefined) ?? new MemorySecretStore();
  const events: UncensoredCodeEvent[] = [];
  const engine = new UncensoredCodeEngine({
    homeDir: home,
    secretStore: secrets,
    providerFactory: options.providerFactory,
    webTransport: options.webTransport,
    verificationGate: options.verificationGate ?? false,
    ...(options.stepLimits ? { stepLimits: options.stepLimits } : {}),
  });
  engine.onEvent((event) => events.push(event));
  await engine.init();
  if (options.seedMock !== false) {
    await engine.createProvider({
      id: "demo",
      name: "UncensoredCode Demo",
      kind: "mock",
      models: ["uncensoredcode-demo"],
      defaultModel: "uncensoredcode-demo",
    });
  }
  return {
    engine,
    home,
    workspace,
    root,
    secrets,
    events,
    cleanup: async () => {
      try {
        await engine.close();
      } catch {
        void 0;
      }
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        void 0;
      }
    },
  };
}

export async function waitFor(predicate: () => boolean, timeoutMs = 8000, label = "condition"): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export function eventsOfType<T extends UncensoredCodeEvent["type"]>(events: UncensoredCodeEvent[], type: T): Array<Extract<UncensoredCodeEvent, { type: T }>> {
  return events.filter((event) => event.type === type) as Array<Extract<UncensoredCodeEvent, { type: T }>>;
}

export async function waitForEventType<T extends UncensoredCodeEvent["type"]>(events: UncensoredCodeEvent[], type: T, count = 1, timeoutMs = 8000): Promise<Array<Extract<UncensoredCodeEvent, { type: T }>>> {
  await waitFor(() => eventsOfType(events, type).length >= count, timeoutMs, `${count} ${type} event(s)`);
  return eventsOfType(events, type);
}

export function fakeConfigStub(id = "fake"): ProviderConfig {
  return {
    id,
    name: "Fake Provider",
    kind: "openai-compatible",
    preset: "custom",
    baseUrl: "http://fake.local/v1",
    models: ["fake-model"],
    defaultModel: "fake-model",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

export async function setupFakeEngine(
  options: FakeAdapterOptions,
  id = "fake",
  setup: { git?: boolean; files?: Record<string, string>; verificationGate?: boolean; stepLimits?: Partial<StepLimits> } = {},
): Promise<TestContext & { adapter: FakeAdapter; adapters: Map<string, FakeAdapter> }> {
  const adapters = new Map<string, FakeAdapter>();
  adapters.set(id, createFakeAdapter(fakeConfigStub(id), options));
  const context = await setupEngine({
    providerFactory: (config) => adapters.get(config.id) ?? createFakeAdapter(config, { steps: [] }),
    git: setup.git,
    files: setup.files,
    verificationGate: setup.verificationGate,
    ...(setup.stepLimits ? { stepLimits: setup.stepLimits } : {}),
  });
  await addFakeProvider(context.engine, "Fake Provider", { id });
  return { ...context, adapters, adapter: adapters.get(id)! };
}

export async function addFakeProvider(
  engine: UncensoredCodeEngine,
  name = "Fake Provider",
  options: { id?: string; defaultModel?: string; baseUrl?: string; apiKey?: string } = {},
): Promise<string> {
  const summary = await engine.createProvider({
    id: options.id,
    name,
    kind: "openai-compatible",
    preset: "custom",
    baseUrl: options.baseUrl ?? "http://fake.local/v1",
    apiKey: options.apiKey,
    models: [options.defaultModel ?? "fake-model"],
    defaultModel: options.defaultModel ?? "fake-model",
  });
  return summary.id;
}
