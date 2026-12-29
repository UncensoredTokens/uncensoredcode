import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { checkpointRepoDir, runGit } from "../src";
import { MemorySecretStore, eventsOfType, setupEngine, setupFakeEngine } from "./helpers";

describe("checkpoints, undo, and redo", () => {
  test("undo and redo restore files and messages in a git workspace, skipping .uncensoredcode and .git", async () => {
    const ctx = await setupEngine({ git: true, files: { "README.md": "# Test Repo\n", "keep.txt": "original\n" } });
    try {
      mkdirSync(path.join(ctx.workspace, ".uncensoredcode"), { recursive: true });
      writeFileSync(path.join(ctx.workspace, ".uncensoredcode", "local.txt"), "keep me", "utf8");
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts with a greeting", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const afterRun = ctx.engine.getSession(session.id);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(afterRun.messages.length).toBe(4);
      expect(afterRun.checkpoints.length).toBe(1);
      const checkpoint = afterRun.checkpoints[0];
      expect(checkpoint.label).toBe("Create hello.ts with a greeting");
      expect(checkpoint.beforeSha).toMatch(/^[0-9a-f]{7,40}$/);
      expect(checkpoint.afterSha).toMatch(/^[0-9a-f]{7,40}$/);
      expect(checkpoint.afterSha).not.toBe(checkpoint.beforeSha);
      expect(checkpoint.messageIndex).toBe(0);
      expect(afterRun.undoneCount).toBe(0);

      const repo = { cwd: ctx.workspace, env: { GIT_DIR: path.join(checkpointRepoDir(ctx.home, session.id), ".git"), GIT_WORK_TREE: ctx.workspace } };
      const tracked = await runGit(["ls-files"], repo);
      expect(tracked.exitCode).toBe(0);
      const trackedFiles = tracked.stdout.split(/\r?\n/).filter(Boolean);
      expect(trackedFiles).toContain("hello.ts");
      expect(trackedFiles).toContain("README.md");
      expect(trackedFiles.some((f) => f.startsWith(".uncensoredcode"))).toBe(false);
      expect(trackedFiles.some((f) => f.startsWith(".git"))).toBe(false);
      const log = await runGit(["log", "-1"], repo);
      expect(log.exitCode).toBe(0);
      expect(log.stdout).toContain("Author: UncensoredCode <uncensoredcode@local>");
      expect(log.stdout).toContain("uncensoredcode checkpoint: Create hello.ts with a greeting");

      const eventsBeforeUndo = ctx.events.length;
      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(false);
      expect(readFileSync(path.join(ctx.workspace, "keep.txt"), "utf8")).toBe("original\n");
      expect(readFileSync(path.join(ctx.workspace, ".uncensoredcode", "local.txt"), "utf8")).toBe("keep me");
      expect(undone.session.messages).toEqual([]);
      expect(undone.session.checkpoints).toEqual([]);
      expect(undone.session.undoneCount).toBe(1);
      expect(undone.session.status).toBe("idle");
      expect(undone.session.messageCount).toBe(0);
      const newEvents = ctx.events.slice(eventsBeforeUndo);
      expect(newEvents.some((e) => e.type === "session.updated" && e.session.messageCount === 0 && e.session.status === "idle")).toBe(true);
      expect(newEvents.some((e) => e.type === "notice" && e.level === "info" && e.message.includes("Undid"))).toBe(true);

      const redone = await ctx.engine.redo(session.id);
      expect(redone.restored).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toContain("export function greet");
      expect(redone.session.messages.length).toBe(4);
      expect(redone.session.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
      expect(redone.session.checkpoints.length).toBe(1);
      expect(redone.session.checkpoints[0].id).toBe(checkpoint.id);
      expect(redone.session.undoneCount).toBe(0);
      expect(ctx.events.some((e) => e.type === "notice" && e.message.includes("Redid"))).toBe(true);

      const again = await ctx.engine.redo(session.id);
      expect(again.restored).toBe(false);
      expect(ctx.events.some((e) => e.type === "notice" && e.level === "warning" && e.message.includes("Nothing to redo"))).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("a second run gets its own checkpoint and undo only reverts the latest run", async () => {
    const ctx = await setupFakeEngine({
      steps: (request) => {
        const last = request.messages[request.messages.length - 1];
        if (last.role !== "user") return { text: "finished" };
        const userTurns = request.messages.filter((m) => m.role === "user").length;
        if (userTurns === 1) return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "hello.ts", content: "export const version = 1;\n" }) }] };
        return { toolCalls: [{ name: "write", arguments: JSON.stringify({ path: "hello.ts", content: "export const version = 2;\n" }) }] };
      },
    });
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace, providerId: "fake" });
      await ctx.engine.sendMessage(session.id, { text: "Write version one", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 1;\n");
      const firstRunMessages = ctx.engine.getSession(session.id).messages.length;
      expect(firstRunMessages).toBe(4);

      await ctx.engine.sendMessage(session.id, { text: "Write version two", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 2;\n");
      const withTwo = ctx.engine.getSession(session.id);
      expect(withTwo.messages.length).toBe(8);
      expect(withTwo.checkpoints.length).toBe(2);
      expect(withTwo.checkpoints[1].messageIndex).toBe(4);

      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 1;\n");
      expect(undone.session.messages.length).toBe(4);
      expect(undone.session.checkpoints.length).toBe(1);
      expect(undone.session.undoneCount).toBe(1);

      const redone = await ctx.engine.redo(session.id);
      expect(redone.restored).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 2;\n");
      expect(redone.session.messages.length).toBe(8);
      expect(redone.session.checkpoints.length).toBe(2);
      expect(redone.session.undoneCount).toBe(0);

      const undoFirst = await ctx.engine.undo(session.id);
      expect(undoFirst.restored).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 1;\n");
      const undoSecond = await ctx.engine.undo(session.id);
      expect(undoSecond.restored).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(false);
      expect(undoSecond.session.messages).toEqual([]);
      expect(undoSecond.session.checkpoints).toEqual([]);
      expect(undoSecond.session.undoneCount).toBe(2);

      const redoOne = await ctx.engine.redo(session.id);
      expect(redoOne.restored).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 1;\n");
      expect(redoOne.session.messages.length).toBe(4);
      const redoTwo = await ctx.engine.redo(session.id);
      expect(redoTwo.restored).toBe(true);
      expect(readFileSync(path.join(ctx.workspace, "hello.ts"), "utf8")).toBe("export const version = 2;\n");
      expect(redoTwo.session.messages.length).toBe(8);
    } finally {
      await ctx.cleanup();
    }
  });

  test("starting a new run after undo clears the redo stack", async () => {
    const ctx = await setupEngine();
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(true);
      expect(undone.session.undoneCount).toBe(1);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(false);

      await ctx.engine.sendMessage(session.id, { text: "hello", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      const fresh = ctx.engine.getSession(session.id);
      expect(fresh.undoneCount).toBe(0);
      expect(fresh.messages.length).toBe(2);
      expect(fresh.messages[0].content).toBe("hello");
      expect(fresh.checkpoints.length).toBe(1);
      const redo = await ctx.engine.redo(session.id);
      expect(redo.restored).toBe(false);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(false);
    } finally {
      await ctx.cleanup();
    }
  });

  test("works in a non-git workspace via the shadow repository", async () => {
    const ctx = await setupEngine({ git: false, files: { "notes.md": "existing notes\n" } });
    try {
      expect(existsSync(path.join(ctx.workspace, ".git"))).toBe(false);
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts and hello.test.ts", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(existsSync(path.join(ctx.workspace, ".git"))).toBe(false);
      const done = ctx.engine.getSession(session.id);
      expect(done.checkpoints.length).toBe(1);
      expect(done.checkpoints[0].afterSha).toBeTruthy();

      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(false);
      expect(readFileSync(path.join(ctx.workspace, "notes.md"), "utf8")).toBe("existing notes\n");
      expect(undone.session.messages).toEqual([]);
      expect(existsSync(path.join(ctx.workspace, ".git"))).toBe(false);

      const redone = await ctx.engine.redo(session.id);
      expect(redone.restored).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(redone.session.messages.length).toBe(4);

      const empty = await ctx.engine.createSession({ workspace: path.join(ctx.root, "fresh-workspace") });
      const nothing = await ctx.engine.undo(empty.id);
      expect(nothing.restored).toBe(false);
      expect(ctx.events.some((e) => e.type === "notice" && e.message.includes("Nothing to undo"))).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test("persists the redo stack across reloads", async () => {
    const ctx = await setupEngine();
    const home = ctx.home;
    const secrets = ctx.secrets;
    try {
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      await ctx.engine.undo(session.id);
      await ctx.engine.close();

      const { UncensoredCodeEngine } = await import("../src");
      const engine2 = new UncensoredCodeEngine({ homeDir: home, secretStore: secrets });
      await engine2.init();
      const loaded = engine2.getSession(session.id);
      expect(loaded.undoneCount).toBe(1);
      expect(loaded.checkpoints).toEqual([]);
      expect(loaded.messages).toEqual([]);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(false);
      const redone = await engine2.redo(session.id);
      expect(redone.restored).toBe(true);
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(redone.session.messages.length).toBe(4);
      expect(redone.session.undoneCount).toBe(0);
      await engine2.close();
    } finally {
      await ctx.cleanup();
    }
  });

  test("fails gracefully with a notice when git is unavailable", async () => {
    const originalPath = process.env.PATH;
    const originalPathUpper = process.env.Path;
    const emptyBin = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-empty-bin-"));
    const ctx = await setupEngine();
    try {
      process.env.PATH = emptyBin;
      delete process.env.Path;
      const session = await ctx.engine.createSession({ workspace: ctx.workspace });
      await ctx.engine.sendMessage(session.id, { text: "Create hello.ts", autoApprove: true });
      await ctx.engine.waitForIdle(session.id);
      process.env.PATH = originalPath;
      if (originalPathUpper !== undefined) process.env.Path = originalPathUpper;
      const final = ctx.engine.getSession(session.id);
      expect(final.status).toBe("idle");
      expect(existsSync(path.join(ctx.workspace, "hello.ts"))).toBe(true);
      expect(final.messages.length).toBe(4);
      expect(final.checkpoints).toEqual([]);
      const notices = eventsOfType(ctx.events, "notice");
      expect(notices.some((n) => n.level === "warning" && n.message.includes("Checkpoints are unavailable"))).toBe(true);
      expect(eventsOfType(ctx.events, "run.completed")[0].status).toBe("completed");
      const undone = await ctx.engine.undo(session.id);
      expect(undone.restored).toBe(false);
      expect(undone.session.messages.length).toBe(4);
      expect(ctx.events.some((e) => e.type === "notice" && e.level === "warning" && e.message.includes("Nothing to undo"))).toBe(true);
    } finally {
      process.env.PATH = originalPath;
      if (originalPathUpper !== undefined) process.env.Path = originalPathUpper;
      await ctx.cleanup();
      try {
        rmSync(emptyBin, { recursive: true, force: true });
      } catch {
        void 0;
      }
    }
  });
});
