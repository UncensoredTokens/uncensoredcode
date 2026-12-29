import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { windowsSigningConfigured } from "../../../scripts/windows-sign.ts";

const appDir = path.resolve(import.meta.dir, "..");
const root = path.resolve(appDir, "..", "..");

function run(args: string[], env?: Record<string, string | undefined>): void {
  const result = Bun.spawnSync(args, { cwd: appDir, env: env ?? process.env, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")} failed with exit code ${result.exitCode}`);
}

function resolveCargoTargetDir(): string | undefined {
  if (process.env.CARGO_TARGET_DIR) return process.env.CARGO_TARGET_DIR;
  if (process.platform !== "win32") return undefined;
  const targetDir = path.join(appDir, "src-tauri", "target");
  if (!targetDir.includes(" ")) return undefined;
  mkdirSync(targetDir, { recursive: true });
  const script = `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${targetDir.replace(/'/g, "''")}').ShortPath`;
  const short = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  if (short.status !== 0) return undefined;
  const resolved = short.stdout.trim();
  return resolved && !resolved.includes(" ") ? resolved : undefined;
}

function copyWindowsInstaller(targetRoot: string): void {
  const nsisDir = path.join(targetRoot, "release", "bundle", "nsis");
  if (!existsSync(nsisDir)) return;
  const installer = readdirSync(nsisDir)
    .filter((name) => /^UncensoredCode_.*_x64-setup\.exe$/.test(name))
    .sort()
    .at(-1);
  if (!installer) return;
  const outDir = path.join(root, "builds");
  mkdirSync(outDir, { recursive: true });
  const destination = path.join(outDir, installer);
  copyFileSync(path.join(nsisDir, installer), destination);
  console.log(`Windows installer copied to ${destination}`);
}

run([process.execPath, "run", "build:sidecar"]);

const cargoTargetDir = resolveCargoTargetDir();
const buildEnv = cargoTargetDir ? { ...process.env, CARGO_TARGET_DIR: cargoTargetDir } : process.env;
if (cargoTargetDir && !process.env.CARGO_TARGET_DIR) {
  console.log(`Using space-free CARGO_TARGET_DIR for GNU windres: ${cargoTargetDir}`);
}

const tauriArgs = [process.execPath, "x", "tauri", "build"];
if (process.platform === "win32" && windowsSigningConfigured()) {
  const signCommand = {
    cmd: process.execPath,
    args: [path.join(root, "scripts", "windows-sign.ts"), "%1"],
  };
  tauriArgs.push("--config", JSON.stringify({ bundle: { windows: { signCommand } } }));
}
run(tauriArgs, buildEnv);
if (process.platform === "win32") {
  copyWindowsInstaller(cargoTargetDir ? path.resolve(cargoTargetDir) : path.join(appDir, "src-tauri", "target"));
}
