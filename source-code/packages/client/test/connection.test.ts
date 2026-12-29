import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  UncensoredCodeDaemonError,
  daemonInfoPath,
  discoverDaemon,
  ensureDaemon,
  probeDaemon,
  readDaemonInfo,
  resolveConnectionInfo,
  resolveDaemonSpawn,
  resolveHomeDir,
} from "../src/index.ts";
import { freePort, startFakeDaemon } from "./fake-daemon.ts";

const ENV_KEYS = [
  "UNCENSOREDCODE_URL",
  "UNCENSOREDCODE_TOKEN",
  "UNCENSOREDCODE_HOME",
  "UNCENSOREDCODE_DAEMON_ENTRY",
  "UNCENSOREDCODE_DAEMON_BIN",
] as const;
const originalEnv: Record<string, string | undefined> = {};

function clearUncensoredCodeEnv(): void {
  for (const key of ENV_KEYS) delete process.env[key];
}

function writeDaemonJson(homeDir: string, info: Record<string, unknown>): void {
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(path.join(homeDir, "daemon.json"), JSON.stringify(info));
}

function tempDir(): string {
  return mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-client-test-"));
}

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("home directory and daemon.json", () => {
  test("resolves home from argument, env, then ~/.uncensoredcode", () => {
    const dir = tempDir();
    try {
      expect(resolveHomeDir(dir)).toBe(path.resolve(dir));
      process.env.UNCENSOREDCODE_HOME = path.join(dir, "custom-home");
      expect(resolveHomeDir()).toBe(path.join(dir, "custom-home"));
      expect(resolveHomeDir(dir)).toBe(path.resolve(dir));
      delete process.env.UNCENSOREDCODE_HOME;
      expect(resolveHomeDir()).toBe(path.join(os.homedir(), ".uncensoredcode"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reads and validates daemon.json defensively", () => {
    const dir = tempDir();
    try {
      expect(readDaemonInfo(dir)).toBeUndefined();
      mkdirSync(dir, { recursive: true });
      daemonInfoPath(dir);
      writeFileSync(path.join(dir, "daemon.json"), "not json");
      expect(readDaemonInfo(dir)).toBeUndefined();
      writeFileSync(path.join(dir, "daemon.json"), "[]");
      expect(readDaemonInfo(dir)).toBeUndefined();
      writeFileSync(path.join(dir, "daemon.json"), JSON.stringify({ token: "only-token" }));
      expect(readDaemonInfo(dir)).toBeUndefined();

      writeFileSync(
        path.join(dir, "daemon.json"),
        JSON.stringify({ baseUrl: "http://127.0.0.1:4555/", token: "tok", port: 4555, pid: 99 }),
      );
      expect(readDaemonInfo(dir)).toEqual({ baseUrl: "http://127.0.0.1:4555", token: "tok", port: 4555, pid: 99 });

      writeFileSync(path.join(dir, "daemon.json"), JSON.stringify({ port: 4666, token: "t2" }));
      expect(readDaemonInfo(dir)).toEqual({
        baseUrl: "http://127.0.0.1:4666",
        token: "t2",
        port: 4666,
        pid: 0,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("resolveConnectionInfo", () => {
  test("returns undefined when nothing is configured", async () => {
    const dir = tempDir();
    try {
      expect(await resolveConnectionInfo({ homeDir: dir })).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reads daemon.json and applies env and option precedence", async () => {
    const dir = tempDir();
    try {
      writeDaemonJson(dir, { baseUrl: "http://127.0.0.1:4555", token: "file-token", port: 4555, pid: 4321 });
      expect(await resolveConnectionInfo({ homeDir: dir })).toEqual({
        baseUrl: "http://127.0.0.1:4555",
        token: "file-token",
        port: 4555,
        pid: 4321,
      });

      process.env.UNCENSOREDCODE_TOKEN = "env-token";
      expect((await resolveConnectionInfo({ homeDir: dir }))?.token).toBe("env-token");
      expect((await resolveConnectionInfo({ homeDir: dir, token: "opt-token" }))?.token).toBe("opt-token");
      delete process.env.UNCENSOREDCODE_TOKEN;

      process.env.UNCENSOREDCODE_URL = "http://127.0.0.1:4777/";
      const otherBase = await resolveConnectionInfo({ homeDir: dir });
      expect(otherBase).toEqual({
        baseUrl: "http://127.0.0.1:4777",
        token: "",
        port: 4777,
        pid: 0,
      });

      process.env.UNCENSOREDCODE_TOKEN = "env-token";
      expect((await resolveConnectionInfo({ homeDir: dir }))?.token).toBe("env-token");
      expect((await resolveConnectionInfo({ homeDir: dir, baseUrl: "http://127.0.0.1:4555" }))?.token).toBe("env-token");

      delete process.env.UNCENSOREDCODE_URL;
      delete process.env.UNCENSOREDCODE_TOKEN;
      expect(await resolveConnectionInfo({ homeDir: dir, baseUrl: "http://127.0.0.1:4888/" })).toEqual({
        baseUrl: "http://127.0.0.1:4888",
        token: "",
        port: 4888,
        pid: 0,
      });
      expect(await resolveConnectionInfo({ token: "solo-token", homeDir: dir })).toEqual({
        baseUrl: "http://127.0.0.1:4555",
        token: "solo-token",
        port: 4555,
        pid: 4321,
      });

      process.env.UNCENSOREDCODE_HOME = dir;
      expect((await resolveConnectionInfo())?.token).toBe("file-token");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("discoverDaemon and probeDaemon", () => {
  test("finds a healthy daemon with a matching token", async () => {
    const dir = tempDir();
    const daemon = startFakeDaemon("file-token");
    try {
      writeDaemonJson(dir, { baseUrl: daemon.baseUrl, token: daemon.token, port: daemon.port, pid: 777 });
      const discovered = await discoverDaemon({ homeDir: dir });
      expect(discovered?.info).toEqual({ baseUrl: daemon.baseUrl, token: daemon.token, port: daemon.port, pid: 777 });
      expect(discovered?.health.name).toBe("uncensoredcode");
      expect(discovered?.health.version).toBe("0.1.0-test");

      writeDaemonJson(dir, { baseUrl: daemon.baseUrl, token: "stale-token", port: daemon.port, pid: 777 });
      expect(await discoverDaemon({ homeDir: dir })).toBeUndefined();
      expect((await probeDaemon({ baseUrl: daemon.baseUrl, token: "stale-token", port: daemon.port, pid: 0 })).state).toBe(
        "unauthorized",
      );

      expect(await discoverDaemon({ homeDir: dir, token: daemon.token })).toBeDefined();
    } finally {
      daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("returns undefined when daemon.json points at a dead port", async () => {
    const dir = tempDir();
    try {
      const port = await freePort();
      writeDaemonJson(dir, { baseUrl: `http://127.0.0.1:${port}`, token: "tok", port, pid: 123 });
      expect(await discoverDaemon({ homeDir: dir })).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects a foreign service that is not UncensoredCode", async () => {
    const foreign = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.json({ ok: true, name: "something-else", version: "1.0.0" }),
    });
    try {
      const probe = await probeDaemon({
        baseUrl: `http://127.0.0.1:${foreign.port}`,
        token: "any",
        port: foreign.port ?? 0,
        pid: 0,
      });
      expect(probe.state).toBe("foreign");
      const dir = tempDir();
      try {
        writeDaemonJson(dir, { baseUrl: `http://127.0.0.1:${foreign.port}`, token: "any", port: foreign.port, pid: 1 });
        expect(await discoverDaemon({ homeDir: dir })).toBeUndefined();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    } finally {
      foreign.stop(true);
    }
  });
});

describe("ensureDaemon", () => {
  test("reuses a healthy daemon without spawning", async () => {
    const dir = tempDir();
    const daemon = startFakeDaemon("live-token");
    try {
      writeDaemonJson(dir, { baseUrl: daemon.baseUrl, token: daemon.token, port: daemon.port, pid: 321 });
      const result = await ensureDaemon({ homeDir: dir });
      expect(result.spawned).toBe(false);
      expect(result.info.baseUrl).toBe(daemon.baseUrl);
      expect(result.info.token).toBe("live-token");
      expect(result.info.pid).toBe(321);
      expect(result.health.version).toBe("0.1.0-test");
      const config = await result.client.getConfig();
      expect(config.config.version).toBe(1);
    } finally {
      daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("attaches to a local daemon by discovering its home from the public health response", async () => {
    const dir = tempDir();
    const liveHome = path.join(dir, "live-home");
    const otherHome = path.join(dir, "other-home");
    mkdirSync(otherHome, { recursive: true });
    const token = "discovered-token";
    let baseUrl = "";
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url);
        const auth = request.headers.get("authorization");
        if (url.pathname === "/v1/health") {
          if (auth !== null && auth !== `Bearer ${token}`) return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
          return Response.json({ ok: true, name: "uncensoredcode", version: "9.9.9-live", uptimeMs: 77, home: liveHome });
        }
        if (auth !== `Bearer ${token}`) return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
        return Response.json({ error: { message: "not found" } }, { status: 404 });
      },
    });
    try {
      baseUrl = `http://127.0.0.1:${server.port}`;
      writeDaemonJson(liveHome, { baseUrl, token, port: server.port, pid: 4321 });
      expect((await probeDaemon({ baseUrl, token: "", port: server.port, pid: 0 })).state).toBe("unauthorized");
      const result = await ensureDaemon({ homeDir: otherHome, baseUrl });
      expect(result.spawned).toBe(false);
      expect(result.info.token).toBe(token);
      expect(result.info.pid).toBe(4321);
      expect(result.health.home).toBe(liveHome);
      expect(result.health.version).toBe("9.9.9-live");
    } finally {
      server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reports a token mismatch when an explicit token is rejected", async () => {
    const dir = tempDir();
    const daemon = startFakeDaemon("live-token");
    try {
      writeDaemonJson(dir, { baseUrl: daemon.baseUrl, token: daemon.token, port: daemon.port, pid: 321 });
      let caught: unknown;
      try {
        await ensureDaemon({ homeDir: dir, token: "wrong-token", timeoutMs: 500 });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UncensoredCodeDaemonError);
      expect((caught as UncensoredCodeDaemonError).code).toBe("DAEMON_UNAUTHORIZED");
      expect((caught as UncensoredCodeDaemonError).message).toContain("rejected the UncensoredCode token");
      expect(daemon.requests.every((request) => request.method === "GET")).toBe(true);
    } finally {
      daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("does not spawn a local daemon for an unreachable remote server", async () => {
    const dir = tempDir();
    try {
      let caught: unknown;
      try {
        await ensureDaemon({
          homeDir: dir,
          baseUrl: "http://uncensoredcode.invalid:4096",
          token: "t",
          fetch: async () => {
            throw new TypeError("dns failure");
          },
          timeoutMs: 500,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UncensoredCodeDaemonError);
      expect((caught as UncensoredCodeDaemonError).code).toBe("DAEMON_UNREACHABLE");
      expect((caught as UncensoredCodeDaemonError).message).toContain("http://uncensoredcode.invalid:4096");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("spawns a local daemon when daemon.json is stale and waits for it to become healthy", async () => {
    const dir = tempDir();
    const homeDir = path.join(dir, "home");
    const stalePort = await freePort();
    const port = await freePort();
    writeDaemonJson(homeDir, {
      baseUrl: `http://127.0.0.1:${stalePort}`,
      token: "stale-token",
      port: stalePort,
      pid: 999999,
    });
    const entry = path.join(dir, "fake-daemon.mjs");
    writeFileSync(
      entry,
      [
        'import { mkdirSync, writeFileSync } from "node:fs";',
        'import path from "node:path";',
        "const home = process.env.UNCENSOREDCODE_HOME;",
        "const port = Number(process.env.UNCENSOREDCODE_PORT || 4096);",
        'const token = process.env.UNCENSOREDCODE_TOKEN || "spawned-token-abc";',
        "const server = Bun.serve({",
        "  port,",
        '  hostname: "127.0.0.1",',
        "  fetch(request) {",
        "    const url = new URL(request.url);",
        '    if (url.pathname === "/v1/health") {',
        '      if (request.headers.get("authorization") !== `Bearer ${token}`) {',
        '        return Response.json({ error: { message: "bad token" } }, { status: 401 });',
        "      }",
        '      return Response.json({ ok: true, name: "uncensoredcode", version: "9.9.9-fake", uptimeMs: 5, home });',
        "    }",
        '    return Response.json({ error: { message: "not found" } }, { status: 404 });',
        "  },",
        "});",
        "mkdirSync(home, { recursive: true });",
        'writeFileSync(path.join(home, "daemon.json"), JSON.stringify({ baseUrl: `http://127.0.0.1:${server.port}`, token, port: server.port, pid: process.pid }));',
      ].join("\n"),
    );

    let spawnedPid = 0;
    try {
      const result = await ensureDaemon({
        homeDir,
        baseUrl: `http://127.0.0.1:${port}`,
        daemonEntry: entry,
        bunPath: process.execPath,
        timeoutMs: 10000,
        pollIntervalMs: 50,
      });
      spawnedPid = result.info.pid;
      expect(result.spawned).toBe(true);
      expect(result.info.baseUrl).toBe(`http://127.0.0.1:${port}`);
      expect(result.info.port).toBe(port);
      expect(result.info.token).toBe("spawned-token-abc");
      expect(result.info.pid).toBeGreaterThan(0);
      expect(result.health.version).toBe("9.9.9-fake");
      const authHealth = await result.client.health({ auth: true });
      expect(authHealth.home).toBe(homeDir);
      const onDisk = JSON.parse(readFileSync(path.join(homeDir, "daemon.json"), "utf8"));
      expect(onDisk.port).toBe(port);
      expect(onDisk.pid).toBe(result.info.pid);

      const second = await ensureDaemon({ homeDir });
      expect(second.spawned).toBe(false);
      expect(second.info.pid).toBe(result.info.pid);
      expect(second.info.token).toBe("spawned-token-abc");
    } finally {
      if (spawnedPid > 0) {
        try {
          process.kill(spawnedPid);
        } catch {
          undefined;
        }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("passes an explicit token to a spawned daemon", async () => {
    const dir = tempDir();
    const homeDir = path.join(dir, "home");
    const port = await freePort();
    const entry = path.join(dir, "fake-daemon.mjs");
    writeFileSync(
      entry,
      [
        'import { mkdirSync, writeFileSync } from "node:fs";',
        'import path from "node:path";',
        "const home = process.env.UNCENSOREDCODE_HOME;",
        "const port = Number(process.env.UNCENSOREDCODE_PORT || 4096);",
        "const token = process.env.UNCENSOREDCODE_TOKEN;",
        "const server = Bun.serve({",
        "  port,",
        '  hostname: "127.0.0.1",',
        "  fetch(request) {",
        "    const url = new URL(request.url);",
        '    if (url.pathname === "/v1/health") {',
        '      if (request.headers.get("authorization") !== `Bearer ${token}`) {',
        '        return Response.json({ error: { message: "bad token" } }, { status: 401 });',
        "      }",
        '      return Response.json({ ok: true, name: "uncensoredcode", version: "9.9.9-fake", uptimeMs: 5, home });',
        "    }",
        '    return Response.json({ error: { message: "not found" } }, { status: 404 });',
        "  },",
        "});",
        "mkdirSync(home, { recursive: true });",
        'writeFileSync(path.join(home, "daemon.json"), JSON.stringify({ baseUrl: `http://127.0.0.1:${server.port}`, token, port: server.port, pid: process.pid }));',
      ].join("\n"),
    );
    let spawnedPid = 0;
    try {
      const result = await ensureDaemon({
        homeDir,
        baseUrl: `http://127.0.0.1:${port}`,
        token: "explicit-token-xyz",
        daemonEntry: entry,
        bunPath: process.execPath,
        timeoutMs: 10000,
        pollIntervalMs: 50,
      });
      spawnedPid = result.info.pid;
      expect(result.spawned).toBe(true);
      expect(result.info.token).toBe("explicit-token-xyz");
      expect(result.health.version).toBe("9.9.9-fake");
    } finally {
      if (spawnedPid > 0) {
        try {
          process.kill(spawnedPid);
        } catch {
          undefined;
        }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("explains port conflicts when the spawned daemon exits during startup", async () => {
    const dir = tempDir();
    const homeDir = path.join(dir, "home");
    const foreign = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => Response.json({ ok: true, name: "some-other-service" }),
    });
    const entry = path.join(dir, "crashing-daemon.mjs");
    writeFileSync(
      entry,
      [
        "const port = Number(process.env.UNCENSOREDCODE_PORT || 4096);",
        'Bun.serve({ port, hostname: "127.0.0.1", fetch: () => new Response("conflict") });',
      ].join("\n"),
    );
    try {
      let caught: unknown;
      try {
        await ensureDaemon({
          homeDir,
          baseUrl: `http://127.0.0.1:${foreign.port}`,
          daemonEntry: entry,
          bunPath: process.execPath,
          timeoutMs: 6000,
          pollIntervalMs: 40,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UncensoredCodeDaemonError);
      const daemonError = caught as UncensoredCodeDaemonError;
      expect(daemonError.code).toBe("DAEMON_START_FAILED");
      expect(daemonError.message).toContain(`http://127.0.0.1:${foreign.port}`);
      expect(daemonError.message).toContain("port may already be in use");
      expect(existsSync(path.join(homeDir, "daemon.json"))).toBe(false);
    } finally {
      foreign.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("times out with a helpful message when the daemon never becomes healthy", async () => {
    const dir = tempDir();
    const homeDir = path.join(dir, "home");
    const port = await freePort();
    const entry = path.join(dir, "silent-daemon.mjs");
    const pidFile = path.join(dir, "silent.pid");
    writeFileSync(
      entry,
      [
        'import { mkdirSync, writeFileSync } from "node:fs";',
        `mkdirSync(${JSON.stringify(homeDir)}, { recursive: true });`,
        `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
        "setInterval(() => {}, 1000);",
      ].join("\n"),
    );
    try {
      let caught: unknown;
      try {
        await ensureDaemon({
          homeDir,
          baseUrl: `http://127.0.0.1:${port}`,
          daemonEntry: entry,
          bunPath: process.execPath,
          timeoutMs: 500,
          pollIntervalMs: 50,
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(UncensoredCodeDaemonError);
      const daemonError = caught as UncensoredCodeDaemonError;
      expect(daemonError.code).toBe("DAEMON_TIMEOUT");
      expect(daemonError.message).toContain("Timed out");
      expect(daemonError.message).toContain("port may be in use by a different service");
    } finally {
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, "utf8"));
        try {
          process.kill(pid);
        } catch {
          undefined;
        }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("prefers the bundled daemon binary next to a packaged CLI", () => {
    const dir = tempDir();
    try {
      const binDir = path.join(dir, "bin");
      mkdirSync(binDir, { recursive: true });
      const cliName = process.platform === "win32" ? "uncensoredcode.exe" : "uncensoredcode";
      const daemonName = process.platform === "win32" ? "uncensoredcode-daemon.exe" : "uncensoredcode-daemon";
      const cli = path.join(binDir, cliName);
      const daemon = path.join(binDir, daemonName);
      writeFileSync(cli, "");
      writeFileSync(daemon, "");
      const bundled = resolveDaemonSpawn({
        execPath: cli,
        startDir: path.join(dir, "empty"),
        repoRoot: path.join(dir, "empty"),
        bunPath: "bun",
      });
      expect(bundled).toEqual({ command: daemon, args: [], cwd: binDir });

      const nestedDir = path.join(binDir, "daemon");
      mkdirSync(nestedDir, { recursive: true });
      const nestedDaemon = path.join(nestedDir, daemonName);
      writeFileSync(nestedDaemon, "");
      rmSync(daemon);
      const nested = resolveDaemonSpawn({
        execPath: cli,
        startDir: path.join(dir, "empty"),
        repoRoot: path.join(dir, "empty"),
        bunPath: "bun",
      });
      expect(nested).toEqual({ command: nestedDaemon, args: [], cwd: nestedDir });

      const overrideDir = path.join(dir, "override");
      mkdirSync(overrideDir, { recursive: true });
      const override = path.join(overrideDir, daemonName);
      writeFileSync(override, "");
      process.env.UNCENSOREDCODE_DAEMON_BIN = override;
      const overridden = resolveDaemonSpawn({
        execPath: cli,
        startDir: path.join(dir, "empty"),
        repoRoot: path.join(dir, "empty"),
        bunPath: "bun",
      });
      expect(overridden).toEqual({ command: override, args: [], cwd: overrideDir });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("resolves the dev daemon entry relative to the repository", () => {
    const dir = tempDir();
    try {
      const entry = path.join(dir, "apps", "daemon", "src", "index.ts");
      mkdirSync(path.dirname(entry), { recursive: true });
      writeFileSync(entry, "export {};\n");
      writeFileSync(path.join(dir, "package.json"), "{}\n");
      const startDir = path.join(dir, "apps", "cli", "src");
      mkdirSync(startDir, { recursive: true });
      const spec = resolveDaemonSpawn({ startDir, bunPath: "bun" });
      expect(spec).toEqual({ command: "bun", args: [entry], cwd: path.resolve(dir) });

      const missing = resolveDaemonSpawn({ startDir, entry: path.join(dir, "nope.ts"), bunPath: "bun" });
      const stillFound = missing?.args.some((arg) => arg.endsWith(path.join("apps", "daemon", "src", "index.ts")));
      expect(stillFound || missing === undefined || missing.args[0] === "serve").toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
