import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";

export interface ShellCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  aborted: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}

export interface ShellRunOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  onOutput?: (chunk: string) => void;
}

interface PendingCommand {
  marker: RegExp;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  tail: string;
  timedOut: boolean;
  aborted: boolean;
  onOutput?: (chunk: string) => void;
  signal?: AbortSignal;
  abortHandler?: () => void;
  timer?: NodeJS.Timeout;
  resolve: (result: ShellCommandResult) => void;
}

const CAPTURE_LIMIT = 512 * 1024;
const MARKER_HOLDBACK = 128;

export function killProcessTree(proc: ChildProcess, detached = false): void {
  if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  const pid = proc.pid;
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } catch {
      void 0;
    }
  } else {
    try {
      if (detached) process.kill(-pid, "SIGKILL");
      else proc.kill("SIGKILL");
    } catch {
      void 0;
    }
  }
  try {
    proc.kill();
  } catch {
    void 0;
  }
}

function windowsBootstrap(token: string): string {
  const helper =
    'using System; using System.Runtime.InteropServices; public static class UcStd { [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template); [DllImport("kernel32.dll", SetLastError=true)] public static extern bool SetStdHandle(int handle, IntPtr value); public static IntPtr OpenNull() { return CreateFileW("NUL", 0x80000000u, 3u, IntPtr.Zero, 3u, 0u, IntPtr.Zero); } }';
  return [
    "$ErrorActionPreference = 'Continue'",
    "$ProgressPreference = 'SilentlyContinue'",
    "try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}",
    `Add-Type -TypeDefinition '${helper}' -ErrorAction SilentlyContinue`,
    "$__uc_in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)",
    "try {",
    "  $__uc_nul = [UcStd]::OpenNull()",
    "  if ($__uc_nul -ne [IntPtr]::Zero -and $__uc_nul -ne [IntPtr](-1)) { [void][UcStd]::SetStdHandle(-10, $__uc_nul) }",
    "  [Console]::SetIn([System.IO.TextReader]::Null)",
    "} catch {}",
    "while ($true) {",
    "  $__uc_line = $__uc_in.ReadLine()",
    "  if ($null -eq $__uc_line) { break }",
    "  if ($__uc_line.Length -eq 0) { continue }",
    "  try {",
    "    $__uc_code = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($__uc_line))",
    "    $global:LASTEXITCODE = 0",
    "    $global:__uc_ok = $true",
    "    $__uc_wrapped = $__uc_code + \"`n`$global:__uc_ok = `$?\"",
    "    . ([ScriptBlock]::Create($__uc_wrapped))",
    "    $__uc_ec = 0",
    "    if (-not $global:__uc_ok) { if ($LASTEXITCODE -is [int] -and $LASTEXITCODE -ne 0) { $__uc_ec = [int]$LASTEXITCODE } else { $__uc_ec = 1 } }",
    "  } catch {",
    "    [Console]::Error.WriteLine($_.Exception.Message)",
    "    $__uc_ec = 1",
    "  }",
    `  [Console]::Out.Write("\`n${token}:$__uc_ec\`n")`,
    "  [Console]::Out.Flush()",
    "}",
  ].join("\n");
}

function posixBootstrap(token: string): string {
  return [
    "while IFS= read -r __uc_line; do",
    '  if [ -z "$__uc_line" ]; then continue; fi',
    "  __uc_code=$(printf '%s' \"$__uc_line\" | base64 -d 2>/dev/null || printf '%s' \"$__uc_line\" | base64 -D 2>/dev/null)",
    '  eval "$__uc_code" </dev/null',
    "  __uc_ec=$?",
    `  printf '\\n%s:%s\\n' "${token}" "$__uc_ec"`,
    "done",
  ].join("\n");
}

function appendCapped(current: string, addition: string, limit: number): { text: string; truncated: boolean } {
  if (!addition) return { text: current, truncated: false };
  if (current.length >= limit) return { text: current, truncated: true };
  const remaining = limit - current.length;
  if (addition.length <= remaining) return { text: current + addition, truncated: false };
  return { text: current + addition.slice(0, remaining), truncated: true };
}

export class ShellSession {
  private readonly workspace: string;
  private readonly token = `__UC_DONE_${randomUUID().replace(/-/g, "")}`;
  private readonly marker: RegExp;
  private proc?: ChildProcessWithoutNullStreams;
  private pending?: PendingCommand;
  private disposed = false;

  constructor(workspace: string) {
    this.workspace = workspace;
    this.marker = new RegExp(`\\r?\\n?${this.token}:(\\d+)\\r?\\n?`);
  }

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) return this.proc;
    const proc = (
      process.platform === "win32"
        ? spawn(
            "powershell.exe",
            [
              "-NoLogo",
              "-NoProfile",
              "-NonInteractive",
              "-ExecutionPolicy",
              "Bypass",
              "-EncodedCommand",
              Buffer.from(windowsBootstrap(this.token), "utf16le").toString("base64"),
            ],
            {
              cwd: this.workspace,
              env: { ...process.env },
              stdio: ["pipe", "pipe", "pipe"],
              windowsHide: true,
            },
          )
        : spawn("bash", ["--noprofile", "--norc", "-c", posixBootstrap(this.token)], {
            cwd: this.workspace,
            env: { ...process.env },
            stdio: ["pipe", "pipe", "pipe"],
            detached: true,
          })
    ) as ChildProcessWithoutNullStreams;
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => this.handleStdout(proc, chunk));
    proc.stderr.on("data", (chunk: string) => this.handleStderr(proc, chunk));
    proc.stdin.on("error", () => undefined);
    proc.on("error", (error) => this.handleFailure(proc, error.message));
    proc.on("exit", (code) => this.handleExit(proc, code));
    this.proc = proc;
    return proc;
  }

  private commitStdout(pending: PendingCommand, text: string, stream: boolean): void {
    if (!text) return;
    const appended = appendCapped(pending.stdout, text, CAPTURE_LIMIT);
    pending.stdout = appended.text;
    if (appended.truncated) pending.stdoutTruncated = true;
    if (stream) pending.onOutput?.(text);
  }

  private handleStdout(proc: ChildProcessWithoutNullStreams, chunk: string): void {
    if (this.proc !== proc) return;
    const pending = this.pending;
    if (!pending) return;
    const combined = pending.tail + chunk;
    const match = pending.marker.exec(combined);
    if (!match) {
      const keep = Math.min(combined.length, MARKER_HOLDBACK);
      const committed = combined.slice(0, combined.length - keep);
      pending.tail = combined.slice(combined.length - keep);
      this.commitStdout(pending, committed, true);
      return;
    }
    this.commitStdout(pending, combined.slice(0, match.index), true);
    pending.tail = "";
    const exitCode = Number(match[1]);
    setTimeout(() => {
      if (this.pending !== pending) return;
      this.finishPending({ stdout: pending.stdout, exitCode });
    }, 10);
  }

  private handleStderr(proc: ChildProcessWithoutNullStreams, chunk: string): void {
    if (this.proc !== proc || !this.pending) return;
    const pending = this.pending;
    const appended = appendCapped(pending.stderr, chunk, CAPTURE_LIMIT);
    pending.stderr = appended.text;
    if (appended.truncated) pending.stderrTruncated = true;
    pending.onOutput?.(chunk);
  }

  private flushTail(pending: PendingCommand): void {
    if (!pending.tail) return;
    this.commitStdout(pending, pending.tail, true);
    pending.tail = "";
  }

  private handleExit(proc: ChildProcessWithoutNullStreams, code: number | null): void {
    if (this.proc !== proc) return;
    this.proc = undefined;
    const pending = this.pending;
    if (!pending) return;
    this.flushTail(pending);
    this.finishPending({ stdout: pending.stdout, exitCode: code ?? 1 });
  }

  private handleFailure(proc: ChildProcessWithoutNullStreams, message: string): void {
    if (this.proc !== proc) return;
    this.proc = undefined;
    const pending = this.pending;
    if (!pending) return;
    this.flushTail(pending);
    const stderr = appendCapped(pending.stderr, `${pending.stderr ? "\n" : ""}${message}`, CAPTURE_LIMIT);
    pending.stderr = stderr.text;
    if (stderr.truncated) pending.stderrTruncated = true;
    this.finishPending({ stdout: pending.stdout, exitCode: 1 });
  }

  private finishPending(result: { stdout: string; exitCode: number }): void {
    const pending = this.pending;
    if (!pending) return;
    this.pending = undefined;
    if (pending.timer) clearTimeout(pending.timer);
    if (pending.abortHandler && pending.signal) pending.signal.removeEventListener("abort", pending.abortHandler);
    pending.resolve({
      stdout: result.stdout,
      stderr: pending.stderr,
      exitCode: pending.aborted || pending.timedOut ? (result.exitCode || 1) : result.exitCode,
      timedOut: pending.timedOut,
      aborted: pending.aborted,
      stdoutTruncated: pending.stdoutTruncated,
      stderrTruncated: pending.stderrTruncated,
    });
  }

  private killProcess(): void {
    const proc = this.proc;
    if (!proc) return;
    this.proc = undefined;
    killProcessTree(proc, process.platform !== "win32");
  }

  private terminatePending(aborted: boolean): void {
    const pending = this.pending;
    if (!pending) return;
    if (aborted) pending.aborted = true;
    else pending.timedOut = true;
    this.flushTail(pending);
    this.killProcess();
    this.finishPending({ stdout: pending.stdout, exitCode: 1 });
  }

  run(command: string, options: ShellRunOptions): Promise<ShellCommandResult> {
    if (this.disposed) return Promise.reject(new Error("Shell session is closed."));
    if (this.pending) return Promise.reject(new Error("Shell session is busy with another command."));
    if (options.signal?.aborted) {
      return Promise.resolve({
        stdout: "",
        stderr: "",
        exitCode: 1,
        timedOut: false,
        aborted: true,
        stdoutTruncated: false,
        stderrTruncated: false,
      });
    }
    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = this.ensureProcess();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return new Promise<ShellCommandResult>((resolve) => {
      const pending: PendingCommand = {
        marker: this.marker,
        stdout: "",
        stderr: "",
        stdoutTruncated: false,
        stderrTruncated: false,
        tail: "",
        timedOut: false,
        aborted: false,
        onOutput: options.onOutput,
        signal: options.signal,
        resolve,
      };
      pending.timer = setTimeout(() => this.terminatePending(false), options.timeoutMs);
      pending.timer.unref?.();
      if (options.signal) {
        pending.abortHandler = () => this.terminatePending(true);
        options.signal.addEventListener("abort", pending.abortHandler, { once: true });
      }
      this.pending = pending;
      try {
        proc.stdin.write(`${Buffer.from(command, "utf8").toString("base64")}\n`);
      } catch (error) {
        const stderr = appendCapped(pending.stderr, error instanceof Error ? error.message : String(error), CAPTURE_LIMIT);
        pending.stderr = stderr.text;
        if (stderr.truncated) pending.stderrTruncated = true;
        this.killProcess();
        this.finishPending({ stdout: "", exitCode: 1 });
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const pending = this.pending;
    if (pending) {
      pending.aborted = true;
      this.flushTail(pending);
      this.killProcess();
      this.finishPending({ stdout: pending.stdout, exitCode: 1 });
      return;
    }
    this.killProcess();
  }
}
