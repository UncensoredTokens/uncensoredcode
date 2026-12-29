import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DAEMON_PORT, type HealthResponse, type UncensoredCodeConnectionInfo } from "@uncensoredcode/protocol";
import {
  DEFAULT_BASE_URL,
  UncensoredCodeClient,
  baseUrlPort,
  isLocalBaseUrl,
  normalizeBaseUrl,
  type FetchLike,
} from "./client.ts";
import { UncensoredCodeDaemonError, errorMessage } from "./errors.ts";

const MODULE_DIR = (() => {
  try {
    const dir = (import.meta as { dir?: string }).dir;
    if (typeof dir === "string" && dir) return dir;
  } catch {
    undefined;
  }
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return process.cwd();
  }
})();

function envValue(name: string): string | undefined {
  const value = process.env[name];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resolveHomeDir(homeDir?: string): string {
  const explicit = homeDir?.trim();
  if (explicit) return path.resolve(explicit);
  const env = envValue("UNCENSOREDCODE_HOME");
  if (env) return path.resolve(env);
  return path.join(os.homedir(), ".uncensoredcode");
}

export function daemonInfoPath(homeDir?: string): string {
  return path.join(resolveHomeDir(homeDir), "daemon.json");
}

export function readDaemonInfo(homeDir?: string): UncensoredCodeConnectionInfo | undefined {
  const file = daemonInfoPath(homeDir);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const record = parsed as Record<string, unknown>;
  const token = typeof record.token === "string" ? record.token : "";
  const rawPort = typeof record.port === "number" ? record.port : typeof record.port === "string" ? Number(record.port) : NaN;
  const rawBase = typeof record.baseUrl === "string" && record.baseUrl.trim() ? record.baseUrl.trim() : undefined;
  if (!rawBase && !Number.isFinite(rawPort)) return undefined;
  const baseUrl = normalizeBaseUrl(rawBase ?? `http://127.0.0.1:${rawPort || DEFAULT_DAEMON_PORT}`);
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : baseUrlPort(baseUrl);
  const pid = typeof record.pid === "number" && Number.isFinite(record.pid) ? record.pid : 0;
  return { baseUrl, token, port, pid };
}

export interface ResolveConnectionOptions {
  homeDir?: string;
  baseUrl?: string;
  token?: string;
}

export async function resolveConnectionInfo(opts: ResolveConnectionOptions = {}): Promise<UncensoredCodeConnectionInfo | undefined> {
  const homeDir = resolveHomeDir(opts.homeDir);
  const daemon = readDaemonInfo(homeDir);
  const envBase = envValue("UNCENSOREDCODE_URL");
  const envToken = envValue("UNCENSOREDCODE_TOKEN");
  const explicitBase = opts.baseUrl?.trim() || envBase;
  const explicitToken = opts.token !== undefined ? opts.token : envToken;
  const sourceBase = explicitBase ?? daemon?.baseUrl;
  if (!sourceBase && !explicitToken) return undefined;
  const baseUrl = normalizeBaseUrl(sourceBase ?? DEFAULT_BASE_URL);
  const daemonMatches = daemon !== undefined && daemon.baseUrl === baseUrl;
  const token = explicitToken !== undefined ? explicitToken : daemonMatches ? daemon.token : "";
  const pid = daemonMatches ? daemon.pid : 0;
  return { baseUrl, token, port: baseUrlPort(baseUrl), pid };
}

export type DaemonProbeState = "healthy" | "unauthorized" | "foreign" | "unreachable";

export interface DaemonProbe {
  state: DaemonProbeState;
  health?: HealthResponse;
  status?: number;
  error?: string;
}

export function describeProbe(probe: DaemonProbe): string {
  switch (probe.state) {
    case "healthy":
      return "healthy";
    case "unauthorized":
      return `authentication rejected (HTTP ${probe.status ?? 401})`;
    case "foreign":
      return `unexpected response (HTTP ${probe.status ?? 0}); the port may be used by another service`;
    case "unreachable":
      return probe.error ? `unreachable (${probe.error})` : "unreachable";
  }
}

async function requestHealth(
  baseUrl: string,
  token: string,
  fetchImpl: FetchLike | undefined,
  timeoutMs: number,
): Promise<{ ok: true; health: HealthResponse; status: number } | { ok: false; probe: DaemonProbe }> {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await doFetch(`${normalizeBaseUrl(baseUrl)}/v1/health`, {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      return { ok: false, probe: { state: "unauthorized", status: response.status } };
    }
    if (!response.ok) return { ok: false, probe: { state: "foreign", status: response.status } };
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { ok: false, probe: { state: "foreign", status: response.status } };
    }
    if (!body || typeof body !== "object") return { ok: false, probe: { state: "foreign", status: response.status } };
    const health = body as Partial<HealthResponse>;
    if (health.ok !== true || health.name !== "uncensoredcode") return { ok: false, probe: { state: "foreign", status: response.status } };
    return { ok: true, health: health as HealthResponse, status: response.status };
  } catch (error) {
    return { ok: false, probe: { state: "unreachable", error: errorMessage(error) } };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeDaemon(
  info: UncensoredCodeConnectionInfo,
  fetchImpl?: FetchLike,
  timeoutMs = 1500,
): Promise<DaemonProbe> {
  const result = await requestHealth(info.baseUrl, info.token, fetchImpl, timeoutMs);
  if (!result.ok) return result.probe;
  if (!info.token) return { state: "unauthorized", status: 401 };
  return { state: "healthy", status: result.status, health: result.health };
}

async function discoverLocalDaemon(
  baseUrl: string,
  fetchImpl?: FetchLike,
  timeoutMs = 1500,
): Promise<{ info: UncensoredCodeConnectionInfo; health: HealthResponse } | undefined> {
  if (!isLocalBaseUrl(baseUrl)) return undefined;
  const publicHealth = await requestHealth(baseUrl, "", fetchImpl, timeoutMs);
  if (!publicHealth.ok || !publicHealth.health.home) return undefined;
  const discovered = readDaemonInfo(publicHealth.health.home);
  if (!discovered || !discovered.token || discovered.baseUrl !== baseUrl) return undefined;
  const verified = await probeDaemon(discovered, fetchImpl, timeoutMs);
  if (verified.state !== "healthy" || !verified.health) return undefined;
  return { info: discovered, health: verified.health };
}

export interface DiscoverDaemonOptions extends ResolveConnectionOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
}

export interface DiscoveredDaemon {
  info: UncensoredCodeConnectionInfo;
  health: HealthResponse;
}

export async function discoverDaemon(opts: DiscoverDaemonOptions = {}): Promise<DiscoveredDaemon | undefined> {
  const info = await resolveConnectionInfo(opts);
  if (!info) return undefined;
  const probe = await probeDaemon(info, opts.fetch, opts.timeoutMs);
  if (probe.state !== "healthy" || !probe.health) return undefined;
  return { info, health: probe.health };
}

export function findRepoRoot(startDir: string = MODULE_DIR): string | undefined {
  const candidates: string[] = [];
  const push = (dir: string) => {
    let current = path.resolve(dir);
    for (let i = 0; i < 8; i++) {
      if (!candidates.includes(current)) candidates.push(current);
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  };
  push(startDir);
  push(process.cwd());
  for (const dir of candidates) {
    const entry = path.join(dir, "apps", "daemon", "src", "index.ts");
    const manifest = path.join(dir, "package.json");
    if (existsSync(entry) && existsSync(manifest)) return dir;
  }
  return undefined;
}

export interface DaemonSpawnSpec {
  command: string;
  args: string[];
  cwd?: string;
}

export interface ResolveDaemonSpawnOptions {
  repoRoot?: string;
  entry?: string;
  startDir?: string;
  bunPath?: string;
  execPath?: string;
}

function defaultBunCommand(): string {
  const execName = path.basename(process.execPath || "").toLowerCase();
  if (execName === "bun" || execName === "bun.exe") return process.execPath;
  const fromPath = typeof Bun !== "undefined" && Bun.which ? Bun.which("bun") : null;
  if (fromPath && !/\.(cmd|bat)$/i.test(fromPath)) return fromPath;
  return process.execPath || "bun";
}

function bundledDaemonCommands(execPath?: string): string[] {
  const daemonName = process.platform === "win32" ? "uncensoredcode-daemon.exe" : "uncensoredcode-daemon";
  const commands: string[] = [];
  const explicit = envValue("UNCENSOREDCODE_DAEMON_BIN");
  if (explicit) commands.push(path.resolve(explicit));
  const executable = execPath ?? process.execPath;
  if (executable) {
    const dir = path.dirname(path.resolve(executable));
    commands.push(path.join(dir, daemonName), path.join(dir, "daemon", daemonName));
  }
  return commands;
}

export function resolveDaemonSpawn(options: ResolveDaemonSpawnOptions = {}): DaemonSpawnSpec | undefined {
  const root = options.repoRoot ?? findRepoRoot(options.startDir ?? MODULE_DIR);
  const explicitEntry = options.entry ?? envValue("UNCENSOREDCODE_DAEMON_ENTRY");
  if (explicitEntry) {
    const resolved = path.resolve(explicitEntry);
    if (existsSync(resolved)) {
      const bun = options.bunPath ?? defaultBunCommand();
      return { command: bun, args: [resolved], cwd: root ?? path.resolve(resolved, "..", "..", "..", "..") };
    }
  }
  for (const command of bundledDaemonCommands(options.execPath)) {
    if (existsSync(command)) return { command, args: [], cwd: path.dirname(command) };
  }
  const repoEntry = root ? path.join(root, "apps", "daemon", "src", "index.ts") : undefined;
  if (repoEntry && existsSync(repoEntry)) {
    const bun = options.bunPath ?? defaultBunCommand();
    return { command: bun, args: [repoEntry], cwd: path.resolve(root!) };
  }
  const onPath = typeof Bun !== "undefined" && Bun.which ? Bun.which("uncensoredcode-daemon") : null;
  if (onPath) return { command: onPath, args: [], cwd: path.dirname(onPath) };
  return undefined;
}

export interface EnsureDaemonOptions extends ResolveConnectionOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  pollIntervalMs?: number;
  repoRoot?: string;
  daemonEntry?: string;
  startDir?: string;
  bunPath?: string;
}

export interface EnsureDaemonResult {
  client: UncensoredCodeClient;
  info: UncensoredCodeConnectionInfo;
  health: HealthResponse;
  spawned: boolean;
}

export async function ensureDaemon(opts: EnsureDaemonOptions = {}): Promise<EnsureDaemonResult> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  const pollIntervalMs = opts.pollIntervalMs ?? 150;
  const fetchImpl: FetchLike = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const homeDir = resolveHomeDir(opts.homeDir);
  const envBase = envValue("UNCENSOREDCODE_URL");
  const envToken = envValue("UNCENSOREDCODE_TOKEN");
  const explicitBase = opts.baseUrl?.trim() || envBase;
  const explicitToken = opts.token !== undefined ? opts.token : envToken;
  const hasExplicitToken = explicitToken !== undefined && explicitToken !== "";
  const initial = await resolveConnectionInfo(opts);

  if (initial) {
    const probe = await probeDaemon(initial, fetchImpl);
    if (probe.state === "healthy" && probe.health) {
      return {
        client: new UncensoredCodeClient({ baseUrl: initial.baseUrl, token: initial.token, fetch: fetchImpl }),
        info: initial,
        health: probe.health,
        spawned: false,
      };
    }
    if (probe.state === "unauthorized" && hasExplicitToken) {
      throw new UncensoredCodeDaemonError(
        `The service at ${initial.baseUrl} rejected the UncensoredCode token (HTTP ${probe.status ?? 401}).`,
        "DAEMON_UNAUTHORIZED",
        "Check UNCENSOREDCODE_TOKEN, or remove the stale daemon.json in your UncensoredCode home directory.",
      );
    }
    if (explicitBase && !isLocalBaseUrl(explicitBase)) {
      throw new UncensoredCodeDaemonError(
        `No UncensoredCode daemon is reachable at ${initial.baseUrl}: ${describeProbe(probe)}.`,
        "DAEMON_UNREACHABLE",
        "Check --server / UNCENSOREDCODE_URL, or start an UncensoredCode daemon on that host.",
      );
    }
  }

  const earlyBase = normalizeBaseUrl(explicitBase ?? initial?.baseUrl ?? DEFAULT_BASE_URL);
  const discovered = await discoverLocalDaemon(earlyBase, fetchImpl);
  if (discovered) {
    return {
      client: new UncensoredCodeClient({ baseUrl: earlyBase, token: discovered.info.token, fetch: fetchImpl }),
      info: discovered.info,
      health: discovered.health,
      spawned: false,
    };
  }

  const spec = resolveDaemonSpawn({
    repoRoot: opts.repoRoot,
    entry: opts.daemonEntry,
    startDir: opts.startDir,
    bunPath: opts.bunPath,
  });
  if (!spec) {
    throw new UncensoredCodeDaemonError(
      "Could not locate the UncensoredCode daemon entry (apps/daemon/src/index.ts).",
      "DAEMON_NOT_FOUND",
      "Start the daemon yourself with `uncensoredcode serve`, or set UNCENSOREDCODE_URL to a running daemon.",
    );
  }
  try {
    mkdirSync(homeDir, { recursive: true });
  } catch (error) {
    throw new UncensoredCodeDaemonError(`Could not create the UncensoredCode home directory at ${homeDir}: ${errorMessage(error)}`, "HOME_UNWRITABLE");
  }

  const targetBase = normalizeBaseUrl(explicitBase ?? initial?.baseUrl ?? DEFAULT_BASE_URL);
  const spawnEnv: Record<string, string | undefined> = { ...process.env, UNCENSOREDCODE_HOME: homeDir };
  if (hasExplicitToken) spawnEnv.UNCENSOREDCODE_TOKEN = explicitToken;
  if (explicitBase) {
    spawnEnv.UNCENSOREDCODE_PORT = String(baseUrlPort(targetBase));
    try {
      spawnEnv.UNCENSOREDCODE_HOST = new URL(targetBase).hostname;
    } catch {
      undefined;
    }
  }

  let child: ChildProcess;
  let spawnError: Error | undefined;
  try {
    child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spawnEnv,
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
  } catch (error) {
    throw new UncensoredCodeDaemonError(`Failed to start the UncensoredCode daemon: ${errorMessage(error)}`, "DAEMON_SPAWN_FAILED");
  }
  child.on("error", (error) => {
    spawnError = error;
  });
  child.unref();

  const deadline = Date.now() + timeoutMs;
  let lastProbe: DaemonProbe = { state: "unreachable" };
  while (Date.now() < deadline) {
    if (spawnError) {
      throw new UncensoredCodeDaemonError(`Failed to start the UncensoredCode daemon: ${spawnError.message}`, "DAEMON_SPAWN_FAILED");
    }
    const daemon = readDaemonInfo(homeDir);
    const baseUrl = normalizeBaseUrl(explicitBase ?? daemon?.baseUrl ?? targetBase);
    const daemonMatches = daemon !== undefined && daemon.baseUrl === baseUrl;
    const token = hasExplicitToken ? explicitToken! : daemonMatches ? daemon.token : "";
    const candidate: UncensoredCodeConnectionInfo = {
      baseUrl,
      token,
      port: baseUrlPort(baseUrl),
      pid: daemonMatches && daemon.pid ? daemon.pid : (child.pid ?? 0),
    };
    lastProbe = await probeDaemon(candidate, fetchImpl);
    if (lastProbe.state === "healthy" && lastProbe.health) {
      return {
        client: new UncensoredCodeClient({ baseUrl, token, fetch: fetchImpl }),
        info: candidate,
        health: lastProbe.health,
        spawned: true,
      };
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      const late = readDaemonInfo(homeDir);
      if (late) {
        const lateBase = normalizeBaseUrl(explicitBase ?? late.baseUrl);
        const lateToken = hasExplicitToken ? explicitToken! : late.baseUrl === lateBase ? late.token : "";
        const lateCandidate: UncensoredCodeConnectionInfo = {
          baseUrl: lateBase,
          token: lateToken,
          port: baseUrlPort(lateBase),
          pid: late.pid || child.pid || 0,
        };
        const lateProbe = await probeDaemon(lateCandidate, fetchImpl);
        if (lateProbe.state === "healthy" && lateProbe.health) {
          return {
            client: new UncensoredCodeClient({ baseUrl: lateBase, token: lateToken, fetch: fetchImpl }),
            info: lateCandidate,
            health: lateProbe.health,
            spawned: true,
          };
        }
      }
      throw new UncensoredCodeDaemonError(
        `The UncensoredCode daemon exited during startup (exit code ${child.exitCode ?? "unknown"}) at ${baseUrl}. The port may already be in use by another service, or another UncensoredCode daemon may be using a different token.`,
        "DAEMON_START_FAILED",
        "Run `uncensoredcode serve` to see daemon logs, choose another port with UNCENSOREDCODE_URL / --server, or stop the process using that port.",
      );
    }
    await delay(pollIntervalMs);
  }
  throw new UncensoredCodeDaemonError(
    `Timed out after ${Math.round(timeoutMs / 100) / 10}s waiting for the UncensoredCode daemon at ${targetBase} (last status: ${describeProbe(lastProbe)}). The port may be in use by a different service.`,
    "DAEMON_TIMEOUT",
    "Try another port with UNCENSOREDCODE_URL / --server, or run `uncensoredcode serve` to see daemon logs.",
  );
}
