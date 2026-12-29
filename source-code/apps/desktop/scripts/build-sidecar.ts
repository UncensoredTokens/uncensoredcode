import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { signWindowsFiles } from "../../../scripts/windows-sign.ts";

const root = path.resolve(import.meta.dir, "..", "..", "..");
const binaryDir = path.join(root, "apps", "desktop", "src-tauri", "binaries");

function hostTriple(): string {
  const fromEnv = process.env.TAURI_ENV_TARGET_TRIPLE?.trim() || process.env.TARGET?.trim();
  if (fromEnv) return fromEnv;
  const rustc = Bun.spawnSync(["rustc", "-vV"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (rustc.exitCode !== 0) {
    throw new Error("Could not determine the Rust host triple: install Rust or set TAURI_ENV_TARGET_TRIPLE.");
  }
  const output = rustc.stdout.toString();
  const host = /^host:\s*(\S+)/m.exec(output)?.[1];
  if (!host) throw new Error("rustc -vV did not report a host triple.");
  return host;
}

const triple = hostTriple();
const windows = triple.includes("windows");
const targetFile = path.join(binaryDir, `uncensoredcode-daemon-${triple}${windows ? ".exe" : ""}`);
const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version?: string };

mkdirSync(binaryDir, { recursive: true });
rmSync(targetFile, { force: true });
console.log(`Compiling desktop daemon sidecar for ${triple}...`);
const result = Bun.spawnSync(
  [process.execPath, "build", "--compile", path.join(root, "apps", "daemon", "src", "index.ts"), "--outfile", targetFile],
  { cwd: root, stdout: "inherit", stderr: "inherit" },
);
if (result.exitCode !== 0) throw new Error(`Failed to compile the desktop daemon sidecar (exit ${result.exitCode}).`);
if (windows) signWindowsFiles([targetFile]);
console.log(`Sidecar ready: ${targetFile} (v${manifest.version ?? "unknown"})`);
