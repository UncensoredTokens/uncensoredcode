import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  TOOL_DEFINITIONS,
  executeCoreTool,
  resolveWorkspacePath,
  summarizeToolCall,
  toolDefinitionsForMode,
} from "../src/tools";

let root = "";
let workspace = "";
let outside = "";

function write(relative: string, content: string | Buffer): void {
  const absolute = path.join(workspace, relative);
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, content);
}

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-tools-"));
  workspace = path.join(root, "workspace");
  outside = path.join(root, "outside.txt");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(outside, "top secret\n", "utf8");
  write("alpha.txt", "alpha\nbeta\ngamma\ndelta\n");
  write("empty.txt", "");
  write("bin.dat", Buffer.from([0x41, 0x00, 0x42, 0x43]));
  write("lines.txt", Array.from({ length: 2100 }, (_, i) => `line ${i + 1}`).join("\n"));
  write("big.txt", "x".repeat(250 * 1024));
  mkdirSync(path.join(workspace, "a-directory"), { recursive: true });
  write("src/a.ts", "export const a = 1;\nconst TODO = 'first';\n");
  write("src/b.ts", "export const b = 2;\nconst todo = 'lower';\n");
  write("src/nested/c.ts", "export const c = 3;\nconst TODO = 'nested';\n");
  write("README.md", "# Readme\nTODO explain\n");
  write("node_modules/pkg/index.js", "const TODO = 'ignored';\n");
  write(".git/config", "TODO git\n");
  write(".uncensoredcode/state.json", "TODO uncensoredcode\n");
  write(".hidden.ts", "export const hidden = true;\n");
  write("many.txt", Array.from({ length: 250 }, (_, i) => `match line ${i + 1}`).join("\n"));
  write("grep-binary.bin", Buffer.from("match\0match", "utf8"));
});

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    void 0;
  }
});

describe("workspace path handling", () => {
  test("allows paths inside the workspace and rejects escapes", () => {
    const inside = resolveWorkspacePath(workspace, "src/a.ts");
    expect(inside).toBe(path.join(workspace, "src", "a.ts"));
    expect(resolveWorkspacePath(workspace, "src/../alpha.txt")).toBe(path.join(workspace, "alpha.txt"));
    expect(resolveWorkspacePath(workspace, path.join(workspace, "alpha.txt"))).toBe(path.join(workspace, "alpha.txt"));
    expect(() => resolveWorkspacePath(workspace, "../outside.txt")).toThrow("outside the workspace");
    expect(() => resolveWorkspacePath(workspace, path.join("..", "outside.txt"))).toThrow("outside the workspace");
    expect(() => resolveWorkspacePath(workspace, outside)).toThrow("outside the workspace");
    expect(() => resolveWorkspacePath(workspace, "/etc/passwd")).toThrow("outside the workspace");
    expect(() => resolveWorkspacePath(workspace, "")).toThrow("non-empty string");
    expect(() => resolveWorkspacePath(workspace, 42)).toThrow("non-empty string");
    expect(() => resolveWorkspacePath(workspace, "bad\0name")).toThrow("null byte");
  });

  test("exposes the expected tool sets per mode", () => {
    expect(toolDefinitionsForMode("plan").map((t) => t.name)).toEqual(["read", "glob", "grep", "web_search", "web_fetch", "subagent", "submit_plan"]);
    expect(toolDefinitionsForMode("build").map((t) => t.name)).toEqual([
      "read",
      "write",
      "edit",
      "glob",
      "grep",
      "bash",
      "bash_job",
      "web_search",
      "web_fetch",
      "subagent",
      "update_task",
    ]);
    for (const name of Object.keys(TOOL_DEFINITIONS)) {
      const tool = TOOL_DEFINITIONS[name as keyof typeof TOOL_DEFINITIONS];
      expect(tool.description.length).toBeGreaterThan(10);
      expect(tool.parameters.type).toBe("object");
    }
  });
});

describe("read tool", () => {
  test("returns numbered lines with offset and limit", async () => {
    const full = await executeCoreTool("read", { path: "alpha.txt" }, { workspace });
    expect(full.isError).toBe(false);
    expect(full.output).toBe("1: alpha\n2: beta\n3: gamma\n4: delta");
    const paged = await executeCoreTool("read", { path: "alpha.txt", offset: 2, limit: 2 }, { workspace });
    expect(paged.output).toBe("2: beta\n3: gamma\n... (1 more line not shown; use offset=4)");
    const tail = await executeCoreTool("read", { path: "alpha.txt", offset: 4 }, { workspace });
    expect(tail.output).toBe("4: delta");
    const beyond = await executeCoreTool("read", { path: "alpha.txt", offset: 99 }, { workspace });
    expect(beyond.isError).toBe(false);
    expect(beyond.output).toContain("beyond the end");
  });

  test("handles empty, binary, missing, and directory paths as tool errors or notices", async () => {
    const empty = await executeCoreTool("read", { path: "empty.txt" }, { workspace });
    expect(empty.isError).toBe(false);
    expect(empty.output).toContain("empty");
    const binary = await executeCoreTool("read", { path: "bin.dat" }, { workspace });
    expect(binary.isError).toBe(true);
    expect(binary.output).toContain("binary");
    const missing = await executeCoreTool("read", { path: "nope.txt" }, { workspace });
    expect(missing.isError).toBe(true);
    expect(missing.output).toContain("File not found");
    const directory = await executeCoreTool("read", { path: "a-directory" }, { workspace });
    expect(directory.isError).toBe(true);
    expect(directory.output).toContain("directory");
    const escape = await executeCoreTool("read", { path: "../outside.txt" }, { workspace });
    expect(escape.isError).toBe(true);
    expect(escape.output).toContain("outside the workspace");
    expect(escape.output).not.toContain("top secret");
  });

  test("caps lines at 2000 and bytes at 200KB with notices", async () => {
    const lines = await executeCoreTool("read", { path: "lines.txt" }, { workspace });
    expect(lines.isError).toBe(false);
    expect(lines.output).toContain("1: line 1");
    expect(lines.output).toContain("2000: line 2000");
    expect(lines.output).not.toContain("2001: line 2001");
    expect(lines.output).toContain("100 more lines not shown");
    const limited = await executeCoreTool("read", { path: "lines.txt", offset: 1, limit: 5000 }, { workspace });
    expect(limited.output).toContain("2000: line 2000");
    const big = await executeCoreTool("read", { path: "big.txt" }, { workspace });
    expect(big.isError).toBe(false);
    expect(big.output).toContain("file truncated at 200KB");
    expect(Buffer.byteLength(big.output, "utf8")).toBeLessThan(210 * 1024);
  });
});

describe("write and edit tools", () => {
  test("write creates parent directories and reports bytes", async () => {
    const result = await executeCoreTool("write", { path: "generated/deep/hello.ts", content: "export const x = 1;\n" }, { workspace });
    expect(result.isError).toBe(false);
    expect(result.output).toBe("Wrote 20 bytes to generated/deep/hello.ts.");
    expect(readFileSync(path.join(workspace, "generated", "deep", "hello.ts"), "utf8")).toBe("export const x = 1;\n");
    const unicode = await executeCoreTool("write", { path: "generated/unicode.txt", content: "héllo" }, { workspace });
    expect(unicode.output).toContain("Wrote 6 bytes");
    const escape = await executeCoreTool("write", { path: "../escape.txt", content: "nope" }, { workspace });
    expect(escape.isError).toBe(true);
    expect(escape.output).toContain("outside the workspace");
    const directory = await executeCoreTool("write", { path: "src", content: "nope" }, { workspace });
    expect(directory.isError).toBe(true);
    const nullByte = await executeCoreTool("write", { path: "generated/null.txt", content: "a\0b" }, { workspace });
    expect(nullByte.isError).toBe(true);
    const badContent = await executeCoreTool("write", { path: "generated/x.txt", content: 123 }, { workspace });
    expect(badContent.isError).toBe(true);
  });

  test("edit replaces unique strings and handles errors", async () => {
    write("edit/one.txt", "const value = 1;\nconst other = 1;\n");
    const notFound = await executeCoreTool("edit", { path: "edit/one.txt", oldString: "missing", newString: "x" }, { workspace });
    expect(notFound.isError).toBe(true);
    expect(notFound.output).toContain("not found");
    const ambiguous = await executeCoreTool("edit", { path: "edit/one.txt", oldString: "= 1;", newString: "= 2;" }, { workspace });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.output).toContain("appears 2 times");
    expect(readFileSync(path.join(workspace, "edit/one.txt"), "utf8")).toBe("const value = 1;\nconst other = 1;\n");
    const unique = await executeCoreTool("edit", { path: "edit/one.txt", oldString: "const value = 1;", newString: "const value = 42;" }, { workspace });
    expect(unique.isError).toBe(false);
    expect(unique.output).toContain("replaced 1 occurrence");
    const all = await executeCoreTool("edit", { path: "edit/one.txt", oldString: "= 1;", newString: "= 7;", replaceAll: true }, { workspace });
    expect(all.isError).toBe(false);
    expect(all.output).toContain("replaced 1 occurrence");
    write("edit/two.txt", "a = 1;\nb = 1;\nc = 1;\n");
    const replaceAll = await executeCoreTool("edit", { path: "edit/two.txt", oldString: "= 1;", newString: "= $& $$ $1;", replaceAll: true }, { workspace });
    expect(replaceAll.isError).toBe(false);
    expect(replaceAll.output).toContain("replaced 3 occurrences");
    expect(readFileSync(path.join(workspace, "edit/two.txt"), "utf8")).toBe("a = $& $$ $1;\nb = $& $$ $1;\nc = $& $$ $1;\n");
    const missing = await executeCoreTool("edit", { path: "edit/missing.txt", oldString: "a", newString: "b" }, { workspace });
    expect(missing.isError).toBe(true);
    const identical = await executeCoreTool("edit", { path: "edit/one.txt", oldString: "a", newString: "a" }, { workspace });
    expect(identical.isError).toBe(true);
    const emptyOld = await executeCoreTool("edit", { path: "edit/one.txt", oldString: "", newString: "x" }, { workspace });
    expect(emptyOld.isError).toBe(true);
    const escape = await executeCoreTool("edit", { path: "../outside.txt", oldString: "top", newString: "bottom" }, { workspace });
    expect(escape.isError).toBe(true);
    expect(readFileSync(outside, "utf8")).toBe("top secret\n");
  });
});

describe("glob tool", () => {
  test("finds files relative to the workspace, sorted and skipping ignored directories", async () => {
    const all = await executeCoreTool("glob", { pattern: "**/*.ts" }, { workspace });
    expect(all.isError).toBe(false);
    const files = all.output.split("\n");
    expect(files).toContain("src/a.ts");
    expect(files).toContain("src/b.ts");
    expect(files).toContain("src/nested/c.ts");
    expect(files).toContain("generated/deep/hello.ts");
    expect(files.some((f) => f.includes("node_modules"))).toBe(false);
    expect(files.some((f) => f.startsWith(".uncensoredcode"))).toBe(false);
    expect(files.some((f) => f.startsWith(".git"))).toBe(false);
    expect([...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(files);
  });

  test("supports the path option, no-match messages, and rejects escapes", async () => {
    const scoped = await executeCoreTool("glob", { pattern: "*.ts", path: "src" }, { workspace });
    expect(scoped.output.split("\n")).toEqual(["src/a.ts", "src/b.ts"]);
    const none = await executeCoreTool("glob", { pattern: "**/*.rs" }, { workspace });
    expect(none.isError).toBe(false);
    expect(none.output).toContain("No files matched");
    const nodeModules = await executeCoreTool("glob", { pattern: "**/*.js" }, { workspace });
    expect(nodeModules.output).toContain("No files matched");
    const traversal = await executeCoreTool("glob", { pattern: "../*.txt" }, { workspace });
    expect(traversal.isError).toBe(true);
    const absolute = await executeCoreTool("glob", { pattern: path.join(workspace, "*.txt") }, { workspace });
    expect(absolute.isError).toBe(true);
    const outsidePath = await executeCoreTool("glob", { pattern: "*", path: ".." }, { workspace });
    expect(outsidePath.isError).toBe(true);
    const notDir = await executeCoreTool("glob", { pattern: "*", path: "alpha.txt" }, { workspace });
    expect(notDir.isError).toBe(true);
    const missingDir = await executeCoreTool("glob", { pattern: "*", path: "does-not-exist" }, { workspace });
    expect(missingDir.isError).toBe(true);
  });
});

describe("grep tool", () => {
  test("finds regex matches with path:line:snippet and respects include and path filters", async () => {
    const todo = await executeCoreTool("grep", { pattern: "TODO" }, { workspace });
    expect(todo.isError).toBe(false);
    const lines = todo.output.split("\n");
    expect(lines).toContain("README.md:2: TODO explain");
    expect(lines).toContain("src/a.ts:2: const TODO = 'first';");
    expect(lines).toContain("src/nested/c.ts:2: const TODO = 'nested';");
    expect(lines.some((l) => l.includes("node_modules"))).toBe(false);
    expect(lines.some((l) => l.includes(".uncensoredcode"))).toBe(false);
    const withInclude = await executeCoreTool("grep", { pattern: "TODO", include: "*.ts" }, { workspace });
    const included = withInclude.output.split("\n");
    expect(included.every((l) => l.endsWith(".ts:2: " + included[0].split(":2: ")[1]) || l.includes(".ts:"))).toBe(true);
    expect(included.some((l) => l.startsWith("README.md"))).toBe(false);
    const scoped = await executeCoreTool("grep", { pattern: "TODO", path: "src/nested" }, { workspace });
    expect(scoped.output.trim()).toBe("src/nested/c.ts:2: const TODO = 'nested';");
    const file = await executeCoreTool("grep", { pattern: "const", path: "src/a.ts" }, { workspace });
    expect(file.output.split("\n").length).toBe(2);
    const none = await executeCoreTool("grep", { pattern: "zzz-not-there" }, { workspace });
    expect(none.isError).toBe(false);
    expect(none.output).toContain("No matches found");
  });

  test("grep and glob stop immediately when the run is cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const grep = await executeCoreTool("grep", { pattern: "TODO" }, { workspace, signal: controller.signal });
    expect(grep.isError).toBe(true);
    expect(grep.output).toContain("cancelled");
    const glob = await executeCoreTool("glob", { pattern: "**/*.ts" }, { workspace, signal: controller.signal });
    expect(glob.isError).toBe(true);
    expect(glob.output).toContain("cancelled");
  });

  test("skips binary files, caps at 200 matches, and reports invalid patterns", async () => {
    const binary = await executeCoreTool("grep", { pattern: "match", include: "*.bin" }, { workspace });
    expect(binary.output).toContain("No matches found");
    const capped = await executeCoreTool("grep", { pattern: "match line", include: "many.txt" }, { workspace });
    expect(capped.isError).toBe(false);
    expect(capped.output.split("\n").length).toBe(201);
    expect(capped.output).toContain("truncated at 200 matches");
    const invalid = await executeCoreTool("grep", { pattern: "([" }, { workspace });
    expect(invalid.isError).toBe(true);
    expect(invalid.output).toContain("Invalid regular expression");
    const escape = await executeCoreTool("grep", { pattern: "secret", path: ".." }, { workspace });
    expect(escape.isError).toBe(true);
  });
});

describe("bash tool", () => {
  const longCommand = process.platform === "win32" ? "Start-Sleep -Seconds 8" : "sleep 8";

  test("runs commands in the workspace and reports output and exit codes", async () => {
    const echo = await executeCoreTool("bash", { command: "echo hello-uncensoredcode" }, { workspace });
    expect(echo.isError).toBe(false);
    expect(echo.output).toContain("exit code: 0");
    expect(echo.output).toContain("hello-uncensoredcode");
    expect(echo.output).toContain("stdout:");
    const listing = await executeCoreTool("bash", { command: process.platform === "win32" ? "Get-ChildItem -Name" : "ls" }, { workspace });
    expect(listing.isError).toBe(false);
    expect(listing.output).toContain("alpha.txt");
    const failing = await executeCoreTool("bash", { command: "exit 3" }, { workspace });
    expect(failing.isError).toBe(true);
    expect(failing.output).toContain("exit code: 3");
    const stderr = await executeCoreTool(
      "bash",
      { command: process.platform === "win32" ? "[Console]::Error.WriteLine('oops')" : "echo oops 1>&2" },
      { workspace },
    );
    expect(stderr.isError).toBe(false);
    expect(stderr.output).toContain("stderr:");
    expect(stderr.output).toContain("oops");
    const missing = await executeCoreTool("bash", { command: "" }, { workspace });
    expect(missing.isError).toBe(true);
  });

  test("times out long commands and reports the timeout", async () => {
    const started = Date.now();
    const result = await executeCoreTool("bash", { command: longCommand, timeoutMs: 200 }, { workspace });
    const elapsed = Date.now() - started;
    expect(result.isError).toBe(true);
    expect(result.output).toContain("timed out after 200 ms");
    expect(elapsed).toBeLessThan(4000);
  });

  test("cancels running commands when the signal aborts", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    const started = Date.now();
    const result = await executeCoreTool("bash", { command: longCommand }, { workspace, signal: controller.signal });
    expect(result.isError).toBe(true);
    expect(result.output).toContain("cancelled");
    expect(Date.now() - started).toBeLessThan(4000);
  });
});

describe("summarizeToolCall", () => {
  test("produces short human summaries", () => {
    expect(summarizeToolCall("write", { path: "a.txt", content: "12345" }, "")).toBe("Write a.txt (5 bytes)");
    expect(summarizeToolCall("read", { path: "README.md" }, "")).toBe("Read README.md");
    expect(summarizeToolCall("edit", { path: "a.txt" }, "")).toBe("Edit a.txt");
    expect(summarizeToolCall("bash", { command: "bun test" }, "")).toBe("Run: bun test");
    expect(summarizeToolCall("glob", { pattern: "**/*.ts", path: "src" }, "")).toBe("Find files matching **/*.ts in src");
    expect(summarizeToolCall("grep", { pattern: "TODO" }, "")).toBe("Search for /TODO/");
    expect(summarizeToolCall("update_task", { taskId: "t1", status: "done" }, "")).toBe("Mark t1 as done");
    expect(summarizeToolCall("custom", { a: 1 }, "raw text")).toBe("raw text");
    expect(summarizeToolCall("write", undefined, "raw")).toBeUndefined();
  });
});
