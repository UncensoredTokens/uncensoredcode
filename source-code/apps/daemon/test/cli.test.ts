import { afterEach, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { UNCENSOREDCODE_VERSION } from "@uncensoredcode/protocol";
import {
  daemonInfoPath,
  parseDaemonArgs,
  readDaemonInfo,
  removeDaemonInfo,
  resolveDaemonToken,
  writeDaemonInfo,
  type DaemonInfo,
} from "../src/index.ts";

const ENTRY = path.resolve(import.meta.dir, "..", "src", "index.ts");
const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..");
const tempDirs: string[] = [];

function makeTempDir(prefix = "uncensoredcode-daemon-cli-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
    } catch {
      void 0;
    }
  }
});

function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  const skipped = new Set(["UNCENSOREDCODE_HOME", "UNCENSOREDCODE_PORT", "UNCENSOREDCODE_HOST", "UNCENSOREDCODE_TOKEN", "UNCENSOREDCODE_URL"]);
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !skipped.has(key)) env[key] = value;
  }
  return { ...env, ...extra };
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runDaemonProcess(args: string[], env: Record<string, string>, timeoutMs = 15000): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY, ...args], {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        void 0;
      }
      reject(new Error(`daemon process timed out: ${args.join(" ")}\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("probe") });
  const port = probe.port ?? 0;
  await probe.stop(true);
  return port;
}

async function waitForExit(pid: number, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function killChild(child: ChildProcess | undefined): Promise<void> {
  const pid = child?.pid;
  if (!pid) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    void 0;
  }
  await waitForExit(pid);
}

describe("daemon CLI argument parsing", () => {
  test("applies defaults, environment fallbacks, and flags", () => {
    const defaults = parseDaemonArgs([], {});
    expect(defaults.kind).toBe("run");
    if (defaults.kind !== "run") return;
    expect(defaults.options.port).toBe(4096);
    expect(defaults.options.host).toBe("127.0.0.1");
    expect(defaults.options.home).toBe(path.join(os.homedir(), ".uncensoredcode"));
    expect(defaults.options.quiet).toBe(false);
    expect(defaults.options.token).toBeUndefined();

    const fromEnv = parseDaemonArgs([], {
      UNCENSOREDCODE_PORT: "5000",
      UNCENSOREDCODE_HOST: "0.0.0.0",
      UNCENSOREDCODE_HOME: "~/custom-home",
      UNCENSOREDCODE_TOKEN: "env-token",
    });
    expect(fromEnv.kind).toBe("run");
    if (fromEnv.kind !== "run") return;
    expect(fromEnv.options.port).toBe(5000);
    expect(fromEnv.options.host).toBe("0.0.0.0");
    expect(fromEnv.options.home).toBe(path.join(os.homedir(), "custom-home"));
    expect(fromEnv.options.token).toBe("env-token");

    const flags = parseDaemonArgs(
      ["--port=6001", "--host", "localhost", "--home", "/tmp/uncensoredcode-home", "--quiet"],
      { UNCENSOREDCODE_PORT: "5000", UNCENSOREDCODE_HOST: "0.0.0.0", UNCENSOREDCODE_HOME: "/tmp/other", UNCENSOREDCODE_TOKEN: "env-token" },
    );
    expect(flags.kind).toBe("run");
    if (flags.kind !== "run") return;
    expect(flags.options.port).toBe(6001);
    expect(flags.options.host).toBe("localhost");
    expect(flags.options.home).toBe(path.resolve("/tmp/uncensoredcode-home"));
    expect(flags.options.quiet).toBe(true);
    expect(flags.options.token).toBe("env-token");

    const zeroPort = parseDaemonArgs(["--port", "0"], {});
    expect(zeroPort.kind).toBe("run");
    if (zeroPort.kind === "run") expect(zeroPort.options.port).toBe(0);

    const envOverride = parseDaemonArgs([], { UNCENSOREDCODE_HOME: "/tmp/env-home", UNCENSOREDCODE_TOKEN: "  spaced-token  " });
    expect(envOverride.kind).toBe("run");
    if (envOverride.kind === "run") {
      expect(envOverride.options.home).toBe(path.resolve("/tmp/env-home"));
      expect(envOverride.options.token).toBe("spaced-token");
    }

    expect(parseDaemonArgs(["--help"], {})).toEqual({ kind: "help" });
    expect(parseDaemonArgs(["-h"], {})).toEqual({ kind: "help" });
    expect(parseDaemonArgs(["--version"], {})).toEqual({ kind: "version" });
    expect(parseDaemonArgs(["-v"], {})).toEqual({ kind: "version" });
  });

  test("reports invalid arguments", () => {
    const cases: Array<[string[], Record<string, string>]> = [
      [["--port", "70000"], {}],
      [["--port=abc"], {}],
      [["--port"], {}],
      [["--port="], {}],
      [["--host"], {}],
      [["--home"], {}],
      [["--unknown"], {}],
      [["positional"], {}],
      [[], { UNCENSOREDCODE_PORT: "not-a-port" }],
      [[], { UNCENSOREDCODE_PORT: "99999" }],
    ];
    for (const [argv, env] of cases) {
      const parsed = parseDaemonArgs(argv, env);
      expect(parsed.kind).toBe("error");
      if (parsed.kind === "error") expect(parsed.message.length).toBeGreaterThan(0);
    }
  });
});

describe("daemon.json helpers", () => {
  test("writes atomically, reads defensively, and removes only matching pids", () => {
    const dir = makeTempDir();
    const info: DaemonInfo = {
      baseUrl: "http://127.0.0.1:4096",
      token: "a".repeat(64),
      port: 4096,
      pid: process.pid,
      version: UNCENSOREDCODE_VERSION,
      startedAt: new Date().toISOString(),
    };
    const target = writeDaemonInfo(dir, info);
    expect(target).toBe(daemonInfoPath(dir));
    expect(readDaemonInfo(dir)).toEqual(info);
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(info);
    if (process.platform !== "win32") {
      expect(statSync(target).mode & 0o777).toBe(0o600);
    }
    expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);

    expect(removeDaemonInfo(dir, process.pid + 1)).toBe(false);
    expect(existsSync(target)).toBe(true);
    expect(removeDaemonInfo(dir, process.pid)).toBe(true);
    expect(existsSync(target)).toBe(false);
    expect(removeDaemonInfo(dir, process.pid)).toBe(false);
    expect(readDaemonInfo(dir)).toBeUndefined();
    expect(readDaemonInfo(path.join(dir, "missing"))).toBeUndefined();

    writeFileSync(target, "{not json", "utf8");
    expect(readDaemonInfo(dir)).toBeUndefined();
    expect(removeDaemonInfo(dir, process.pid)).toBe(false);
    expect(existsSync(target)).toBe(true);

    writeFileSync(target, JSON.stringify({ token: "only-token" }), "utf8");
    expect(readDaemonInfo(dir)).toEqual({ token: "only-token" });

    writeFileSync(target, "[]", "utf8");
    expect(readDaemonInfo(dir)).toBeUndefined();

    writeDaemonInfo(dir, info);
    expect(removeDaemonInfo(dir)).toBe(true);
    expect(existsSync(target)).toBe(false);
  });

  test("resolves tokens from env, existing daemon.json, or generates a new one", () => {
    const dir = makeTempDir();
    const generated = resolveDaemonToken(dir);
    expect(generated).toMatch(/^[0-9a-f]{64}$/);
    expect(resolveDaemonToken(dir)).not.toBe(generated);

    writeDaemonInfo(dir, {
      baseUrl: "http://127.0.0.1:4096",
      token: "stored-token-value",
      port: 4096,
      pid: 12345,
      version: UNCENSOREDCODE_VERSION,
      startedAt: new Date().toISOString(),
    });
    expect(resolveDaemonToken(dir)).toBe("stored-token-value");
    expect(resolveDaemonToken(dir, "env-token-value")).toBe("env-token-value");
    expect(resolveDaemonToken(dir, "   ")).toBe("stored-token-value");

    const fresh = makeTempDir();
    const first = resolveDaemonToken(fresh);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("daemon CLI process", () => {
  test("prints help and version and exits with errors for bad usage", async () => {
    const help = await runDaemonProcess(["--help"], cleanEnv());
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage:");
    expect(help.stdout).toContain("--port");
    expect(help.stdout).toContain("--home");
    expect(help.stdout).toContain("UNCENSOREDCODE_TOKEN");
    expect(help.stdout).toContain(UNCENSOREDCODE_VERSION);

    const version = await runDaemonProcess(["--version"], cleanEnv());
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toBe(UNCENSOREDCODE_VERSION);

    const bad = await runDaemonProcess(["--bogus"], cleanEnv());
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("Unknown option");

    const badPort = await runDaemonProcess(["--port", "nope"], cleanEnv());
    expect(badPort.code).toBe(1);
    expect(badPort.stderr).toContain("Invalid --port");
  });

  test("reports a helpful error when the port is already taken", async () => {
    const dir = makeTempDir();
    const home = path.join(dir, "home");
    const blocker = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("blocked") });
    try {
      const port = blocker.port ?? 0;
      const result = await runDaemonProcess(["--port", String(port), "--home", home, "--quiet"], cleanEnv());
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("already in use");
      expect(result.stderr).toContain(String(port));
      expect(existsSync(daemonInfoPath(home))).toBe(false);
    } finally {
      await blocker.stop(true);
    }
  });

  test("spawns detached with stdio ignored, writes daemon.json, serves health, and detects a running daemon", async () => {
    const dir = makeTempDir("uncensoredcode-daemon-spawn-");
    const home = path.join(dir, "home");
    const port = await freePort();
    let child: ChildProcess | undefined;
    let exited: number | null = null;
    try {
      child = spawn(process.execPath, [ENTRY, "--port", String(port), "--home", home, "--quiet"], {
        cwd: REPO_ROOT,
        env: cleanEnv(),
        stdio: "ignore",
        detached: true,
        windowsHide: true,
      });
      child.on("exit", (code) => {
        exited = code ?? -1;
      });
      child.unref();
      expect(child.pid).toBeGreaterThan(0);

      let info = readDaemonInfo(home);
      const deadline = Date.now() + 15000;
      while ((!info || info.port !== port) && Date.now() < deadline) {
        if (exited !== null) throw new Error(`daemon exited early with code ${exited}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
        info = readDaemonInfo(home);
      }
      expect(info).toBeDefined();
      expect(info?.port).toBe(port);
      expect(info?.baseUrl).toBe(`http://127.0.0.1:${port}`);
      expect(info?.pid).toBe(child.pid);
      expect(info?.version).toBe(UNCENSOREDCODE_VERSION);
      expect(typeof info?.startedAt).toBe("string");
      expect(Number.isNaN(Date.parse(info?.startedAt ?? ""))).toBe(false);
      expect(info?.token).toMatch(/^[0-9a-f]{64}$/);

      const raw = JSON.parse(readFileSync(daemonInfoPath(home), "utf8")) as Record<string, unknown>;
      expect(Object.keys(raw).sort()).toEqual(["baseUrl", "pid", "port", "startedAt", "token", "version"]);

      const health = await fetch(`${info?.baseUrl}/health`);
      expect(health.status).toBe(200);
      const healthBody: any = await health.json();
      expect(healthBody).toMatchObject({ ok: true, name: "uncensoredcode", version: UNCENSOREDCODE_VERSION });
      expect(healthBody.home).toBe(path.resolve(home));
      expect(healthBody).not.toHaveProperty("token");

      const providers = await fetch(`${info?.baseUrl}/v1/providers`, {
        headers: { Authorization: `Bearer ${info?.token}` },
      });
      expect(providers.status).toBe(200);
      const providersBody: any = await providers.json();
      expect(providersBody.providers).toEqual([]);

      const second = await runDaemonProcess(["--port", String(port), "--home", home], cleanEnv());
      expect(second.code).toBe(0);
      expect(second.stdout).toContain("already running");
      expect(second.stdout).toContain(`http://127.0.0.1:${port}`);
      expect(second.stdout).toContain(`pid ${child.pid}`);
      expect(readDaemonInfo(home)?.token).toBe(info?.token);
      expect(readDaemonInfo(home)?.pid).toBe(child.pid);

      if (process.platform !== "win32") {
        const pid = child.pid as number;
        process.kill(pid, "SIGTERM");
        await waitForExit(pid);
        const goneDeadline = Date.now() + 3000;
        while (existsSync(daemonInfoPath(home)) && Date.now() < goneDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(existsSync(daemonInfoPath(home))).toBe(false);
      }
    } finally {
      await killChild(child);
    }
  }, 30000);
});
