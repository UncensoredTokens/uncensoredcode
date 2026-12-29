import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_DAEMON_PORT, UNCENSOREDCODE_VERSION } from "@uncensoredcode/protocol";
import { createDaemon, generateToken, type DaemonHandle } from "./app.ts";

export { generateToken };

export interface DaemonInfo {
  baseUrl: string;
  token: string;
  port: number;
  pid: number;
  version: string;
  startedAt: string;
}

export interface StoredDaemonInfo {
  baseUrl?: string;
  token?: string;
  port?: number;
  pid?: number;
  version?: string;
  startedAt?: string;
}

export interface DaemonCliOptions {
  port: number;
  host: string;
  home: string;
  quiet: boolean;
  token?: string;
}

export type ParsedDaemonArgs =
  | { kind: "run"; options: DaemonCliOptions }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "error"; message: string };

const DEFAULTS = {
  host: "127.0.0.1",
  port: DEFAULT_DAEMON_PORT,
};

function expandHome(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/") || input.startsWith("~\\")) return path.join(os.homedir(), input.slice(1));
  return input;
}

function envValue(env: Record<string, string | undefined>, key: string): string | undefined {
  const raw = env[key];
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function writeOut(text: string): void {
  try {
    process.stdout.write(text);
  } catch {
    void 0;
  }
}

function writeErr(text: string): void {
  try {
    process.stderr.write(text);
  } catch {
    void 0;
  }
}

export const HELP_TEXT = `UncensoredCode daemon v${UNCENSOREDCODE_VERSION}

Usage:
  uncensoredcode serve [options]
  bun apps/daemon/src/index.ts [options]

Options:
  --port <n>     Port to listen on (default: 4096 or UNCENSOREDCODE_PORT)
  --host <addr>  Address to bind (default: 127.0.0.1 or UNCENSOREDCODE_HOST)
  --home <dir>   UncensoredCode home directory (default: UNCENSOREDCODE_HOME or ~/.uncensoredcode)
  --quiet        Do not print the startup line
  --version      Print the version and exit
  --help         Show this help and exit

Environment:
  UNCENSOREDCODE_PORT      Default port when --port is not given
  UNCENSOREDCODE_HOST      Default bind address when --host is not given
  UNCENSOREDCODE_HOME      UncensoredCode home directory (default ~/.uncensoredcode)
  UNCENSOREDCODE_TOKEN     Authentication token (overrides the token in daemon.json)

The daemon writes connection details to <home>/daemon.json.
`;

function parsePort(raw: string, label: string): { port: number } | { error: string } {
  const value = raw.trim();
  if (!new RegExp("^\\d{1,5}$").test(value)) {
    return { error: `Invalid ${label}: "${raw}" (expected an integer between 0 and 65535).` };
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return { error: `Invalid ${label}: "${raw}" (expected an integer between 0 and 65535).` };
  }
  return { port };
}

export function parseDaemonArgs(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
): ParsedDaemonArgs {
  let portRaw: string | undefined;
  let portLabel: string | undefined;
  let hostRaw: string | undefined;
  let hostSet = false;
  let homeRaw: string | undefined;
  let homeSet = false;
  let quiet = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (arg === "--version" || arg === "-v") return { kind: "version" };
    if (arg === "--quiet" || arg === "-q") {
      quiet = true;
      continue;
    }
    if (arg === "--port" || arg === "--host" || arg === "--home") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        return { kind: "error", message: `Missing value for ${arg}.` };
      }
      i += 1;
      if (arg === "--port") {
        portRaw = value;
        portLabel = "--port";
      } else if (arg === "--host") {
        hostRaw = value;
        hostSet = true;
      } else {
        homeRaw = value;
        homeSet = true;
      }
      continue;
    }
    if (arg.startsWith("--port=")) {
      portRaw = arg.slice("--port=".length);
      portLabel = "--port";
      continue;
    }
    if (arg.startsWith("--host=")) {
      hostRaw = arg.slice("--host=".length);
      hostSet = true;
      continue;
    }
    if (arg.startsWith("--home=")) {
      homeRaw = arg.slice("--home=".length);
      homeSet = true;
      continue;
    }
    if (arg.startsWith("-")) {
      return { kind: "error", message: `Unknown option: ${arg}.` };
    }
    return { kind: "error", message: `Unexpected argument: ${arg}.` };
  }

  let port = DEFAULTS.port;
  if (portRaw !== undefined) {
    const parsed = parsePort(portRaw, portLabel ?? "--port");
    if ("error" in parsed) return { kind: "error", message: parsed.error };
    port = parsed.port;
  } else {
    const envPort = envValue(env, "UNCENSOREDCODE_PORT");
    if (envPort !== undefined) {
      const parsed = parsePort(envPort, "UNCENSOREDCODE_PORT");
      if ("error" in parsed) return { kind: "error", message: parsed.error };
      port = parsed.port;
    }
  }

  let host = DEFAULTS.host;
  if (hostSet) {
    const value = (hostRaw ?? "").trim();
    if (!value) return { kind: "error", message: "Missing value for --host." };
    host = value;
  } else {
    host = envValue(env, "UNCENSOREDCODE_HOST") ?? DEFAULTS.host;
  }

  let home: string;
  if (homeSet) {
    const value = (homeRaw ?? "").trim();
    if (!value) return { kind: "error", message: "Missing value for --home." };
    home = path.resolve(expandHome(value));
  } else {
    const envHome = envValue(env, "UNCENSOREDCODE_HOME");
    home = envHome ? path.resolve(expandHome(envHome)) : path.join(os.homedir(), ".uncensoredcode");
  }

  const token = envValue(env, "UNCENSOREDCODE_TOKEN");
  const options: DaemonCliOptions = { port, host, home, quiet };
  if (token !== undefined) options.token = token;
  return { kind: "run", options };
}

export function daemonInfoPath(homeDir: string): string {
  return path.join(homeDir, "daemon.json");
}

export function resolveDaemonToken(homeDir: string, envToken?: string): string {
  const explicit = envToken?.trim();
  if (explicit) return explicit;
  const existing = readDaemonInfo(homeDir);
  if (existing?.token) return existing.token;
  return generateToken();
}

export function readDaemonInfo(homeDir: string): StoredDaemonInfo | undefined {
  let raw: string;
  try {
    raw = readFileSync(daemonInfoPath(homeDir), "utf8");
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
  const info: StoredDaemonInfo = {};
  if (typeof record.baseUrl === "string" && record.baseUrl.trim()) info.baseUrl = record.baseUrl.trim();
  if (typeof record.token === "string" && record.token.length > 0) info.token = record.token;
  if (typeof record.port === "number" && Number.isFinite(record.port) && record.port > 0) info.port = Math.floor(record.port);
  if (typeof record.pid === "number" && Number.isFinite(record.pid) && record.pid > 0) info.pid = Math.floor(record.pid);
  if (typeof record.version === "string") info.version = record.version;
  if (typeof record.startedAt === "string") info.startedAt = record.startedAt;
  if (!info.baseUrl && !info.token && info.port === undefined) return undefined;
  return info;
}

export function writeDaemonInfo(homeDir: string, info: DaemonInfo): string {
  mkdirSync(homeDir, { recursive: true });
  const target = daemonInfoPath(homeDir);
  const temp = path.join(homeDir, `.daemon.json.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const data = `${JSON.stringify(info, null, 2)}\n`;
  writeFileSync(temp, data, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(temp, 0o600);
  } catch {
    void 0;
  }
  try {
    renameSync(temp, target);
  } catch {
    try {
      writeFileSync(target, data, { encoding: "utf8", mode: 0o600 });
    } finally {
      try {
        rmSync(temp, { force: true });
      } catch {
        void 0;
      }
    }
  }
  try {
    chmodSync(target, 0o600);
  } catch {
    void 0;
  }
  return target;
}

export function removeDaemonInfo(homeDir: string, pid?: number): boolean {
  const target = daemonInfoPath(homeDir);
  let raw: string;
  try {
    raw = readFileSync(target, "utf8");
  } catch {
    return false;
  }
  if (pid !== undefined) {
    let recordedPid: unknown;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        recordedPid = (parsed as Record<string, unknown>).pid;
      }
    } catch {
      return false;
    }
    if (recordedPid !== pid) return false;
  }
  try {
    rmSync(target, { force: true });
    return true;
  } catch {
    return false;
  }
}

function isAddressInUse(err: unknown): boolean {
  if (err && typeof err === "object") {
    const code = (err as { code?: unknown }).code;
    if (code === "EADDRINUSE") return true;
  }
  return /EADDRINUSE|address already in use|Failed to start server/i.test(errorText(err));
}

function describeListenError(err: unknown, host: string, port: number): string {
  if (isAddressInUse(err)) {
    return (
      `could not listen on http://${host}:${port}: the address is already in use. ` +
      "Another process (possibly an UncensoredCode daemon) is using that port. " +
      "Stop it or choose another port with --port / UNCENSOREDCODE_PORT."
    );
  }
  return `failed to start the HTTP server on http://${host}:${port}: ${errorText(err)}`;
}

async function probeExistingDaemon(baseUrl: string, token: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const normalized = baseUrl.replace(new RegExp("/+$"), "");
    const response = await fetch(`${normalized}/v1/health`, { method: "GET", headers, signal: controller.signal });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return false;
    const health = body as { ok?: unknown; name?: unknown };
    return health.ok === true && health.name === "uncensoredcode";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function installProcessHandlers(handle: DaemonHandle, home: string): void {
  let cleaned = false;
  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    try {
      removeDaemonInfo(home, process.pid);
    } catch {
      void 0;
    }
    try {
      await handle.close();
    } catch {
      void 0;
    }
  };
  const terminate = (code: number): void => {
    void cleanup().finally(() => process.exit(code));
  };
  process.once("SIGINT", () => terminate(0));
  process.once("SIGTERM", () => terminate(0));
  process.on("beforeExit", () => {
    void cleanup();
  });
  process.on("uncaughtException", (err) => {
    writeErr(`uncensoredcode: uncaught error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    terminate(1);
  });
  process.on("unhandledRejection", (reason) => {
    const detail = reason instanceof Error ? reason.stack ?? reason.message : String(reason);
    writeErr(`uncensoredcode: unhandled rejection: ${detail}\n`);
    terminate(1);
  });
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const parsed = parseDaemonArgs(argv);
  if (parsed.kind === "help") {
    writeOut(HELP_TEXT);
    return 0;
  }
  if (parsed.kind === "version") {
    writeOut(`${UNCENSOREDCODE_VERSION}\n`);
    return 0;
  }
  if (parsed.kind === "error") {
    writeErr(`uncensoredcode: ${parsed.message}\n`);
    return 1;
  }

  const options = parsed.options;
  const home = options.home;

  try {
    mkdirSync(home, { recursive: true });
  } catch (err) {
    writeErr(`uncensoredcode: could not create home directory ${home}: ${errorText(err)}\n`);
    return 1;
  }

  const existing = readDaemonInfo(home);
  if (existing && options.port !== 0 && existing.port === options.port && existing.baseUrl) {
    const healthy = await probeExistingDaemon(existing.baseUrl, existing.token ?? "");
    if (healthy) {
      writeOut(`UncensoredCode daemon already running at ${existing.baseUrl} (pid ${existing.pid ?? "unknown"})\n`);
      return 0;
    }
  }

  const token = resolveDaemonToken(home, options.token);

  let handle: DaemonHandle;
  try {
    handle = await createDaemon({
      homeDir: home,
      token,
      port: options.port,
      hostname: options.host,
    });
  } catch (err) {
    writeErr(`uncensoredcode: ${describeListenError(err, options.host, options.port)}\n`);
    return 1;
  }

  const info: DaemonInfo = {
    baseUrl: handle.baseUrl,
    token: handle.token,
    port: handle.port,
    pid: process.pid,
    version: UNCENSOREDCODE_VERSION,
    startedAt: new Date().toISOString(),
  };

  try {
    writeDaemonInfo(home, info);
  } catch (err) {
    try {
      await handle.close();
    } catch {
      void 0;
    }
    writeErr(`uncensoredcode: could not write ${daemonInfoPath(home)}: ${errorText(err)}\n`);
    return 1;
  }

  installProcessHandlers(handle, home);

  if (!options.quiet) {
    writeOut(`UncensoredCode daemon v${UNCENSOREDCODE_VERSION} listening on ${handle.baseUrl} (home: ${home})\n`);
  }
  return 0;
}

if (import.meta.main) {
  try {
    const code = await main();
    if (code !== 0) process.exit(code);
  } catch (err) {
    writeErr(`uncensoredcode: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    process.exit(1);
  }
}
