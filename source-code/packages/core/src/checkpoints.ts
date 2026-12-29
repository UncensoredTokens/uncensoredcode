import { spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SessionChangeFile, SessionChanges, SessionChangeStatus } from "@uncensoredcode/protocol";
import { errorMessage } from "./util";

export interface GitResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function readNodeStream(stream: NodeJS.ReadableStream | null): Promise<string> {
  if (!stream) return Promise.resolve("");
  return new Promise<string>((resolve) => {
    const decoder = new TextDecoder();
    let text = "";
    stream.on("data", (chunk: Buffer | Uint8Array | string) => {
      if (typeof chunk === "string") {
        text += chunk;
      } else {
        text += decoder.decode(chunk, { stream: true });
      }
    });
    stream.once("end", () => {
      text += decoder.decode();
      resolve(text);
    });
    stream.once("error", () => {
      text += decoder.decode();
      resolve(text);
    });
  });
}

export async function runGit(
  args: string[],
  options: { cwd: string; env?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal },
): Promise<GitResult> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, GIT_TERMINAL_PROMPT: "0", ...(options.env ?? {}) })) {
    if (typeof value === "string") env[key] = value;
  }
  let proc;
  try {
    proc = spawn("git", args, {
      cwd: options.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env,
      windowsHide: true,
    });
  } catch (err) {
    return { exitCode: 127, stdout: "", stderr: `Failed to launch git: ${errorMessage(err)}` };
  }
  let timedOut = false;
  const kill = () => {
    try {
      proc.kill();
    } catch {
      void 0;
    }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    kill();
  }, options.timeoutMs ?? 60000);
  options.signal?.addEventListener("abort", kill, { once: true });
  try {
    const stdoutPromise = readNodeStream(proc.stdout);
    const stderrPromise = readNodeStream(proc.stderr);
    const exitResult = await new Promise<{ exitCode: number; launchError?: Error }>((resolve) => {
      let settled = false;
      proc.once("error", (err) => {
        if (settled) return;
        settled = true;
        resolve({ exitCode: 127, launchError: err });
      });
      proc.once("close", (code) => {
        if (settled) return;
        settled = true;
        resolve({ exitCode: code ?? 1 });
      });
    });
    if (exitResult.launchError) {
      return { exitCode: 127, stdout: "", stderr: `Failed to launch git: ${errorMessage(exitResult.launchError)}` };
    }
    const [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
    return {
      exitCode: timedOut ? 124 : exitResult.exitCode,
      stdout: stdout.trim(),
      stderr: timedOut ? `${stderr.trim()}${stderr.trim() ? " " : ""}(timed out)`.trim() : stderr.trim(),
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", kill);
  }
}

export const GIT_IDENTITY_ARGS = ["-c", "user.name=UncensoredCode", "-c", "user.email=uncensoredcode@local", "-c", "commit.gpgsign=false"];

export function checkpointRepoDir(homeDir: string, sessionId: string): string {
  return path.join(homeDir, "checkpoints", `${sessionId}.git`);
}

interface ShadowRepo {
  gitDir: string;
  env: Record<string, string>;
}

async function ensureShadowRepo(homeDir: string, sessionId: string, workspace: string): Promise<ShadowRepo> {
  const repoDir = checkpointRepoDir(homeDir, sessionId);
  const gitDir = path.join(repoDir, ".git");
  if (!existsSync(gitDir)) {
    mkdirSync(path.dirname(repoDir), { recursive: true });
    const init = await runGit(["init", repoDir], { cwd: homeDir, timeoutMs: 30000 });
    if (init.exitCode !== 0) throw new Error(init.stderr || init.stdout || `git init exited with ${init.exitCode}`);
    const infoDir = path.join(gitDir, "info");
    mkdirSync(infoDir, { recursive: true });
    const excludePath = path.join(infoDir, "exclude");
    let existing = "";
    try {
      existing = readFileSync(excludePath, "utf8");
    } catch {
      void 0;
    }
    const lines = new Set(existing.split(/\r?\n/).filter(Boolean));
    lines.add(".uncensoredcode/");
    lines.add(".uncensoredcode");
    writeFileSync(excludePath, `${[...lines].join("\n")}\n`, "utf8");
    await runGit(["config", "core.autocrlf", "false"], { cwd: workspace, env: { GIT_DIR: gitDir } });
    await runGit(["config", "core.safecrlf", "false"], { cwd: workspace, env: { GIT_DIR: gitDir } });
  }
  return {
    gitDir,
    env: { GIT_DIR: gitDir, GIT_WORK_TREE: path.resolve(workspace) },
  };
}

export interface ShadowSwarmRepo {
  repoDir: string;
  env: Record<string, string>;
  baseSha: string;
}

export async function prepareShadowSwarmRepo(homeDir: string, swarmId: string, workspace: string): Promise<ShadowSwarmRepo> {
  const resolvedWorkspace = path.resolve(workspace);
  const repoDir = path.join(path.resolve(homeDir), "swarm-repos", swarmId);
  const gitDir = path.join(repoDir, ".git");
  mkdirSync(path.dirname(repoDir), { recursive: true });
  const init = await runGit(["init", repoDir], { cwd: path.dirname(repoDir), timeoutMs: 30000 });
  if (init.exitCode !== 0) throw new Error(init.stderr || init.stdout || `git init exited with ${init.exitCode}`);
  const configs: Array<[string, string]> = [
    ["core.worktree", resolvedWorkspace],
    ["core.autocrlf", "false"],
    ["core.safecrlf", "false"],
  ];
  for (const [key, value] of configs) {
    const result = await runGit(["config", key, value], { cwd: repoDir, env: { GIT_DIR: gitDir } });
    if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout || `git config ${key} failed`);
  }
  const infoDir = path.join(gitDir, "info");
  mkdirSync(infoDir, { recursive: true });
  const excludePath = path.join(infoDir, "exclude");
  let existing = "";
  try {
    existing = readFileSync(excludePath, "utf8");
  } catch {
    void 0;
  }
  const lines = new Set(existing.split(/\r?\n/).filter(Boolean));
  for (const pattern of [".uncensoredcode/", ".uncensoredcode", "node_modules/", "node_modules"]) lines.add(pattern);
  writeFileSync(excludePath, `${[...lines].join("\n")}\n`, "utf8");
  const env: Record<string, string> = { GIT_DIR: gitDir, GIT_WORK_TREE: resolvedWorkspace };
  const add = await runGit(["add", "-A"], { cwd: resolvedWorkspace, env });
  if (add.exitCode !== 0) throw new Error(add.stderr || add.stdout || `git add exited with ${add.exitCode}`);
  const commit = await runGit(
    [...GIT_IDENTITY_ARGS, "commit", "--allow-empty", "--no-verify", "-m", `uncensoredcode swarm base ${swarmId}`],
    { cwd: resolvedWorkspace, env },
  );
  if (commit.exitCode !== 0) throw new Error(commit.stderr || commit.stdout || `git commit exited with ${commit.exitCode}`);
  const rev = await runGit(["rev-parse", "HEAD"], { cwd: resolvedWorkspace, env });
  const baseSha = rev.stdout.trim();
  if (rev.exitCode !== 0 || !baseSha) throw new Error(rev.stderr || rev.stdout || "git rev-parse HEAD failed");
  return { repoDir, env, baseSha };
}

export type SnapshotResult = { ok: true; sha: string } | { ok: false; error: string };

export async function snapshotWorkspace(
  homeDir: string,
  sessionId: string,
  workspace: string,
  label: string,
): Promise<SnapshotResult> {
  try {
    if (!existsSync(workspace)) return { ok: false, error: "workspace directory does not exist" };
    const repo = await ensureShadowRepo(homeDir, sessionId, workspace);
    const add = await runGit(["add", "-A"], { cwd: workspace, env: repo.env });
    if (add.exitCode !== 0) return { ok: false, error: add.stderr || add.stdout || `git add exited with ${add.exitCode}` };
    const message = `uncensoredcode checkpoint: ${label}`.replace(/\s+/g, " ").slice(0, 180);
    const commit = await runGit([...GIT_IDENTITY_ARGS, "commit", "--allow-empty", "--no-verify", "-m", message], {
      cwd: workspace,
      env: repo.env,
    });
    if (commit.exitCode !== 0) return { ok: false, error: commit.stderr || commit.stdout || `git commit exited with ${commit.exitCode}` };
    const rev = await runGit(["rev-parse", "HEAD"], { cwd: workspace, env: repo.env });
    if (rev.exitCode !== 0 || !rev.stdout.trim()) return { ok: false, error: rev.stderr || "git rev-parse HEAD failed" };
    return { ok: true, sha: rev.stdout.trim() };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

export async function restoreWorkspace(
  homeDir: string,
  sessionId: string,
  workspace: string,
  sha: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (!sha) return { ok: false, error: "no snapshot was recorded" };
    if (!existsSync(workspace)) return { ok: false, error: "workspace directory does not exist" };
    const repo = await ensureShadowRepo(homeDir, sessionId, workspace);
    const reset = await runGit(["reset", "--hard", sha], { cwd: workspace, env: repo.env });
    if (reset.exitCode !== 0) return { ok: false, error: reset.stderr || reset.stdout || `git reset exited with ${reset.exitCode}` };
    const clean = await runGit(["clean", "-fd"], { cwd: workspace, env: repo.env });
    if (clean.exitCode !== 0) return { ok: false, error: clean.stderr || clean.stdout || `git clean exited with ${clean.exitCode}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

const MAX_CHANGE_FILES = 200;
const MAX_PATCH_CHARS = 120_000;

function changeStatus(code: string): SessionChangeStatus {
  if (code.startsWith("A")) return "added";
  if (code.startsWith("D")) return "deleted";
  return "modified";
}

/** Compare two checkpoint snapshots in the session's shadow repository and return per-file diffs. */
export async function diffShadowCheckpoints(
  homeDir: string,
  sessionId: string,
  workspace: string,
  baseSha: string,
  headSha: string,
  scope: "session" | "run",
): Promise<SessionChanges> {
  const createdAt = new Date().toISOString();
  if (!baseSha || !headSha || baseSha === headSha) {
    return { scope, ...(baseSha ? { baseSha, headSha } : {}), files: [], truncated: false, createdAt };
  }
  const repo = await ensureShadowRepo(homeDir, sessionId, workspace);
  const names = await runGit(["diff", "--name-status", "--no-renames", baseSha, headSha], { cwd: workspace, env: repo.env });
  if (names.exitCode !== 0) throw new Error(names.stderr || names.stdout || "git diff --name-status failed");
  const statsResult = await runGit(["diff", "--numstat", "--no-renames", baseSha, headSha], { cwd: workspace, env: repo.env });
  const stats = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  if (statsResult.exitCode === 0) {
    for (const line of statsResult.stdout.split(/\r?\n/)) {
      if (!line) continue;
      const [added, deleted, ...rest] = line.split("\t");
      const file = rest.join("\t");
      if (!file) continue;
      const binary = added === "-" || deleted === "-";
      stats.set(file, {
        additions: binary ? 0 : Number.parseInt(added, 10) || 0,
        deletions: binary ? 0 : Number.parseInt(deleted, 10) || 0,
        binary,
      });
    }
  }
  const rows: Array<{ path: string; status: SessionChangeStatus }> = [];
  for (const line of names.stdout.split(/\r?\n/)) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    if (tab === -1) continue;
    rows.push({ path: line.slice(tab + 1), status: changeStatus(line.slice(0, tab)) });
  }
  const files: SessionChangeFile[] = [];
  for (const row of rows.slice(0, MAX_CHANGE_FILES)) {
    const stat = stats.get(row.path) ?? { additions: 0, deletions: 0, binary: false };
    let patch = "";
    if (!stat.binary) {
      const diff = await runGit(["diff", "--no-color", "--unified=3", baseSha, headSha, "--", row.path], { cwd: workspace, env: repo.env });
      patch = diff.exitCode === 0 ? diff.stdout : "";
      if (patch.length > MAX_PATCH_CHARS) patch = `${patch.slice(0, MAX_PATCH_CHARS)}\n... (diff truncated for display)`;
    }
    files.push({
      path: row.path,
      status: row.status,
      additions: stat.additions,
      deletions: stat.deletions,
      patch,
      ...(stat.binary ? { binary: true } : {}),
    });
  }
  return {
    scope,
    baseSha,
    headSha,
    files,
    truncated: rows.length > MAX_CHANGE_FILES,
    createdAt,
  };
}

export async function commitWorktreeChanges(worktree: string, message: string): Promise<{ ok: true; committed: boolean } | { ok: false; error: string }> {
  const add = await runGit(["add", "-A"], { cwd: worktree });
  if (add.exitCode !== 0) return { ok: false, error: add.stderr || add.stdout || `git add exited with ${add.exitCode}` };
  const diff = await runGit(["diff", "--cached", "--quiet"], { cwd: worktree });
  if (diff.exitCode === 0) return { ok: true, committed: false };
  if (diff.exitCode !== 1) return { ok: false, error: diff.stderr || diff.stdout || `git diff --cached exited with ${diff.exitCode}` };
  const commit = await runGit([...GIT_IDENTITY_ARGS, "commit", "--no-verify", "-m", message.slice(0, 180)], { cwd: worktree });
  if (commit.exitCode !== 0) return { ok: false, error: commit.stderr || commit.stdout || `git commit exited with ${commit.exitCode}` };
  return { ok: true, committed: true };
}

function makeWritableRecursive(dir: string): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  try {
    chmodSync(dir, 0o777);
  } catch {
    void 0;
  }
  for (const name of entries) {
    const full = path.join(dir, name);
    try {
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        makeWritableRecursive(full);
      } else {
        chmodSync(full, 0o666);
      }
    } catch {
      void 0;
    }
  }
}

export function forceRemoveDir(target: string): void {
  if (!existsSync(target)) return;
  try {
    rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    return;
  } catch {
    void 0;
  }
  makeWritableRecursive(target);
  try {
    rmSync(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  } catch {
    void 0;
  }
}
