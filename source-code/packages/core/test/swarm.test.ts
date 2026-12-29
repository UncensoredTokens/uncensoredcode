import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { UncensoredCodeEngine } from "../src";
import { buildSwarmSummary, normalizeSwarmTasks, parseSwarmPlan, topologicalOrder } from "../src/swarm";
import type { ChatRequest } from "@uncensoredcode/providers";
import { eventsOfType, gitSync, setupEngine, setupFakeEngine, waitFor, type FakeStep } from "./helpers";

const CONFLICT_PLAN = {
  tasks: [
    { id: "t1", title: "Write A", description: "Write file A", role: "implementer", files: ["shared.txt"], acceptance: ["shared.txt contains A"], dependsOn: [] },
    { id: "t2", title: "Write B", description: "Write file B", role: "implementer", files: ["shared.txt"], acceptance: ["shared.txt contains B"], dependsOn: [] },
  ],
};

function worktreesOf(workspace: string): string[] {
  const result = gitSync(["worktree", "list", "--porcelain"], workspace);
  return result.stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith("worktree "))
    .map((line) => path.resolve(line.slice("worktree ".length).trim()));
}

function swarmBranches(workspace: string): string[] {
  const result = gitSync(["branch", "--list", "uncensoredcode/swarm-*"], workspace);
  return result.stdout.split(/\r?\n/).map((line) => line.replace(/^\*?\s*/, "").trim()).filter(Boolean);
}

describe("swarm helpers", () => {
  test("parseSwarmPlan and normalizeSwarmTasks handle fences, duplicate ids, invalid deps, and cycles", () => {
    const fenced = parseSwarmPlan("```json\n{\"tasks\":[{\"id\":\"a\",\"title\":\"A\"}]}\n```");
    expect(fenced.length).toBe(1);
    expect(parseSwarmPlan("not json")).toEqual([]);
    expect(parseSwarmPlan("[{\"title\":\"Bare array\"}]").length).toBe(1);
    const tasks = normalizeSwarmTasks(
      [
        { id: "a", title: "A", description: "first", files: ["a.ts"], acceptance: "works", dependsOn: ["b", "a", "ghost"] },
        { id: "a", title: "Duplicate", description: "dup" },
        { title: "No id", description: "generated id", dependsOn: ["b"] },
        { id: "b", title: "B", description: "second" },
      ],
      "goal",
    );
    expect(tasks.map((t) => t.id)).toEqual(["a", "t1", "t2", "b"]);
    expect(tasks[0].dependsOn).toEqual(["b"]);
    expect(tasks[0].acceptance).toEqual(["works"]);
    expect(tasks[0].role).toBe("implementer");
    expect(tasks[3].dependsOn).toEqual([]);
    const cyclic = normalizeSwarmTasks(
      [
        { id: "a", title: "A", description: "a", dependsOn: ["b"] },
        { id: "b", title: "B", description: "b", dependsOn: ["a"] },
      ],
      "goal",
    );
    expect(cyclic.every((t) => t.dependsOn.length === 0)).toBe(true);
    const fallback = normalizeSwarmTasks([], "Do the goal");
    expect(fallback.length).toBe(1);
    expect(fallback[0].id).toBe("t1");
    expect(fallback[0].title).toBe("Do the goal");
  });

  test("topologicalOrder respects dependencies and buildSwarmSummary describes outcomes", () => {
    const workers = [
      { taskId: "t3", dependsOn: ["t1"] },
      { taskId: "t1", dependsOn: [] },
      { taskId: "t2", dependsOn: ["t1", "t3"] },
    ];
    expect(topologicalOrder(workers).map((w) => w.taskId)).toEqual(["t1", "t3", "t2"]);
    const summary = buildSwarmSummary(
      {
        id: "sw_1",
        goal: "Goal",
        status: "partial",
        concurrency: 2,
        startedAt: "2026-01-01T00:00:00.000Z",
        workers: [
          {
            id: "w1",
            taskId: "t1",
            title: "First",
            role: "implementer",
            description: "d",
            status: "done",
            files: ["a.ts"],
            dependsOn: [],
            acceptance: [],
            summary: "Wrote a.ts",
          },
          {
            id: "w2",
            taskId: "t2",
            title: "Second",
            role: "implementer",
            description: "d",
            status: "conflict",
            files: ["a.ts"],
            dependsOn: [],
            acceptance: [],
            error: "Merge conflict on a.ts",
          },
        ],
      },
      [
        {
          id: "w1",
          taskId: "t1",
          title: "First",
          role: "implementer",
          description: "d",
          status: "done",
          files: ["a.ts"],
          dependsOn: [],
          acceptance: [],
        },
      ],
    );
    expect(summary).toContain("partially");
    expect(summary).toContain("1 of 2");
    expect(summary).toContain("[done] t1 First");
    expect(summary).toContain("Wrote a.ts");
    expect(summary).toContain("[conflict] t2 Second");
    expect(summary).toContain("Merge conflict on a.ts");
  });
});

describe("swarm with the mock provider", () => {
  test("plans, runs workers in isolated worktrees, merges both branches, and summarizes", async () => {
    const ctx = await setupEngine({ git: true, files: { "README.md": "# Repo\n" } });
    const home = ctx.home;
    const secrets = ctx.secrets;
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      const response = await ctx.engine.runSwarm(session.id, { goal: "Build a hello module with tests", concurrency: 2 });
      expect(response.sessionId).toBe(session.id);
      expect(response.runId).toMatch(/^run_/);
      await ctx.engine.waitForIdle(session.id, 20000);
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(final.mode).toBe("swarm");
      expect(final.swarm).toBeDefined();
      const swarm = final.swarm!;
      expect(swarm.status).toBe("done");
      expect(swarm.concurrency).toBe(2);
      expect(swarm.goal).toBe("Build a hello module with tests");
      expect(swarm.workers.length).toBe(2);
      expect(swarm.workers.map((w) => w.taskId)).toEqual(["t1", "t2"]);
      expect(swarm.workers.every((w) => w.status === "done")).toBe(true);
      expect(swarm.workers[0].branch).toBe(`uncensoredcode/swarm-${swarm.id}-t1`);
      expect(swarm.workers[1].branch).toBe(`uncensoredcode/swarm-${swarm.id}-t2`);
      expect(swarm.workers[0].summary).toContain("hello.ts");
      expect(swarm.workers[1].summary).toContain("hello.test.ts");
      expect(swarm.workers.every((w) => (w.usage?.totalTokens ?? 0) > 0)).toBe(true);
      expect(swarm.workers.every((w) => Boolean(w.startedAt) && Boolean(w.finishedAt))).toBe(true);
      expect(swarm.finishedAt).toBeTruthy();
      expect(swarm.summary).toContain("Swarm complete");
      expect(swarm.summary).toContain("hello.ts");
      expect(swarm.summary).toContain("hello.test.ts");

      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.test.ts"))).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toContain("export function greet");
      expect(readFileSync(path.join(ctx.workspace, "hello.test.ts"), "utf8")).toContain("greet");
      const status = gitSync(["status", "--porcelain"], ctx.workspace);
      expect(status.stdout.trim()).toBe("");
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
      expect(existsSync(path.join(home, "worktrees", swarm.id))).toBe(false);
      const log = gitSync(["log", "--oneline"], ctx.workspace);
      expect(log.stdout).toContain("uncensoredcode swarm");

      expect(final.messages.length).toBe(2);
      expect(final.messages[0].role).toBe("user");
      expect(final.messages[0].content).toBe("Build a hello module with tests");
      expect(final.messages[1].role).toBe("assistant");
      expect(final.messages[1].content).toContain("Swarm complete");
      expect(final.title).toBe("Swarm: Build a hello module with tests");
      expect(final.usage.totalTokens).toBeGreaterThan(0);

      const swarmEvents = eventsOfType(ctx.events, "swarm.updated");
      expect(swarmEvents.length).toBeGreaterThan(5);
      const statuses = swarmEvents.map((e) => e.swarm.status);
      expect(statuses).toContain("planning");
      expect(statuses).toContain("running");
      expect(statuses).toContain("integrating");
      expect(statuses[statuses.length - 1]).toBe("done");
      expect(swarmEvents.some((e) => e.swarm.workers.some((w) => w.status === "running"))).toBe(true);
      expect(swarmEvents.some((e) => e.swarm.workers.some((w) => w.status === "queued"))).toBe(true);
      expect(eventsOfType(ctx.events, "run.started").map((e) => e.mode)).toEqual(["swarm"]);
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed.length).toBe(1);
      expect(completed[0].status).toBe("completed");
      expect(completed[0].runId).toBe(response.runId);
      const messageCompleted = eventsOfType(ctx.events, "message.completed");
      expect(messageCompleted.length).toBe(1);
      expect(messageCompleted[0].message.content).toContain("Swarm complete");
      expect(eventsOfType(ctx.events, "usage.updated").length).toBeGreaterThan(2);
      expect(eventsOfType(ctx.events, "message.started").length).toBe(0);
      expect(eventsOfType(ctx.events, "message.delta").length).toBe(0);
      expect(eventsOfType(ctx.events, "tool.started").length).toBe(0);
      expect(eventsOfType(ctx.events, "tool.completed").length).toBe(0);
      const waitingOrRunning = eventsOfType(ctx.events, "session.updated");
      expect(waitingOrRunning.some((e) => e.session.status === "running" && e.session.mode === "swarm")).toBe(true);
      expect(waitingOrRunning.some((e) => e.session.status === "idle" && e.session.swarm?.status === "done")).toBe(true);

      await ctx.engine.close();
      const reopened = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      await reopened.init();
      const loaded = reopened.getSession(session.id);
      expect(loaded.swarm?.status).toBe("done");
      expect(loaded.swarm?.workers.length).toBe(2);
      expect(loaded.messages.length).toBe(2);
      expect(loaded.mode).toBe("swarm");
      await reopened.close();
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("a second swarm can run in the same repository after the first one merged", async () => {
    const ctx = await setupEngine({ git: true, files: { "README.md": "# Repo\n" } });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.runSwarm(session.id, { goal: "First swarm goal" });
      await ctx.engine.waitForIdle(session.id, 20000);
      expect(ctx.engine.getSession(session.id).swarm?.status).toBe("done");
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      await ctx.engine.runSwarm(session.id, { goal: "Second swarm goal", concurrency: 1 });
      await ctx.engine.waitForIdle(session.id, 20000);
      const final = ctx.engine.getSession(session.id);
      expect(final.swarm?.status).toBe("done");
      expect(final.swarm?.goal).toBe("Second swarm goal");
      expect(final.swarm?.workers.every((w) => w.status === "done")).toBe(true);
      expect(final.messages.length).toBe(4);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);
});

describe("swarm validation and failures", () => {
  test("runs in a non-git workspace via an isolated shadow repo and applies merged changes", async () => {
    const ctx = await setupEngine({ git: false, files: { "README.md": "# Not a repo\n" } });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.runSwarm(session.id, { goal: "Build a hello module with tests", concurrency: 2 });
      await ctx.engine.waitForIdle(session.id, 20000);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(final.status).toBe("idle");
      expect(final.mode).toBe("swarm");
      expect(final.lastError).toBeUndefined();
      expect(swarm.status).toBe("done");
      expect(swarm.error).toBeUndefined();
      expect(swarm.workers.length).toBe(2);
      expect(swarm.workers.every((worker) => worker.status === "done")).toBe(true);
      expect(swarm.summary).toContain("Swarm complete");
      expect(swarm.summary).toContain("hello.ts");
      expect(swarm.summary).toContain("hello.test.ts");
      expect(readFileSync(path.join(ctx.workspace, "README.md"), "utf8")).toBe("# Not a repo\n");
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toContain("export function greet");
      expect(readFileSync(path.join(ctx.workspace, "hello.test.ts"), "utf8")).toContain("greet");
      expect(existsSync(path.join(ctx.workspace, ".git"))).toBe(false);
      expect(existsSync(path.join(ctx.home, "worktrees", swarm.id))).toBe(false);
      expect(existsSync(path.join(ctx.home, "swarm-repos", swarm.id))).toBe(false);
      expect(final.messages.length).toBe(2);
      expect(final.messages[1].content).toContain("Swarm complete");
      expect(eventsOfType(ctx.events, "error")).toEqual([]);
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed.length).toBe(1);
      expect(completed[0].status).toBe("completed");
      const swarmEvents = eventsOfType(ctx.events, "swarm.updated");
      expect(swarmEvents[swarmEvents.length - 1].swarm.status).toBe("done");
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("runs in a dirty git workspace through the shadow repo and preserves local changes", async () => {
    const ctx = await setupEngine({ git: true, files: { "README.md": "# Repo\n" } });
    try {
      writeFileSync(path.join(ctx.workspace, "README.md"), "# Dirty\n", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.runSwarm(session.id, { goal: "Build a hello module with tests", concurrency: 2 });
      await ctx.engine.waitForIdle(session.id, 20000);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(final.status).toBe("idle");
      expect(swarm.status).toBe("done");
      expect(swarm.workers.every((worker) => worker.status === "done")).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "README.md"), "utf8")).toBe("# Dirty\n");
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.test.ts"))).toBe(true);
      const status = gitSync(["status", "--porcelain"], ctx.workspace);
      expect(status.stdout).toContain("README.md");
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
      expect(existsSync(path.join(ctx.home, "swarm-repos", swarm.id))).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("runs in an initialized git repository with no commits", async () => {
    const ctx = await setupEngine({ git: false, files: { "README.md": "# Empty repo\n" } });
    try {
      const init = gitSync(["init"], ctx.workspace);
      expect(init.exitCode).toBe(0);
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.runSwarm(session.id, { goal: "Build a hello module with tests", concurrency: 2 });
      await ctx.engine.waitForIdle(session.id, 20000);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(final.status).toBe("idle");
      expect(swarm.status).toBe("done");
      expect(swarm.workers.every((worker) => worker.status === "done")).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.test.ts"))).toBe(true);
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
      expect(existsSync(path.join(ctx.home, "swarm-repos", swarm.id))).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("retrying a failed swarm clears the old failure and recovers", async () => {
    let workerAttempt = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request: ChatRequest): FakeStep => {
          if (request.tools.length === 0) {
            return { text: JSON.stringify({ tasks: [{ id: "t1", title: "Write recover.txt", description: "Write a file", files: ["recover.txt"] }] }) };
          }
          const system = request.messages[0].content;
          const last = request.messages[request.messages.length - 1];
          if (!system.includes("UncensoredCode swarm worker")) return { text: "unexpected" };
          workerAttempt += 1;
          if (workerAttempt === 1) return { error: { message: "first swarm exploded", code: "worker_boom" } };
          if (last.role === "user") {
            return { toolCalls: [{ id: "w1", name: "write", arguments: JSON.stringify({ path: "recover.txt", content: "recovered" }) }] };
          }
          return { text: "Recovered and wrote recover.txt." };
        },
      },
      "swarmfake",
      { git: false, files: { "README.md": "# Scratch\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "swarmfake" });
      await ctx.engine.runSwarm(session.id, { goal: "First attempt" });
      await ctx.engine.waitForIdle(session.id, 15000);
      const failed = ctx.engine.getSession(session.id);
      expect(failed.status).toBe("error");
      expect(failed.lastError).toContain("first swarm exploded");
      expect(failed.swarm?.status).toBe("failed");
      expect(failed.swarm?.error).toContain("did not finish successfully");
      expect(failed.swarm?.workers[0].error).toContain("first swarm exploded");
      expect(failed.messages.length).toBe(2);

      await ctx.engine.runSwarm(session.id, { goal: "Second attempt" });
      const retrying = ctx.engine.getSession(session.id);
      expect(retrying.status).toBe("running");
      expect(retrying.lastError).toBeUndefined();
      expect(retrying.swarm?.status).not.toBe("failed");
      expect(retrying.swarm?.error).toBeUndefined();
      await ctx.engine.waitForIdle(session.id, 15000);
      const recovered = ctx.engine.getSession(session.id);
      expect(recovered.status).toBe("idle");
      expect(recovered.lastError).toBeUndefined();
      expect(recovered.swarm?.status).toBe("done");
      expect(recovered.swarm?.error).toBeUndefined();
      expect(recovered.swarm?.workers[0].status).toBe("done");
      expect(readFileSync(path.join(ctx.workspace, "recover.txt"), "utf8")).toBe("recovered");
      expect(eventsOfType(ctx.events, "run.completed").map((event) => event.status)).toEqual(["error", "completed"]);
    } finally {
      await ctx.cleanup();
    }
  }, 20000);

  test("rejects invalid goals, unknown sessions, and concurrent runs", async () => {
    const ctx = await setupFakeEngine(
      {
        steps: (request: ChatRequest): FakeStep => {
          if (request.tools.length === 0) {
            return { text: JSON.stringify({ tasks: [{ id: "t1", title: "Hanging task", description: "hangs", files: ["slow.txt"] }] }) };
          }
          return { hang: true };
        },
      },
      "swarmfake",
      { git: true, files: { "README.md": "# Repo\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "swarmfake" });
      await expect(ctx.engine.runSwarm("missing", { goal: "x" })).rejects.toMatchObject({ code: "session_not_found", status: 404 });
      await expect(ctx.engine.runSwarm(session.id, { goal: "" })).rejects.toMatchObject({ code: "validation_error", status: 400 });
      await expect(ctx.engine.runSwarm(session.id, { goal: "   " })).rejects.toMatchObject({ code: "invalid_input", status: 400 });
      await expect(ctx.engine.runSwarm(session.id, { goal: "x", concurrency: 99 })).rejects.toMatchObject({ code: "validation_error" });
      const running = await ctx.engine.runSwarm(session.id, { goal: "Hang around" });
      expect(running.runId).toMatch(/^run_/);
      await waitFor(() => eventsOfType(ctx.events, "swarm.updated").some((e) => e.swarm.workers.some((w) => w.status === "running")), 8000, "running worker");
      await expect(ctx.engine.runSwarm(session.id, { goal: "Second swarm" })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await expect(ctx.engine.sendMessage(session.id, { text: "hello" })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await expect(ctx.engine.updateSession(session.id, { title: "Nope" })).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await expect(ctx.engine.undo(session.id)).rejects.toMatchObject({ code: "session_busy", status: 409 });
      await ctx.engine.cancel(session.id);
      const final = ctx.engine.getSession(session.id);
      expect(final.swarm?.status).toBe("cancelled");
      expect(final.status).toBe("idle");
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("swarm with scripted providers", () => {
  test("merge conflicts produce a partial swarm without corrupting the workspace", async () => {
    let plannerPromptOk = false;
    let workerPromptsOk = true;
    const ctx = await setupFakeEngine(
      {
        steps: (request: ChatRequest): FakeStep => {
          if (request.tools.length === 0) {
            plannerPromptOk = request.messages[0].content.includes("UncensoredCode swarm planner") && request.messages[1].content.includes("[SWARM_PLAN]") && request.messages[1].content.includes("Ship shared.txt");
            return { text: JSON.stringify(CONFLICT_PLAN) };
          }
          const system = request.messages[0].content;
          const last = request.messages[request.messages.length - 1];
          const isWorker = system.includes("UncensoredCode swarm worker");
          if (!isWorker) return { text: "not a worker" };
          const label = system.includes("Your task: Write A") ? "A" : system.includes("Your task: Write B") ? "B" : "?";
          if (!system.includes("Worktree (your workspace root):") || !system.includes("shared.txt") || !system.includes("Acceptance criteria:")) workerPromptsOk = false;
          if (last.role === "user") {
            return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "shared.txt", content: `content from ${label}` }) }] };
          }
          return { text: `Done task ${label}: wrote shared.txt.` };
        },
      },
      "swarmfake",
      { git: true, files: { "README.md": "# Repo\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "swarmfake" });
      await ctx.engine.runSwarm(session.id, { goal: "Ship shared.txt with both workers", concurrency: 2 });
      await ctx.engine.waitForIdle(session.id, 15000);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(plannerPromptOk).toBe(true);
      expect(workerPromptsOk).toBe(true);
      expect(swarm.status).toBe("partial");
      expect(final.status).toBe("idle");
      expect(swarm.workers.length).toBe(2);
      const statuses = swarm.workers.map((w) => w.status);
      expect(statuses).toEqual(["done", "conflict"]);
      expect(swarm.workers[1].error).toContain("Merge conflict");
      expect(swarm.workers[1].error).toContain("shared.txt");
      const shared = readFileSync(path.join(ctx.workspace, "shared.txt"), "utf8");
      expect(shared).toBe("content from A");
      expect(shared).not.toContain("<<<<<<<");
      expect(existsSync(path.join(ctx.workspace, "shared.txt"))).toBe(true);
      const status = gitSync(["status", "--porcelain"], ctx.workspace);
      expect(status.stdout.trim()).toBe("");
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
      expect(swarm.summary).toContain("partially");
      expect(swarm.summary).toContain("[conflict] t2 Write B");
      expect(swarm.summary).toContain("merge conflict");
      expect(final.messages.length).toBe(2);
      expect(final.messages[1].content).toContain("partially");
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed.length).toBe(1);
      expect(completed[0].status).toBe("completed");
      const swarmEvents = eventsOfType(ctx.events, "swarm.updated");
      expect(swarmEvents.map((e) => e.swarm.status)).toContain("integrating");
      expect(swarmEvents[swarmEvents.length - 1].swarm.status).toBe("partial");
      expect(eventsOfType(ctx.events, "error").length).toBe(0);
      expect(eventsOfType(ctx.events, "message.delta").length).toBe(0);
      expect(eventsOfType(ctx.events, "tool.completed").length).toBe(0);
      expect(final.usage.inputTokens).toBeGreaterThan(0);
      expect(swarm.workers[0].summary).toContain("Done task A");
      expect(swarm.workers[1].summary).toContain("Done task B");
    } finally {
      await ctx.cleanup();
    }
  });

  test("failed workers block dependents while independent workers still merge", async () => {
    let dependentCalls = 0;
    let plannerSeen = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request: ChatRequest): FakeStep => {
          if (request.tools.length === 0) {
            plannerSeen += 1;
            return {
              text: JSON.stringify({
                tasks: [
                  { id: "t1", title: "Fail task", description: "Will fail", role: "implementer", files: ["x.txt"] },
                  { id: "t2", title: "Dependent task", description: "Needs t1", role: "implementer", files: ["y.txt"], dependsOn: ["t1"] },
                  { id: "t3", title: "Good task", description: "Will succeed", role: "implementer", files: ["z.txt"] },
                ],
              }),
            };
          }
          const system = request.messages[0].content;
          const last = request.messages[request.messages.length - 1];
          if (!system.includes("UncensoredCode swarm worker")) return { text: "unexpected" };
          if (system.includes("Your task: Fail task")) return { error: { message: "worker exploded", code: "worker_boom" } };
          if (system.includes("Your task: Dependent task")) {
            dependentCalls += 1;
            return { text: "should never execute" };
          }
          if (last.role === "user") {
            return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "z.txt", content: "from good worker" }) }] };
          }
          return { text: "Good task done: wrote z.txt." };
        },
      },
      "swarmfake",
      { git: true, files: { "README.md": "# Repo\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "swarmfake" });
      await ctx.engine.runSwarm(session.id, { goal: "Mixed results", concurrency: 2 });
      await ctx.engine.waitForIdle(session.id, 15000);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(plannerSeen).toBe(1);
      expect(dependentCalls).toBe(0);
      expect(swarm.status).toBe("partial");
      expect(final.status).toBe("idle");
      const byId = new Map(swarm.workers.map((w) => [w.taskId, w]));
      expect(byId.get("t1")?.status).toBe("failed");
      expect(byId.get("t1")?.error).toContain("worker exploded");
      expect(byId.get("t2")?.status).toBe("blocked");
      expect(byId.get("t2")?.error).toContain("t1");
      expect(byId.get("t2")?.startedAt).toBeUndefined();
      expect(byId.get("t3")?.status).toBe("done");
      expect(readFileSync(path.join(ctx.workspace, "z.txt"), "utf8")).toBe("from good worker");
      expect(existsSync(path.join(ctx.workspace, "x.txt"))).toBe(false);
      expect(existsSync(path.join(ctx.workspace, "y.txt"))).toBe(false);
      expect(gitSync(["status", "--porcelain"], ctx.workspace).stdout.trim()).toBe("");
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
      expect(swarm.summary).toContain("[failed] t1 Fail task");
      expect(swarm.summary).toContain("[blocked] t2 Dependent task");
      expect(swarm.summary).toContain("[done] t3 Good task");
      expect(final.messages.length).toBe(2);
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      expect(eventsOfType(ctx.events, "error").length).toBe(0);
    } finally {
      await ctx.cleanup();
    }
  });

  test("falls back to a single task when the planner output is unusable", async () => {
    const ctx = await setupFakeEngine(
      {
        steps: (request: ChatRequest): FakeStep => {
          if (request.tools.length === 0) return { text: "Sorry, I cannot produce a JSON plan today." };
          const system = request.messages[0].content;
          const last = request.messages[request.messages.length - 1];
          if (!system.includes("UncensoredCode swarm worker")) return { text: "unexpected" };
          if (last.role === "user") {
            return { toolCalls: [{ id: "w1", name: "write", arguments: JSON.stringify({ path: "fallback.txt", content: "created by fallback worker" }) }] };
          }
          return { text: "Fallback task complete: wrote fallback.txt." };
        },
      },
      "swarmfake",
      { git: true, files: { "README.md": "# Repo\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "swarmfake" });
      await ctx.engine.runSwarm(session.id, { goal: "Build the fallback thing" });
      await ctx.engine.waitForIdle(session.id, 15000);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(swarm.status).toBe("done");
      expect(swarm.workers.length).toBe(1);
      expect(swarm.workers[0].taskId).toBe("t1");
      expect(swarm.workers[0].title).toBe("Build the fallback thing");
      expect(swarm.workers[0].status).toBe("done");
      expect(readFileSync(path.join(ctx.workspace, "fallback.txt"), "utf8")).toBe("created by fallback worker");
      expect(swarm.summary).toContain("Swarm complete");
      expect(eventsOfType(ctx.events, "notice").some((n) => n.level === "warning" && n.message.includes("falling back to a single task"))).toBe(true);
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
    } finally {
      await ctx.cleanup();
    }
  });

  test("cancelling a swarm aborts workers, cleans worktrees and branches, and never merges", async () => {
    let workerCalls = 0;
    const ctx = await setupFakeEngine(
      {
        steps: (request: ChatRequest): FakeStep => {
          if (request.tools.length === 0) {
            return {
              text: JSON.stringify({
                tasks: [
                  { id: "t1", title: "Slow task one", description: "takes forever", files: ["slow-1.txt"] },
                  { id: "t2", title: "Slow task two", description: "queued behind", files: ["slow-2.txt"], dependsOn: ["t1"] },
                ],
              }),
            };
          }
          const system = request.messages[0].content;
          if (system.includes("UncensoredCode swarm worker")) {
            workerCalls += 1;
            return { hang: true };
          }
          return { text: "Normal build-mode answer after the swarm." };
        },
      },
      "swarmfake",
      { git: true, files: { "README.md": "# Repo\n" } },
    );
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "swarmfake" });
      await ctx.engine.runSwarm(session.id, { goal: "Cancel me", concurrency: 2 });
      await waitFor(() => workerCalls >= 1, 8000, "worker provider call");
      await ctx.engine.cancel(session.id);
      const final = ctx.engine.getSession(session.id);
      const swarm = final.swarm!;
      expect(swarm.status).toBe("cancelled");
      expect(swarm.error).toContain("cancelled");
      expect(swarm.finishedAt).toBeTruthy();
      expect(workerCalls).toBe(1);
      expect(swarm.workers.every((w) => w.status === "cancelled")).toBe(true);
      expect(final.status).toBe("idle");
      expect(existsSync(path.join(ctx.workspace, "slow-1.txt"))).toBe(false);
      expect(existsSync(path.join(ctx.workspace, "slow-2.txt"))).toBe(false);
      expect(gitSync(["status", "--porcelain"], ctx.workspace).stdout.trim()).toBe("");
      expect(worktreesOf(ctx.workspace).length).toBe(1);
      expect(swarmBranches(ctx.workspace)).toEqual([]);
      expect(existsSync(path.join(ctx.home, "worktrees", swarm.id))).toBe(false);
      const completed = eventsOfType(ctx.events, "run.completed");
      expect(completed.length).toBe(1);
      expect(completed[0].status).toBe("cancelled");
      expect(eventsOfType(ctx.events, "message.completed").length).toBe(0);
      const lastSwarmEvent = eventsOfType(ctx.events, "swarm.updated").pop();
      expect(lastSwarmEvent?.swarm.status).toBe("cancelled");

      await ctx.engine.sendMessage(session.id, { text: "Are we back to normal chat?" });
      await ctx.engine.waitForIdle(session.id);
      const afterChat = ctx.engine.getSession(session.id);
      expect(afterChat.status).toBe("idle");
      expect(afterChat.mode).toBe("build");
      expect(afterChat.messages[afterChat.messages.length - 1].content).toBe("Normal build-mode answer after the swarm.");
    } finally {
      await ctx.cleanup();
    }
  }, 20000);
});
