import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { archTag, buildCliFor, platformTag, version } from "./build-cli.ts";
import { signWindowsFiles } from "./windows-sign.ts";

const root = path.resolve(import.meta.dir, "..");
const releaseDir = path.join(root, "builds");
const gitTar = "C:\\Program Files\\Git\\usr\\bin\\tar.exe";

function run(command: string, args: string[], cwd = root, preferGitTar = false): void {
  const env = { ...process.env };
  if (preferGitTar && process.platform === "win32" && existsSync(gitTar)) {
    env.PATH = `${path.dirname(gitTar)};${env.PATH ?? ""}`;
    env.Path = env.PATH;
  }
  const result = Bun.spawnSync([command, ...args], { cwd, env, stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command} failed with exit code ${result.exitCode}`);
}

function optionValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const direct = process.argv.find((arg) => arg.startsWith(prefix));
  if (direct) return direct.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return undefined;
}

function normalizePlatform(value: string): NodeJS.Platform {
  if (value === "windows") return "win32";
  if (value === "macos") return "darwin";
  return value as NodeJS.Platform;
}

function safeRemoveDir(dir: string): void {
  if (!existsSync(dir)) return;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    return;
  } catch {
    if (process.platform === "win32") {
      Bun.spawnSync(["powershell.exe", "-NoProfile", "-Command", `Remove-Item -LiteralPath '${dir.replace(/'/g, "''")}' -Recurse -Force -ErrorAction SilentlyContinue`], {
        stdout: "ignore",
        stderr: "ignore",
      });
    }
  }
}

export function packageCliFor(platform: NodeJS.Platform, arch: string): string {
  const windows = platform === "win32";
  const tag = `${platformTag(platform)}-${archTag(arch)}`;
  const baseName = `uncensoredcode-cli-v${version}-${tag}`;
  const sourceDir = buildCliFor({ platform, arch });
  mkdirSync(releaseDir, { recursive: true });
  safeRemoveDir(path.join(releaseDir, baseName));

  if (windows) {
    signWindowsFiles([path.join(sourceDir, "uncensoredcode.exe"), path.join(sourceDir, "uncensoredcode-daemon.exe")]);
    const staging = path.join(releaseDir, baseName);
    mkdirSync(staging, { recursive: true });
    for (const entry of ["uncensoredcode.exe", "uncensoredcode-daemon.exe", "uc.cmd", "install.ps1", "install.cmd", "README.txt"]) {
      copyFileSync(path.join(sourceDir, entry), path.join(staging, entry));
    }
    const archive = path.join(releaseDir, `${baseName}.zip`);
    rmSync(archive, { force: true });
    run("tar.exe", ["-a", "-c", "-f", `${baseName}.zip`, "-C", ".", baseName], releaseDir);
    safeRemoveDir(staging);
    console.log(`Packaged ${archive}`);
    return archive;
  }

  const staging = path.join(releaseDir, baseName);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  for (const entry of ["uncensoredcode", "uncensoredcode-daemon", "uc", "install.sh", "README.txt"]) {
    const dest = path.join(staging, entry);
    copyFileSync(path.join(sourceDir, entry), dest);
    if (process.platform !== "win32") chmodSync(dest, 0o755);
  }
  const archive = path.join(releaseDir, `${baseName}.tar.gz`);
  rmSync(archive, { force: true });
  const tar = process.platform === "win32" && existsSync(gitTar) ? gitTar : "tar";
  run(tar, ["-czf", `${baseName}.tar.gz`, "--mode=0755", "-C", baseName, "."], releaseDir, true);
  safeRemoveDir(staging);
  console.log(`Packaged ${archive}`);
  return archive;
}

export function packageCli(): string {
  const platformOption = optionValue("platform");
  const arch = optionValue("arch") ?? process.arch;
  const platform = platformOption ? normalizePlatform(platformOption) : process.platform;
  return packageCliFor(platform, arch);
}

if (import.meta.main) packageCli();
