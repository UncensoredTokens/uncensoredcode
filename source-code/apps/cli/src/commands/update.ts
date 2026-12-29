import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { UNCENSOREDCODE_VERSION, type UpdateAsset, type UpdateCheckResponse } from "@uncensoredcode/protocol";
import { flagBool, parseArgs } from "../args.ts";

const REPO = "UncensoredTokens/uncensoredcode";
const ASSET_PATTERN = /\.(exe|zip|tar\.gz|run)$/i;

export const UPDATE_HELP = `uncensoredcode update — check for and install a newer CLI release

Usage:
  uncensoredcode update [--check]

Options:
  --check    Only check GitHub Releases and print status without installing
  --help     Show this help
`;

function compareVersions(left: string, right: string): number {
  const parse = (raw: string) => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(raw.trim().replace(/^v/i, ""));
    return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? "" } : null;
  };
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre.localeCompare(b.pre);
}

async function fetchLatestRelease(): Promise<UpdateCheckResponse> {
  const currentVersion = UNCENSOREDCODE_VERSION;
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": `uncensoredcode/${currentVersion}` },
    });
    if (!response.ok) {
      return {
        currentVersion,
        available: false,
        checkedAt,
        error: response.status === 404 ? "No public release found yet." : `Update check returned HTTP ${response.status}.`,
        assets: [],
      };
    }
    const data = (await response.json()) as {
      tag_name?: unknown;
      html_url?: unknown;
      assets?: Array<{ name?: unknown; browser_download_url?: unknown; size?: unknown }>;
    };
    const latestVersion = typeof data.tag_name === "string" ? data.tag_name.trim().replace(/^v/i, "") : undefined;
    const assets: UpdateAsset[] = Array.isArray(data.assets)
      ? data.assets
          .filter(
            (a): a is { name: string; browser_download_url: string; size?: number } =>
              typeof a?.name === "string" && typeof a?.browser_download_url === "string" && ASSET_PATTERN.test(a.name),
          )
          .map((a) => ({ name: a.name, url: a.browser_download_url, size: typeof a.size === "number" ? a.size : 0 }))
      : [];
    return {
      currentVersion,
      ...(latestVersion ? { latestVersion } : {}),
      ...(typeof data.html_url === "string" ? { releaseUrl: data.html_url } : {}),
      available: Boolean(latestVersion && compareVersions(latestVersion, currentVersion) > 0),
      checkedAt,
      assets,
    };
  } catch (err) {
    return {
      currentVersion,
      available: false,
      checkedAt,
      error: err instanceof Error ? err.message : String(err),
      assets: [],
    };
  }
}

function findFileRecursive(dir: string, filename: string): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findFileRecursive(full, filename);
      if (nested) return nested;
    } else if (entry.name.toLowerCase() === filename.toLowerCase()) {
      return full;
    }
  }
  return undefined;
}

export async function updateCommand(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv, {
    boolean: ["help", "check"],
    value: [],
    alias: { h: "help" },
  });
  if (flagBool(parsed.flags, "help")) {
    process.stdout.write(UPDATE_HELP);
    return 0;
  }
  if (parsed.unknown.length > 0) {
    process.stderr.write(`uncensoredcode update: unknown option ${parsed.unknown[0]}. Try \`uncensoredcode update --help\`.\n`);
    return 1;
  }

  const checkOnly = flagBool(parsed.flags, "check");
  const result = await fetchLatestRelease();
  if (!result.available) {
    if (result.error) {
      process.stdout.write(`UncensoredCode v${result.currentVersion}: ${result.error}\n`);
    } else {
      process.stdout.write(`UncensoredCode v${result.currentVersion} is up to date.\n`);
    }
    return 0;
  }

  const latest = result.latestVersion ?? "latest";
  process.stdout.write(`Update available: v${result.currentVersion} -> v${latest}\n`);
  if (result.releaseUrl) {
    process.stdout.write(`Release: ${result.releaseUrl}\n`);
  }
  if (checkOnly) return 0;

  const isWin = process.platform === "win32";
  const isLinux = process.platform === "linux";
  const asset = isWin
    ? result.assets.find((a) => /cli-.*windows-x64\.zip$/i.test(a.name))
    : isLinux
      ? result.assets.find((a) => /CLI-.*linux-x64\.run$/i.test(a.name))
      : undefined;

  if (!asset) {
    process.stdout.write(`Download the latest release manually from ${result.releaseUrl ?? `https://github.com/${REPO}/releases`}.\n`);
    return 0;
  }

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "uncensoredcode-update-"));
  const downloadPath = path.join(tempDir, asset.name);
  try {
    process.stdout.write(`Downloading ${asset.name}...\n`);
    const response = await fetch(asset.url, { headers: { "User-Agent": `uncensoredcode/${result.currentVersion}` } });
    if (!response.ok) {
      process.stderr.write(`Download failed (HTTP ${response.status}).\n`);
      return 1;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    await Bun.write(downloadPath, bytes);

    if (isLinux) {
      chmodSync(downloadPath, 0o755);
      const run = spawnSync(downloadPath, [], { stdio: "inherit" });
      return run.status ?? 1;
    }

    const extractDir = path.join(tempDir, "extracted");
    mkdirSync(extractDir, { recursive: true });
    const expand = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${downloadPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`],
      { stdio: "inherit" },
    );
    if (expand.status !== 0) return expand.status ?? 1;

    const installer = findFileRecursive(extractDir, "install.ps1");
    if (!installer || !existsSync(installer)) {
      process.stderr.write("Downloaded archive did not contain install.ps1.\n");
      return 1;
    }
    const run = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", installer], { stdio: "inherit" });
    return run.status ?? 1;
  } finally {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}
