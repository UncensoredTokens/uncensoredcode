import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { killProcessTree } from "./shell";
import { ToolError } from "./toolError";
import { newId, nowIso } from "./util";

export type BackgroundJobStatus = "running" | "completed" | "failed" | "killed" | "timed_out";

export interface BackgroundJobSnapshot {
  jobId: string;
  status: BackgroundJobStatus;
  exitCode?: number;
  startedAt: string;
  finishedAt?: string;
  elapsedMs: number;
  unreadChars: number;
}

export interface BackgroundJobRead {
  job: BackgroundJobSnapshot;
  output: string;
  more: boolean;
  droppedChars: number;
  aborted?: boolean;
}

interface BackgroundJob {
  id: string;
  owner: string;
  status: BackgroundJobStatus;
  proc?: ChildProcess;
  startedAt: string;
  startedMs: number;
  finishedAt?: string;
  exitCode?: number;
  output: string;
  totalAppended: number;
  dropped: number;
  readOffset: number;
  terminationReason?: "killed" | "timed_out";
  timer?: NodeJS.Timeout;
  finishWaiters: Set<() => void>;
}

const MAX_BUFFER_CHARS = 512 * 1024;
const MAX_RETURN_CHARS = 24_000;
const MAX_JOBS_PER_SESSION = 8;
const MAX_FINISHED_JOBS = 20;
const FINISHED_TTL_MS = 30 * 60 * 1000;
const MAX_BACKGROUND_TIMEOUT_MS = 86_400_000;
const MAX_WAIT_MS = 60_000;

export function backgroundTimeoutMs(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ToolError("timeoutMs must be a number.");
  return Math.min(MAX_BACKGROUND_TIMEOUT_MS, Math.max(1, Math.floor(value)));
}

function shellLaunch(command: string): { file: string; args: string[] } {
  if (process.platform === "win32") {
    return {
      file: "powershell.exe",
      args: [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        Buffer.from(command, "utf16le").toString("base64"),
      ],
    };
  }
  return { file: "bash", args: ["-lc", command] };
}

function elapsedMs(job: BackgroundJob): number {
  return Math.max(0, (job.finishedAt ? Date.parse(job.finishedAt) : Date.now()) - job.startedMs);
}

function snapshot(job: BackgroundJob): BackgroundJobSnapshot {
  const value: BackgroundJobSnapshot = {
    jobId: job.id,
    status: job.status,
    startedAt: job.startedAt,
    elapsedMs: elapsedMs(job),
    unreadChars: Math.max(0, job.totalAppended - job.readOffset),
  };
  if (job.exitCode !== undefined) value.exitCode = job.exitCode;
  if (job.finishedAt) value.finishedAt = job.finishedAt;
  return value;
}

function statusLabel(job: BackgroundJobSnapshot): string {
  const exit = job.exitCode !== undefined ? ` · exit ${job.exitCode}` : "";
  return `${job.jobId}: ${job.status}${exit} · ${(job.elapsedMs / 1000).toFixed(1)}s`;
}

export function formatJobSnapshot(job: BackgroundJobSnapshot): string {
  return `${statusLabel(job)}${job.unreadChars > 0 ? ` · ${job.unreadChars} unread chars` : ""}`;
}

export function formatJobRead(read: BackgroundJobRead): string {
  const lines = [statusLabel(read.job)];
  if (read.aborted) lines.push("[wait cancelled; the background job continues running]")
  if (read.droppedChars > 0) lines.push(`[${read.droppedChars} earlier output characters were dropped]`);
  if (read.output) lines.push(read.output.replace(/\s+$/, ""));
  else if (read.job.status === "running") lines.push("(no new output yet)");
  else lines.push("(no new output)");
  if (read.more) lines.push(`[${read.job.unreadChars} more unread characters; read again with bash_job output]`);
  else if (read.job.status === "running") lines.push("[job is still running; use bash_job wait to block for completion]");
  return lines.join("\n");
}

export class BackgroundJobManager {
  private jobs = new Map<string, BackgroundJob>();

  start(owner: string, command: string, workspace: string, timeoutMs?: number): BackgroundJobRead {
    if (!command.trim()) throw new ToolError("command must be a non-empty string.");
    this.prune(owner);
    const running = [...this.jobs.values()].filter((job) => job.owner === owner && job.status === "running").length;
    if (running >= MAX_JOBS_PER_SESSION) {
      throw new ToolError(`Background job limit reached (${MAX_JOBS_PER_SESSION} running). Wait for a job or stop one with bash_job kill.`);
    }
    const launch = shellLaunch(command);
    let proc: ChildProcess;
    try {
      proc = spawn(launch.file, launch.args, {
        cwd: workspace,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env },
        windowsHide: true,
        detached: process.platform !== "win32",
      });
    } catch (err) {
      throw new ToolError(`Failed to start background command: ${err instanceof Error ? err.message : String(err)}`);
    }
    const startedMs = Date.now();
    const job: BackgroundJob = {
      id: newId("job"),
      owner,
      status: "running",
      proc,
      startedAt: new Date(startedMs).toISOString(),
      startedMs,
      output: "",
      totalAppended: 0,
      dropped: 0,
      readOffset: 0,
      finishWaiters: new Set(),
    };
    this.jobs.set(job.id, job);
    proc.stdout?.on("data", (chunk: Buffer | string) => this.append(job, chunk.toString()));
    proc.stderr?.on("data", (chunk: Buffer | string) => this.append(job, chunk.toString()));
    proc.once("error", (err) => {
      if (job.status !== "running") return;
      this.append(job, `\nFailed to start background command: ${err.message}\n`);
      this.settle(job, undefined, "failed");
    });
    proc.once("close", (code) => {
      if (job.status !== "running") return;
      if (job.terminationReason === "killed") this.settle(job, undefined, "killed");
      else if (job.terminationReason === "timed_out") this.settle(job, undefined, "timed_out");
      else this.settle(job, code ?? 1, code === 0 ? "completed" : "failed");
    });
    const explicitTimeout = timeoutMs === undefined ? undefined : backgroundTimeoutMs(timeoutMs);
    if (explicitTimeout !== undefined) {
      job.timer = setTimeout(() => this.terminate(job, "timed_out"), explicitTimeout);
      job.timer.unref?.();
    }
    return this.readJob(job, 0);
  }

  list(owner: string): BackgroundJobSnapshot[] {
    this.prune(owner);
    return [...this.jobs.values()]
      .filter((job) => job.owner === owner)
      .sort((left, right) => right.startedMs - left.startedMs)
      .map(snapshot);
  }

  read(owner: string, jobId: string, maxChars = MAX_RETURN_CHARS): BackgroundJobRead {
    this.prune(owner);
    const job = this.require(owner, jobId);
    return this.readJob(job, Math.min(MAX_RETURN_CHARS, Math.max(1, Math.floor(maxChars))));
  }

  async wait(owner: string, jobId: string, timeoutMs = 30_000, signal?: AbortSignal): Promise<BackgroundJobRead> {
    this.prune(owner);
    const job = this.require(owner, jobId);
    let aborted = Boolean(signal?.aborted);
    if (job.status === "running" && !aborted) {
      const waitMs = Math.min(MAX_WAIT_MS, Math.max(1, Math.floor(timeoutMs)));
      await new Promise<void>((resolve) => {
        let timer: NodeJS.Timeout | undefined;
        const onAbort = () => {
          aborted = true;
          done();
        };
        const done = () => {
          if (timer) clearTimeout(timer);
          job.finishWaiters.delete(done);
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        job.finishWaiters.add(done);
        signal?.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(done, waitMs);
        timer.unref?.();
      });
    }
    const read = this.readJob(job, MAX_RETURN_CHARS);
    return aborted ? { ...read, aborted: true } : read;
  }

  async kill(owner: string, jobId: string): Promise<BackgroundJobRead> {
    const job = this.require(owner, jobId);
    if (job.status === "running") {
      this.terminate(job, "killed");
      const deadline = Date.now() + 1500;
      while (job.status === "running" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (job.status === "running") this.settle(job, undefined, "killed");
    }
    return this.readJob(job, MAX_RETURN_CHARS);
  }

  disposeOwner(owner: string): void {
    for (const job of [...this.jobs.values()]) {
      if (job.owner !== owner) continue;
      if (job.status === "running") this.terminate(job, "killed");
      this.jobs.delete(job.id);
    }
  }

  disposeAll(): void {
    for (const job of [...this.jobs.values()]) {
      if (job.status === "running") this.terminate(job, "killed");
    }
    this.jobs.clear();
  }

  private require(owner: string, jobId: string): BackgroundJob {
    const job = this.jobs.get(jobId);
    if (!job || job.owner !== owner) throw new ToolError(`Background job not found: ${jobId}`);
    return job;
  }

  private append(job: BackgroundJob, text: string): void {
    if (!text) return;
    job.output += text;
    job.totalAppended += text.length;
    if (job.output.length > MAX_BUFFER_CHARS) {
      const drop = job.output.length - MAX_BUFFER_CHARS;
      job.output = job.output.slice(drop);
      job.dropped += drop;
    }
  }

  private readJob(job: BackgroundJob, maxChars: number): BackgroundJobRead {
    const previousOffset = job.readOffset;
    const startOffset = Math.max(job.readOffset, job.dropped);
    const droppedChars = startOffset - previousOffset;
    job.readOffset = startOffset;
    const remaining = Math.max(0, job.totalAppended - job.readOffset);
    const take = Math.min(maxChars, remaining);
    const startIndex = job.readOffset - job.dropped;
    const output = take > 0 ? job.output.slice(startIndex, startIndex + take) : "";
    job.readOffset += output.length;
    return {
      job: snapshot(job),
      output,
      more: job.readOffset < job.totalAppended,
      droppedChars,
    };
  }

  private terminate(job: BackgroundJob, reason: "killed" | "timed_out"): void {
    if (job.status !== "running") return;
    job.terminationReason = reason;
    if (job.timer) {
      clearTimeout(job.timer);
      job.timer = undefined;
    }
    if (job.proc) killProcessTree(job.proc, process.platform !== "win32");
    else this.settle(job, undefined, reason === "killed" ? "killed" : "timed_out");
  }

  private settle(job: BackgroundJob, exitCode: number | undefined, status: BackgroundJobStatus): void {
    if (job.status !== "running") return;
    job.status = status;
    if (exitCode !== undefined) job.exitCode = exitCode;
    job.finishedAt = nowIso();
    if (job.timer) {
      clearTimeout(job.timer);
      job.timer = undefined;
    }
    for (const wake of [...job.finishWaiters]) wake();
  }

  private prune(owner: string): void {
    const now = Date.now();
    const finished = [...this.jobs.values()]
      .filter((job) => job.owner === owner && job.status !== "running")
      .sort((left, right) => left.startedMs - right.startedMs);
    const expired = finished.filter((job) => job.finishedAt && now - Date.parse(job.finishedAt) > FINISHED_TTL_MS);
    for (const job of expired) this.jobs.delete(job.id);
    const remaining = finished.filter((job) => !expired.includes(job));
    const overflow = remaining.length - MAX_FINISHED_JOBS;
    if (overflow > 0) {
      for (const job of remaining.slice(0, overflow)) this.jobs.delete(job.id);
    }
  }
}
