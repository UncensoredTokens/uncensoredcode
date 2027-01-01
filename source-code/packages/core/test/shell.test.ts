import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { forceRemoveDir } from "../src/checkpoints";
import { ShellSession } from "../src/shell";

const win = process.platform === "win32";

setDefaultTimeout(20000);

describe("persistent shell session", () => {
  let workspace = "";
  let shell: ShellSession | undefined;

  beforeEach(() => {
    workspace = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-shell-test-"));
    mkdirSync(path.join(workspace, "sub"));
  });

  afterEach(() => {
    shell?.dispose();
    shell = undefined;
    forceRemoveDir(workspace);
  });

  test("preserves quoted arguments containing ampersands and query strings", async () => {
    shell = new ShellSession(workspace);
    const dsn = "user:pass@tcp(127.0.0.1:3306)/db?charset=utf8mb4&parseTime=true&loc=Local&readTimeout=5s&interpolateParams=true";
    const command = win ? `Write-Output '${dsn}'` : `printf '%s\\n' '${dsn}'`;
    const result = await shell.run(command, { timeoutMs: 15000 });
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain(dsn);
    expect(result.stderr).toBe("");
  });

  test("keeps working directory changes and streams output", async () => {
    shell = new ShellSession(workspace);
    const chunks: string[] = [];
    const command = win
      ? "Set-Location sub; (Get-Location).Path; Write-Output 'first'; Start-Sleep -Milliseconds 120; Write-Output 'second'"
      : "cd sub && pwd && echo first && sleep 0.12 && echo second";
    const result = await shell.run(command, { timeoutMs: 15000, onOutput: (chunk) => chunks.push(chunk) });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("sub");
    expect(result.stdout).toContain("first");
    expect(result.stdout).toContain("second");
    expect(chunks.join("")).toContain("first");
    const next = await shell.run(win ? "(Get-Location).Path" : "pwd", { timeoutMs: 5000 });
    expect(next.stdout).toContain("sub");
  });

  test("does not let commands consume the shell protocol on stdin", async () => {
    shell = new ShellSession(workspace);
    const command = win
      ? "$__r = [Console]::In.ReadLine(); Write-Output ('read=[' + $__r + ']')"
      : "line=$(cat); printf 'read=[%s]\\n' \"$line\"";
    const result = await shell.run(command, { timeoutMs: 5000 });
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain("read=[]");
    const next = await shell.run("echo protocol-ok", { timeoutMs: 5000 });
    expect(next.exitCode).toBe(0);
    expect(next.stdout).toContain("protocol-ok");
  });

  test("persists variables and reports the last command's exit status", async () => {
    shell = new ShellSession(workspace);
    const define = win ? "$__uc_test = 41; function Add-UcTest($n) { $n + 1 }; ''" : "uc_test=41; add_uc_test() { echo $(( $1 + 1 )); }; true";
    const use = win ? "Add-UcTest $__uc_test" : "add_uc_test $uc_test";
    const first = await shell.run(define, { timeoutMs: 15000 });
    expect(first.exitCode).toBe(0);
    const second = await shell.run(use, { timeoutMs: 5000 });
    expect(second.exitCode).toBe(0);
    expect(second.stdout.trim()).toBe("42");
    const failed = await shell.run(win ? "cmd /c exit 3" : "sh -c 'exit 3'", { timeoutMs: 5000 });
    expect(failed.exitCode).toBe(3);
    const recovered = await shell.run(win ? "cmd /c exit 1; Write-Output ok" : "sh -c 'exit 1'; echo ok", { timeoutMs: 5000 });
    expect(recovered.exitCode).toBe(0);
    expect(recovered.stdout.trim()).toBe("ok");
  });

  test("reports exit codes and restarts after a command exits the shell", async () => {
    shell = new ShellSession(workspace);
    const exit = await shell.run("exit 3", { timeoutMs: 5000 });
    expect(exit.exitCode).toBe(3);
    const next = await shell.run("echo restarted", { timeoutMs: 15000 });
    expect(next.exitCode).toBe(0);
    expect(next.stdout).toContain("restarted");
  });

  test("times out and aborts long commands without blocking later commands", async () => {
    shell = new ShellSession(workspace);
    const sleep = win ? "Start-Sleep -Seconds 5" : "sleep 5";
    const timedOut = await shell.run(sleep, { timeoutMs: 250 });
    expect(timedOut.timedOut).toBe(true);
    expect(timedOut.exitCode).not.toBe(0);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    const aborted = await shell.run(sleep, { timeoutMs: 5000, signal: controller.signal });
    expect(aborted.aborted).toBe(true);
    const after = await shell.run("echo alive", { timeoutMs: 15000 });
    expect(after.exitCode).toBe(0);
    expect(after.stdout).toContain("alive");
  });
});
