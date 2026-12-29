import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { UNCENSOREDCODE_VERSION, type Plan, type UncensoredCodeEvent, type SwarmState } from "@uncensoredcode/protocol";
import { startFakeCliDaemon, type FakeCliDaemon, type FakeDaemonHandlers } from "./fake-daemon.ts";

const CLI_ENTRY = path.resolve(import.meta.dir, "..", "src", "index.ts");
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-cli-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        undefined;
      }
    }
  }
});

interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], options: { env?: Record<string, string>; cwd?: string; timeoutMs?: number } = {}): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_ENTRY, ...args], {
      cwd: options.cwd ?? path.resolve(import.meta.dir, ".."),
      env: { ...process.env, NO_COLOR: "1", UNCENSOREDCODE_REDUCED_MOTION: "1", ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`CLI timed out: ${args.join(" ")}\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, options.timeoutMs ?? 15000);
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

function envFor(daemon: FakeCliDaemon, extra: Record<string, string> = {}): Record<string, string> {
  return { UNCENSOREDCODE_URL: daemon.baseUrl, UNCENSOREDCODE_TOKEN: daemon.token, ...extra };
}

function withDaemon(handlers: FakeDaemonHandlers, fn: (daemon: FakeCliDaemon) => Promise<void>): Promise<void> {
  const daemon = startFakeCliDaemon({ handlers });
  return fn(daemon).finally(() => daemon.stop());
}

const APPROVAL_HANDLERS: FakeDaemonHandlers = {
  onMessage: async (ctx) => {
    ctx.emit({
      type: "tool.started",
      toolCallId: "call-1",
      name: "bash",
      arguments: '{"command":"bun test"}',
      summary: "bun test",
    });
    const decision = await ctx.requestApproval({
      id: "appr-1",
      toolCallId: "call-1",
      toolName: "bash",
      arguments: '{"command":"bun test"}',
      summary: "Run the test suite",
    });
    ctx.emit({
      type: "tool.completed",
      toolCallId: "call-1",
      name: "bash",
      result: decision === "deny" ? "denied by user" : "12 tests passed",
      isError: decision === "deny",
    });
    await ctx.deltas("msg-approval", [`decision ${decision}\n`]);
    ctx.emit({
      type: "message.completed",
      message: ctx.assistantMessage("msg-approval", `decision ${decision}\n`, {
        usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34, costUsd: 0.002 },
      }),
    });
  },
};

describe("uncensoredcode help and version", () => {
  test("prints help, run help and version", async () => {
    const help = await runCli(["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("uncensoredcode — a terminal coding agent");
    expect(help.stdout).toContain("uncensoredcode run [options] <prompt...>");
    expect(help.stdout).toContain("UNCENSOREDCODE_URL");

    const runHelp = await runCli(["run", "--help"]);
    expect(runHelp.code).toBe(0);
    expect(runHelp.stdout).toContain("--json");
    expect(runHelp.stdout).toContain("Exit codes: 0 success, 1 error or cancelled, 130 interrupted.");

    const version = await runCli(["--version"]);
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toBe(`uncensoredcode ${UNCENSOREDCODE_VERSION}`);

    const unknown = await runCli(["frobnicate"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('unknown command "frobnicate"');
  });
});

describe("uncensoredcode run headless", () => {
  test("streams assistant text to stdout and tool chatter to stderr", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--cwd", workdir, "say", "hello"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("Hello from uncensoredcode!\n");
      expect(result.stderr).toContain("build · New session");
      expect(result.stderr).toContain("run started");
      expect(result.stderr).toContain("tokens 12 in · 5 out");
      expect(result.stderr).not.toContain("error");

      const sessionPosts = daemon.requests.filter((request) => request.method === "POST" && request.path === "/v1/sessions");
      expect(sessionPosts).toHaveLength(1);
      expect(sessionPosts[0].body).toMatchObject({ workspace: workdir, mode: "build" });
      const messagePosts = daemon.requests.filter((request) => request.path.endsWith("/messages"));
      expect(messagePosts).toHaveLength(1);
      expect(messagePosts[0].body).toEqual({ text: "say hello", mode: "build" });

      const sseIndex = daemon.requests.findIndex((request) => request.path === "/v1/events");
      const postIndex = daemon.requests.findIndex((request) => request.path.endsWith("/messages"));
      expect(sseIndex).toBeGreaterThanOrEqual(0);
      expect(sseIndex).toBeLessThan(postIndex);

      const session = [...daemon.sessions.values()][0];
      expect(session.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
      expect(session.title).toBe("say hello");
    });
  });

  test("--json emits NDJSON events on stdout and keeps stdout machine readable", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--json", "--cwd", workdir, "hi there"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      const lines = result.stdout.trim().split("\n");
      expect(lines.length).toBeGreaterThan(3);
      const events = lines.map((line) => JSON.parse(line) as UncensoredCodeEvent);
      for (const event of events) {
        expect(typeof event.type).toBe("string");
        expect(event.sessionId).toBeTruthy();
      }
      const types = events.map((event) => event.type);
      expect(types).toContain("run.started");
      expect(types).toContain("message.delta");
      expect(types).toContain("message.completed");
      expect(types).toContain("run.completed");
      const deltas = events.filter((event) => event.type === "message.delta").map((event) => (event.type === "message.delta" ? event.delta : ""));
      expect(deltas.join("")).toBe("Hello from uncensoredcode!\n");
      expect(result.stderr).toBe("");
      expect(result.stdout).not.toContain("run started");
    });
  });

  test("--quiet suppresses chatter but keeps stdout clean", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--quiet", "--cwd", workdir, "quiet please"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("Hello from uncensoredcode!\n");
      expect(result.stderr).toBe("");
    });
  });

  test("denies approval requests without --auto and prints a notice", async () => {
    await withDaemon(APPROVAL_HANDLERS, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--cwd", workdir, "run tests"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("decision deny\n");
      expect(result.stderr).toContain("approval requested for bash");
      expect(result.stderr).toContain("denied in headless mode");
      expect(result.stderr).toContain("bash");
      expect(result.stderr).toContain("note: some tool calls were denied");
      expect(daemon.approvals).toEqual([{ id: "appr-1", decision: "deny" }]);
    });
  });

  test("--auto sets autoApprove and answers approval requests with allow_once", async () => {
    await withDaemon(APPROVAL_HANDLERS, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--auto", "--cwd", workdir, "run tests"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("decision allow_once\n");
      expect(result.stderr).toContain("approving bash");
      expect(daemon.approvals).toEqual([{ id: "appr-1", decision: "allow_once" }]);
      const messagePost = daemon.requests.find((request) => request.path.endsWith("/messages"));
      expect(messagePost?.body).toMatchObject({ text: "run tests", autoApprove: true });
    });
  });

  test("--plan prints the plan card and an approval hint", async () => {
    const handlers: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        const plan: Plan = {
          id: "plan-1",
          goal: "Add a parser",
          summary: "Three step plan",
          tasks: [
            { id: "t1", title: "Write the parser", description: "Write it", status: "pending" },
            { id: "t2", title: "Add tests", description: "Test it", status: "pending", owner: "worker-1" },
          ],
          risks: ["Edge cases"],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        ctx.emit({ type: "plan.updated", plan });
        await ctx.deltas("msg-plan", ["I drafted a plan for you.\n"]);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg-plan", "I drafted a plan for you.\n") });
      },
    };
    await withDaemon(handlers, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--plan", "--cwd", workdir, "add a parser"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("I drafted a plan for you.\n");
      expect(result.stderr).toContain("plan");
      expect(result.stderr).toContain("Plan · Add a parser");
      expect(result.stderr).toContain("current plan");
      expect(result.stderr).toContain("1. ○ Write the parser");
      expect(result.stderr).toContain("2. ○ Add tests @worker-1");
      expect(result.stderr).not.toContain("awaiting approval");
      expect(result.stderr).not.toContain("/approve");
      const session = [...daemon.sessions.values()][0];
      expect(session.plan?.goal).toBe("Add a parser");
      const messagePost = daemon.requests.find((request) => request.path.endsWith("/messages"));
      expect(messagePost?.body).toMatchObject({ text: "add a parser", mode: "plan" });
    });
  });

  test("--swarm reports worker lanes and the swarm summary", async () => {
    const handlers: FakeDaemonHandlers = {
      onSwarm: async (ctx) => {
        const worker = (id: string, title: string, status: SwarmState["workers"][number]["status"], extra: Partial<SwarmState["workers"][number]> = {}) => ({
          id,
          taskId: `task-${id}`,
          title,
          role: "implementer",
          description: "",
          status,
          files: [],
          dependsOn: [],
          acceptance: [],
          ...extra,
        });
        ctx.emit({
          type: "swarm.updated",
          swarm: {
            id: "swarm-1",
            goal: ctx.text,
            status: "planning",
            concurrency: 2,
            workers: [worker("w1", "Parser work", "queued"), worker("w2", "Lint work", "queued")],
            startedAt: new Date().toISOString(),
          },
        });
        await ctx.sleep(10);
        ctx.emit({
          type: "swarm.updated",
          swarm: {
            id: "swarm-1",
            goal: ctx.text,
            status: "running",
            concurrency: 2,
            workers: [worker("w1", "Parser work", "running"), worker("w2", "Lint work", "running")],
            startedAt: new Date().toISOString(),
          },
        });
        await ctx.sleep(10);
        ctx.emit({
          type: "swarm.updated",
          swarm: {
            id: "swarm-1",
            goal: ctx.text,
            status: "done",
            concurrency: 2,
            workers: [
              worker("w1", "Parser work", "done", { summary: "Parser rewritten" }),
              worker("w2", "Lint work", "conflict", { error: "Merge conflict in lint.ts" }),
            ],
            summary: "Merged 2 branches with 1 conflict resolved",
            startedAt: new Date().toISOString(),
          },
        });
        await ctx.deltas("msg-swarm", ["Swarm finished.\n"], 2);
        ctx.emit({ type: "message.completed", message: ctx.assistantMessage("msg-swarm", "Swarm finished.\n") });
      },
    };
    await withDaemon(handlers, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--swarm", "--cwd", workdir, "refactor everything"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(0);
      expect(result.stdout).toBe("Swarm finished.\n");
      expect(result.stderr).toContain("swarm");
      expect(result.stderr).toContain("planning");
      expect(result.stderr).toContain("Parser work");
      expect(result.stderr).toContain("(done)");
      expect(result.stderr).toContain("Merge conflict in lint.ts");
      expect(result.stderr).toContain("Merged 2 branches with 1 conflict resolved");
      const swarmPost = daemon.requests.find((request) => request.path.endsWith("/swarm"));
      expect(swarmPost?.body).toEqual({ goal: "refactor everything" });
      expect(daemon.sessions.get([...daemon.sessions.keys()][0])?.swarm?.status).toBe("done");
    });
  });

  test("reuses sessions with --session, --continue and --new", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const env = envFor(daemon);
      const first = await runCli(["run", "--cwd", workdir, "first task"], { env, cwd: workdir });
      expect(first.code).toBe(0);
      const second = await runCli(["run", "--cwd", workdir, "second task"], { env, cwd: workdir });
      expect(second.code).toBe(0);
      expect(daemon.sessions.size).toBe(2);

      const continued = await runCli(["run", "--continue", "--cwd", workdir, "third task"], { env, cwd: workdir });
      expect(continued.code).toBe(0);
      expect(daemon.sessions.size).toBe(2);
      const ids = [...daemon.sessions.keys()];
      const newest = daemon.sessions.get(ids[1])!;
      expect(newest.messages.filter((message) => message.role === "user").map((message) => message.content)).toEqual(["second task", "third task"]);
      expect(newest.title).toBe("second task");

      const explicit = await runCli(["run", "--session", ids[0], "--cwd", workdir, "fourth task"], { env, cwd: workdir });
      expect(explicit.code).toBe(0);
      expect(daemon.sessions.get(ids[0])!.messages.filter((message) => message.role === "user").map((message) => message.content)).toEqual(["first task", "fourth task"]);

      const forcedNew = await runCli(["run", "--new", "--session", ids[0], "--provider", "demo", "--model", "demo-large", "--cwd", workdir, "fresh task"], { env, cwd: workdir });
      expect(forcedNew.code).toBe(0);
      expect(daemon.sessions.size).toBe(3);
      const fresh = [...daemon.sessions.values()].find((session) => session.messages.some((message) => message.content === "fresh task"));
      expect(fresh?.modelId).toBe("demo-large");
      expect(fresh?.mode).toBe("build");
      expect(fresh?.title).toBe("fresh task");

      const otherDir = makeTempDir();
      const freshContinue = await runCli(["run", "--continue", "--cwd", otherDir, "somewhere new"], { env, cwd: otherDir });
      expect(freshContinue.code).toBe(0);
      expect(freshContinue.stdout).toBe("Hello from uncensoredcode!\n");
      expect(freshContinue.stderr).toContain("no session to continue in this workspace");
      expect(daemon.sessions.size).toBe(4);
      const created = [...daemon.sessions.values()].find((session) => session.messages.some((message) => message.content === "somewhere new"));
      expect(created?.workspace).toBe(otherDir);
    });
  }, 30000);

  test("reports run errors, bad options and token mismatches with exit code 1", async () => {
    const failing: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        await ctx.deltas("msg-fail", ["partial output"]);
        ctx.finish("error", "model exploded");
      },
    };
    await withDaemon(failing, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["run", "--cwd", workdir, "boom"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("run failed: model exploded");

      const missingPrompt = await runCli(["run"], { env: envFor(daemon), cwd: workdir });
      expect(missingPrompt.code).toBe(1);
      expect(missingPrompt.stderr).toContain("missing prompt");

      const unknownOption = await runCli(["run", "--nope", "hi"], { env: envFor(daemon), cwd: workdir });
      expect(unknownOption.code).toBe(1);
      expect(unknownOption.stderr).toContain("unknown option --nope");

      const badTimeout = await runCli(["run", "--timeout", "zero", "hi"], { env: envFor(daemon), cwd: workdir });
      expect(badTimeout.code).toBe(1);
      expect(badTimeout.stderr).toContain("--timeout must be a positive number");

      const conflict = await runCli(["run", "--plan", "--swarm", "hi"], { env: envFor(daemon), cwd: workdir });
      expect(conflict.code).toBe(1);
      expect(conflict.stderr).toContain("cannot be combined");

      const badToken = await runCli(["run", "--cwd", workdir, "hi"], { env: envFor(daemon, { UNCENSOREDCODE_TOKEN: "wrong-token" }), cwd: workdir });
      expect(badToken.code).toBe(1);
      expect(badToken.stderr).toContain("rejected the UncensoredCode token");
    });
  }, 30000);

  test("--timeout cancels long runs and exits with code 1", async () => {
    const slow: FakeDaemonHandlers = {
      onMessage: async (ctx) => {
        ctx.emit({ type: "message.started", messageId: "msg-slow", role: "assistant" });
        ctx.emit({ type: "message.delta", messageId: "msg-slow", delta: "working…" });
        await ctx.sleep(900);
        ctx.emit({ type: "message.delta", messageId: "msg-slow", delta: " done" });
      },
    };
    await withDaemon(slow, async (daemon) => {
      const workdir = makeTempDir();
      const started = Date.now();
      const result = await runCli(["run", "--timeout", "0.25", "--cwd", workdir, "take your time"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("timed out after 0.25s");
      expect(Date.now() - started).toBeLessThan(5000);
      expect(daemon.requests.some((request) => request.path.endsWith("/cancel") && request.method === "POST")).toBe(true);
      expect(result.stdout.startsWith("working…")).toBe(true);
    });
  });
});

describe("uncensoredcode utility commands", () => {
  test("sessions, providers, models, doctor", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const env = envFor(daemon);
      const run = await runCli(["run", "--cwd", workdir, "explain this repo"], { env, cwd: workdir });
      expect(run.code).toBe(0);

      const sessions = await runCli(["sessions"], { env, cwd: workdir });
      expect(sessions.code).toBe(0);
      expect(sessions.stdout).toContain("ID");
      expect(sessions.stdout).toContain("TITLE");
      expect(sessions.stdout).toContain("explain this repo");
      expect(sessions.stdout).toContain("BUILD");
      expect(sessions.stdout).toContain("1 session");

      const sessionsJson = await runCli(["sessions", "--json"], { env, cwd: workdir });
      expect(sessionsJson.code).toBe(0);
      const parsedSessions = JSON.parse(sessionsJson.stdout);
      expect(parsedSessions.sessions).toHaveLength(1);
      expect(parsedSessions.sessions[0].title).toBe("explain this repo");

      const providers = await runCli(["providers"], { env, cwd: workdir });
      expect(providers.code).toBe(0);
      expect(providers.stdout).toContain("UncensoredCode Demo");
      expect(providers.stdout).toContain("mock");
      expect(providers.stdout).toContain("(default)");

      const models = await runCli(["models", "--provider", "demo"], { env, cwd: workdir });
      expect(models.code).toBe(0);
      expect(models.stdout).toContain("demo-small");
      expect(models.stdout).toContain("demo-large");
      expect(models.stdout).toContain("32.8k");
      expect(models.stdout).toContain("128k");
      expect(models.stdout).toContain("tools");
      expect(models.stdout).toContain("reasoning");
      expect(models.stdout).toContain("$0.1/$0.2");

      const allModels = await runCli(["models", "--json"], { env, cwd: workdir });
      expect(allModels.code).toBe(0);
      const parsedModels = JSON.parse(allModels.stdout);
      expect(parsedModels.providers).toHaveLength(1);
      expect(parsedModels.providers[0].providerId).toBe("demo");
      expect(parsedModels.providers[0].models).toHaveLength(2);

      const doctor = await runCli(["doctor"], { env, cwd: workdir });
      expect(doctor.code).toBe(0);
      expect(doctor.stdout).toContain("UncensoredCode doctor");
      expect(doctor.stdout).toContain("daemon");
      expect(doctor.stdout).toContain("0.1.0-fake");
      expect(doctor.stdout).toContain("C:\\fake-home\\.uncensoredcode");
      expect(doctor.stdout).toContain("1 configured: demo [mock]");
      expect(doctor.stdout).toContain("1 total");

      const doctorJson = await runCli(["doctor", "--json"], { env, cwd: workdir });
      expect(doctorJson.code).toBe(0);
      const report = JSON.parse(doctorJson.stdout);
      expect(report.ok).toBe(true);
      expect(report.providers).toHaveLength(1);
      expect(report.sessions).toHaveLength(1);
    });
  }, 40000);

  test("compact, undo and redo operate on the latest workspace session", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const env = envFor(daemon);
      const run = await runCli(["run", "--cwd", workdir, "do some work"], { env, cwd: workdir });
      expect(run.code).toBe(0);

      const compact = await runCli(["compact"], { env, cwd: workdir });
      expect(compact.code).toBe(0);
      expect(compact.stdout).toContain("Compacted session");
      expect(compact.stdout).toContain("4200 → 640 tokens");
      expect(compact.stdout).toContain("Goal");
      expect(compact.stdout).toContain("Summarize the work");
      expect(compact.stdout).toContain("src/index.ts");

      const compactJson = await runCli(["compact", "--instructions", "focus on tests", "--json"], { env, cwd: workdir });
      expect(compactJson.code).toBe(0);
      expect(JSON.parse(compactJson.stdout).compaction.beforeTokens).toBe(4200);
      const compactBody = daemon.requests.filter((request) => request.path.endsWith("/compact")).at(-1)?.body;
      expect(compactBody).toEqual({ instructions: "focus on tests" });

      const undo = await runCli(["undo"], { env, cwd: workdir });
      expect(undo.code).toBe(0);
      expect(undo.stdout).toContain("Undid the last change");
      expect(undo.stdout).toContain("baseline");

      const undoAgain = await runCli(["undo"], { env, cwd: workdir });
      expect(undoAgain.code).toBe(0);
      expect(undoAgain.stdout).toContain("Nothing to undo");

      const redo = await runCli(["redo"], { env, cwd: workdir });
      expect(redo.code).toBe(0);
      expect(redo.stdout).toContain("Re-applied the last undone change");

      const redoAgain = await runCli(["redo"], { env, cwd: workdir });
      expect(redoAgain.code).toBe(0);
      expect(redoAgain.stdout).toContain("Nothing to redo");

      const missing = await runCli(["undo", "--session", "does-not-exist"], { env, cwd: workdir });
      expect(missing.code).toBe(1);
      expect(missing.stderr).toContain("Session not found");

      const otherDir = makeTempDir();
      const wrongWorkspace = await runCli(["compact"], { env, cwd: otherDir });
      expect(wrongWorkspace.code).toBe(1);
      expect(wrongWorkspace.stderr).toContain("No session found for");
      expect(wrongWorkspace.stderr).toContain("--session <id>");
    });
  }, 40000);

  test("compact --json and missing-session errors are reported cleanly", async () => {
    await withDaemon({}, async (daemon) => {
      const workdir = makeTempDir();
      const result = await runCli(["compact"], { env: envFor(daemon), cwd: workdir });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("No sessions found");
    });
  });

  test("serve prints help and reports a helpful error when the daemon entry is missing", async () => {
    const help = await runCli(["serve", "--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("uncensoredcode serve");
    expect(help.stdout).toContain("--daemon");

    const badOption = await runCli(["serve", "--bogus"]);
    expect(badOption.code).toBe(1);
    expect(badOption.stderr).toContain("unknown option --bogus");

    const daemonExists = await Bun.file(path.resolve(import.meta.dir, "..", "..", "daemon", "src", "index.ts")).exists();
    if (!daemonExists) {
      const missing = await runCli(["serve"], { env: { UNCENSOREDCODE_DAEMON_ENTRY: path.join(makeTempDir(), "missing-entry.ts") } });
      expect(missing.code).toBe(1);
      expect(missing.stderr).toContain("daemon entry was not found");
    }
  });

  test("uncensoredcode tui refuses to start without a TTY", async () => {
    await withDaemon({}, async (daemon) => {
      const result = await runCli(["tui"], { env: envFor(daemon) });
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("uncensoredcode tui needs an interactive terminal");
    });
  });
});
