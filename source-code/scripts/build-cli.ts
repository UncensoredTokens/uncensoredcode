import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { version: string };
export const version = packageJson.version;
const installDir = path.join(root, "scripts", "install");

export function platformTag(platform = process.platform): string {
  if (platform === "win32" || platform === "windows") return "windows";
  if (platform === "darwin" || platform === "macos") return "macos";
  return "linux";
}

export function archTag(arch = process.arch): string {
  if (arch === "x64") return "x64";
  if (arch === "arm64") return "arm64";
  return arch;
}

function normalizePlatform(value: string): NodeJS.Platform {
  if (value === "windows") return "win32";
  if (value === "macos") return "darwin";
  return value as NodeJS.Platform;
}

function bunCompileTarget(platform: NodeJS.Platform, arch: string): string {
  const os = platform === "win32" ? "windows" : platform === "darwin" ? "darwin" : "linux";
  return `bun-${os}-${arch}`;
}

function optionValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const direct = process.argv.find((arg) => arg.startsWith(prefix));
  if (direct) return direct.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return undefined;
}

export interface CliBuildTarget {
  platform?: NodeJS.Platform;
  arch?: string;
  outDir?: string;
}

export function cliOutDir(target: CliBuildTarget = {}): string {
  const platform = target.platform ?? process.platform;
  const arch = target.arch ?? process.arch;
  const cross = platform !== process.platform || arch !== process.arch;
  return target.outDir ?? path.join(root, "dist", cross ? `cli-${platformTag(platform)}-${archTag(arch)}` : "cli");
}

function compile(entry: string, outfile: string, target: string, cross: boolean): void {
  const args = ["build", "--compile", path.join(root, entry), "--outfile", outfile];
  if (cross) args.push(`--target=${target}`);
  const result = Bun.spawnSync([process.execPath, ...args], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) throw new Error(`bun build --compile failed for ${entry} (exit ${result.exitCode})`);
}

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildCliFor(target: CliBuildTarget = {}): string {
  const platform = normalizePlatform(target.platform ? String(target.platform) : process.platform);
  const arch = target.arch ?? process.arch;
  const windows = platform === "win32";
  const ext = windows ? ".exe" : "";
  const outDir = cliOutDir({ platform, arch, outDir: target.outDir });
  const cross = platform !== process.platform || arch !== process.arch;
  const bunTarget = bunCompileTarget(platform, arch);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const daemonOut = path.join(outDir, `uncensoredcode-daemon${ext}`);
  const cliOut = path.join(outDir, `uncensoredcode${ext}`);
  console.log(`Compiling UncensoredCode CLI v${version} for ${platformTag(platform)}-${archTag(arch)}${cross ? ` (cross target ${bunTarget})` : ""}...`);
  compile("apps/daemon/src/index.ts", daemonOut, bunTarget, cross);
  compile("apps/cli/src/index.ts", cliOut, bunTarget, cross);

  if (windows) {
    writeFileSync(path.join(outDir, "uc.cmd"), '@echo off\r\n"%~dp0uncensoredcode.exe" %*\r\n', "utf8");
    copyFileSync(path.join(installDir, "install.ps1"), path.join(outDir, "install.ps1"));
    copyFileSync(path.join(installDir, "install.cmd"), path.join(outDir, "install.cmd"));
  } else {
    const launcher = path.join(outDir, "uc");
    writeFileSync(launcher, '#!/bin/sh\nexec "$(dirname "$0")/uncensoredcode" "$@"\n', "utf8");
    copyFileSync(path.join(installDir, "install.sh"), path.join(outDir, "install.sh"));
    if (process.platform !== "win32") {
      chmodSync(launcher, 0o755);
      chmodSync(cliOut, 0o755);
      chmodSync(daemonOut, 0o755);
      chmodSync(path.join(outDir, "install.sh"), 0o755);
    }
  }

  const readme = windows
    ? [
        `UncensoredCode CLI v${version} (${platformTag(platform)}-${archTag(arch)})`,
        "",
        "Install (no admin required):",
        "  1. Extract this archive to a folder.",
        "  2. Run install.cmd (or: powershell -ExecutionPolicy Bypass -File .\\install.ps1).",
        "  3. Open a new terminal and run: uncensoredcode",
        "",
        "Portable use without installing:",
        "  .\\uncensoredcode.exe",
        "",
        "The folder includes uncensoredcode.exe, the bundled uncensoredcode-daemon.exe,",
        "a uc.cmd alias, and install scripts (remove the folder from PATH and delete it to uninstall).",
        "",
      ].join("\r\n")
    : [
        `UncensoredCode CLI v${version} (${platformTag(platform)}-${archTag(arch)})`,
        "",
        "Install:",
        "  chmod +x install.sh && ./install.sh",
        "  # or choose a directory: ./install.sh --dir /usr/local/bin",
        "",
        "Portable use without installing:",
        "  ./uncensoredcode",
        "",
        "The folder includes uncensoredcode, the bundled uncensoredcode-daemon,",
        "a uc launcher, and install.sh.",
        "",
      ].join("\n");
  writeFileSync(path.join(outDir, "README.txt"), readme, "utf8");

  console.log(`CLI:    ${cliOut} (${formatBytes(statSync(cliOut).size)})`);
  console.log(`Daemon: ${daemonOut} (${formatBytes(statSync(daemonOut).size)})`);
  console.log(`Ready in ${outDir}`);
  return outDir;
}

export function buildCli(): void {
  buildCliFor();
}

if (import.meta.main) {
  const platform = optionValue("platform");
  const arch = optionValue("arch");
  const outDir = optionValue("out-dir");
  buildCliFor({
    ...(platform ? { platform: normalizePlatform(platform) } : {}),
    ...(arch ? { arch } : {}),
    ...(outDir ? { outDir: path.resolve(root, outDir) } : {}),
  });
}
