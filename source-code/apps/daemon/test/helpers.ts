import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UncensoredCodeEvent } from "@uncensoredcode/protocol";
import type { SecretStore } from "@uncensoredcode/core";
import { createDaemon, type DaemonHandle, type DaemonOptions } from "../src/app.ts";

export class MemorySecretStore implements SecretStore {
  values = new Map<string, string>();

  async get(id: string): Promise<string | undefined> {
    return this.values.get(id);
  }

  async set(id: string, value: string): Promise<void> {
    this.values.set(id, value);
  }

  async delete(id: string): Promise<void> {
    this.values.delete(id);
  }
}

export async function waitFor(predicate: () => boolean, timeoutMs = 8000, label = "condition"): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export interface RequestOptions {
  token?: string | null;
  headers?: Record<string, string>;
  rawBody?: string;
}

export interface ApiResult {
  status: number;
  headers: Headers;
  text: string;
  json: any;
}

export interface TestDaemon {
  handle: DaemonHandle;
  root: string;
  home: string;
  workspace: string;
  secrets: MemorySecretStore;
  request: (method: string, pathname: string, body?: unknown, options?: RequestOptions) => Promise<ApiResult>;
  close: () => Promise<void>;
}

const activeHandles = new Set<DaemonHandle>();
const activeDirs = new Set<string>();

export async function closeAllTestDaemons(): Promise<void> {
  for (const handle of [...activeHandles]) {
    try {
      await handle.close();
    } catch {
      void 0;
    }
    activeHandles.delete(handle);
  }
  for (const dir of [...activeDirs]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      void 0;
    }
    activeDirs.delete(dir);
  }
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
  return { exitCode: result.exitCode ?? -1, stdout: result.stdout.toString().trim(), stderr: result.stderr.toString().trim() };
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

export interface StartDaemonOptions {
  root?: string;
  homeDir?: string;
  workspace?: string;
  token?: string;
  heartbeatMs?: number;
  engineOptions?: DaemonOptions["engineOptions"];
  git?: boolean;
  files?: Record<string, string>;
  seedMock?: boolean;
}

export async function startTestDaemon(options: StartDaemonOptions = {}): Promise<TestDaemon> {
  const root = options.root ?? mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-daemon-test-"));
  activeDirs.add(root);
  const home = options.homeDir ?? path.join(root, "home");
  const workspace = options.workspace ?? path.join(root, "workspace");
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
  const secrets = new MemorySecretStore();
  const handle = await createDaemon({
    homeDir: home,
    token: options.token,
    heartbeatMs: options.heartbeatMs,
    engineOptions: { secretStore: secrets, verificationGate: false, ...(options.engineOptions ?? {}) },
  });
  activeHandles.add(handle);
  if (options.seedMock !== false) {
    await handle.engine.createProvider({
      id: "demo",
      name: "UncensoredCode Demo",
      kind: "mock",
      models: ["uncensoredcode-demo"],
      defaultModel: "uncensoredcode-demo",
    });
  }

  async function request(
    method: string,
    pathname: string,
    body?: unknown,
    requestOptions: RequestOptions = {},
  ): Promise<ApiResult> {
    const headers: Record<string, string> = { ...(requestOptions.headers ?? {}) };
    const token = requestOptions.token === undefined ? handle.token : requestOptions.token;
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    let payload: string | undefined;
    if (requestOptions.rawBody !== undefined) payload = requestOptions.rawBody;
    else if (body !== undefined) payload = JSON.stringify(body);
    if (payload !== undefined && headers["Content-Type"] === undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(`${handle.baseUrl}${pathname}`, { method, headers, body: payload });
    const text = await response.text();
    let json: any = undefined;
    if (text.trim()) {
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
    }
    return { status: response.status, headers: response.headers, text, json };
  }

  return {
    handle,
    root,
    home,
    workspace,
    secrets,
    request,
    close: async () => {
      try {
        await handle.close();
      } catch {
        void 0;
      }
    },
  };
}

export interface SseOpenOptions {
  query?: string;
  token?: string | null;
  headers?: Record<string, string>;
}

export interface SseCollector {
  response: Response;
  events: UncensoredCodeEvent[];
  comments: string[];
  ids: string[];
  closed: boolean;
  waitForComment: (comment: string, timeoutMs?: number) => Promise<void>;
  waitForEvent: <T extends UncensoredCodeEvent["type"]>(
    type: T,
    predicate?: (event: Extract<UncensoredCodeEvent, { type: T }>) => boolean,
    timeoutMs?: number,
  ) => Promise<Extract<UncensoredCodeEvent, { type: T }>>;
  close: () => Promise<void>;
}

export async function openSse(daemon: TestDaemon, options: SseOpenOptions = {}): Promise<SseCollector> {
  const headers: Record<string, string> = { Accept: "text/event-stream", ...(options.headers ?? {}) };
  const token = options.token === undefined ? daemon.handle.token : options.token;
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  const query = options.query ? (options.query.startsWith("?") ? options.query : `?${options.query}`) : "";
  const controller = new AbortController();
  const response = await fetch(`${daemon.handle.baseUrl}/v1/events${query}`, {
    method: "GET",
    headers,
    signal: controller.signal,
  });
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => "");
    throw new Error(`SSE connection failed with HTTP ${response.status}: ${text}`);
  }
  const events: UncensoredCodeEvent[] = [];
  const comments: string[] = [];
  const ids: string[] = [];
  const collector: SseCollector = {
    response,
    events,
    comments,
    ids,
    closed: false,
    async waitForComment(comment: string, timeoutMs = 5000): Promise<void> {
      await waitFor(() => comments.includes(comment), timeoutMs, `SSE comment "${comment}"`);
    },
    async waitForEvent(type, predicate, timeoutMs = 8000) {
      const find = () =>
        events.find(
          (event) => event.type === type && (!predicate || predicate(event as Extract<UncensoredCodeEvent, { type: typeof type }>)),
        ) as Extract<UncensoredCodeEvent, { type: typeof type }> | undefined;
      await waitFor(() => find() !== undefined, timeoutMs, `SSE ${String(type)} event`);
      const found = find();
      if (!found) throw new Error(`SSE ${String(type)} event missing`);
      return found;
    },
    async close(): Promise<void> {
      if (collector.closed) return;
      controller.abort();
      try {
        await reader.cancel();
      } catch {
        void 0;
      }
      await pump;
    },
  };

  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = "";
  let stopped = false;

  function handleFrame(frame: string): void {
    const dataLines: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith(":")) {
        comments.push(line.slice(1).trim());
      } else if (line.startsWith("id:")) {
        ids.push(line.slice(3).trim());
      } else if (line.startsWith("data:")) {
        const value = line.slice(5);
        dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
      }
    }
    if (dataLines.length > 0) events.push(JSON.parse(dataLines.join("\n")) as UncensoredCodeEvent);
  }

  const pump = (async () => {
    try {
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        while (true) {
          const match = /\r?\n\r?\n/.exec(buffer);
          if (!match || match.index === undefined) break;
          const frame = buffer.slice(0, match.index);
          buffer = buffer.slice(match.index + match[0].length);
          handleFrame(frame);
        }
      }
    } catch {
      void 0;
    } finally {
      collector.closed = true;
    }
  })();

  return collector;
}
