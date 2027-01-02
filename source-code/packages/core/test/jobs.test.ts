import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { BackgroundJobManager, formatJobRead } from "../src/jobs";

const windows = process.platform === "win32";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const pause = (seconds: number) => (windows ? `Start-Sleep -Seconds ${seconds}` : `sleep ${seconds}`);
const emitAfter = (ms: number, text: string) =>
  windows ? `Start-Sleep -Milliseconds ${ms}; Write-Output '${text}'` : `sleep ${(ms / 1000).toFixed(3)}; echo '${text}'`;

function workspace(): string {
  return mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-jobs-"));
}

describe("background shell jobs", () => {
  test("starts a job without blocking and waits for its output and exit code", async () => {
    const dir = workspace();
    const jobs = new BackgroundJobManager();
    try {
      const started = jobs.start("s1", emitAfter(200, "job-finished"), dir);
      expect(["running", "completed"]).toContain(started.job.status);
      const list = jobs.list("s1");
      expect(list).toHaveLength(1);
      const waited = await jobs.wait("s1", started.job.jobId, 8000);
      expect(waited.job.status).toBe("completed");
      expect(waited.job.exitCode).toBe(0);
      expect(waited.output).toContain("job-finished");
    } finally {
      jobs.disposeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);

  test("returns only unread output across reads and wait", async () => {
    const dir = workspace();
    const jobs = new BackgroundJobManager();
    try {
      const started = jobs.start("s1", emitAfter(50, "first-chunk") + (windows ? "; " : "; ") + emitAfter(250, "second-chunk"), dir);
      let first = "";
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const read = jobs.read("s1", started.job.jobId);
        first += read.output;
        if (first.includes("first-chunk")) break;
        await sleep(30);
      }
      expect(first).toContain("first-chunk");
      expect(first).not.toContain("second-chunk");
      const waited = await jobs.wait("s1", started.job.jobId, 8000);
      expect(waited.job.status).toBe("completed");
      expect(waited.output).toContain("second-chunk");
      expect(waited.output).not.toContain("first-chunk");
      const after = jobs.read("s1", started.job.jobId);
      expect(after.output).toBe("");
      expect(after.job.unreadChars).toBe(0);
    } finally {
      jobs.disposeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);

  test("reports failed exits and explicit timeouts", async () => {
    const dir = workspace();
    const jobs = new BackgroundJobManager();
    try {
      const failed = jobs.start("s1", "exit 3", dir);
      const failedRead = await jobs.wait("s1", failed.job.jobId, 8000);
      expect(failedRead.job.status).toBe("failed");
      expect(failedRead.job.exitCode).toBe(3);
      expect(formatJobRead(failedRead)).toContain("exit 3");

      const timed = jobs.start("s1", pause(30), dir, 150);
      const timedRead = await jobs.wait("s1", timed.job.jobId, 8000);
      expect(timedRead.job.status).toBe("timed_out");
    } finally {
      jobs.disposeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);

  test("kills a running job and isolates jobs by owner", async () => {
    const dir = workspace();
    const jobs = new BackgroundJobManager();
    try {
      const started = jobs.start("s1", pause(30), dir);
      expect(() => jobs.read("other", started.job.jobId)).toThrow("Background job not found");
      const killed = await jobs.kill("s1", started.job.jobId);
      expect(killed.job.status).toBe("killed");
      expect(jobs.list("s1")[0]?.status).toBe("killed");
      expect(() => jobs.read("s1", "job_missing")).toThrow("Background job not found");
    } finally {
      jobs.disposeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);

  test("reports dropped output and aborts waits without stopping the job", async () => {
    const dir = workspace();
    const jobs = new BackgroundJobManager();
    try {
      writeFileSync(path.join(dir, "emit.js"), "process.stdout.write('x'.repeat(600000));", "utf8");
      const noisy = jobs.start("s1", "bun emit.js", dir);
      const read = await jobs.wait("s1", noisy.job.jobId, 10000);
      expect(read.job.status).toBe("completed");
      expect(read.droppedChars).toBeGreaterThan(0);
      expect(read.output.length).toBeLessThanOrEqual(24_000);
      expect(formatJobRead(read)).toContain("earlier output characters were dropped");

      const running = jobs.start("s1", pause(30), dir);
      const controller = new AbortController();
      const waiting = jobs.wait("s1", running.job.jobId, 30_000, controller.signal);
      setTimeout(() => controller.abort(), 40);
      const aborted = await waiting;
      expect(aborted.aborted).toBe(true);
      expect(aborted.job.status).toBe("running");
      expect(formatJobRead(aborted)).toContain("wait cancelled");
      await jobs.kill("s1", running.job.jobId);
    } finally {
      jobs.disposeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  test("disposing an owner stops its jobs", async () => {
    const dir = workspace();
    const jobs = new BackgroundJobManager();
    try {
      jobs.start("s1", pause(30), dir);
      jobs.start("s2", pause(30), dir);
      jobs.disposeOwner("s1");
      expect(jobs.list("s1")).toHaveLength(0);
      expect(jobs.list("s2")).toHaveLength(1);
    } finally {
      jobs.disposeAll();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);
});
