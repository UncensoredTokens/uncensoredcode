import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

type SigningMode =
  | { kind: "artifact"; endpoint: string; account: string; profile: string; description: string; tool: string }
  | { kind: "thumbprint"; thumbprint: string; timestampUrl: string }
  | { kind: "pfx"; pfx: string; password: string; timestampUrl: string };

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function runTool(command: string, args: string[]): void {
  const result = Bun.spawnSync([command, ...args], { stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command} failed with exit code ${result.exitCode}`);
}

function resolveMode(): SigningMode | null {
  const endpoint = env("AZURE_ARTIFACT_SIGNING_ENDPOINT");
  const account = env("AZURE_ARTIFACT_SIGNING_ACCOUNT");
  const profile = env("AZURE_ARTIFACT_SIGNING_PROFILE");
  const artifactParts = [endpoint, account, profile].filter(Boolean).length;
  if (artifactParts > 0) {
    if (!endpoint || !account || !profile) {
      throw new Error(
        "Incomplete Azure Artifact Signing configuration: set AZURE_ARTIFACT_SIGNING_ENDPOINT, AZURE_ARTIFACT_SIGNING_ACCOUNT, and AZURE_ARTIFACT_SIGNING_PROFILE.",
      );
    }
    return {
      kind: "artifact",
      endpoint,
      account,
      profile,
      description: env("WINDOWS_SIGN_DESCRIPTION") ?? "UncensoredCode",
      tool: env("ARTIFACT_SIGNING_CLI") ?? "artifact-signing-cli",
    };
  }

  const thumbprint = env("WINDOWS_CERTIFICATE_THUMBPRINT");
  if (thumbprint) {
    return {
      kind: "thumbprint",
      thumbprint,
      timestampUrl: env("WINDOWS_TIMESTAMP_URL") ?? "http://timestamp.digicert.com",
    };
  }

  const pfx = env("WINDOWS_CERTIFICATE_PFX");
  if (pfx) {
    if (!existsSync(pfx)) throw new Error(`WINDOWS_CERTIFICATE_PFX does not exist: ${pfx}`);
    return {
      kind: "pfx",
      pfx,
      password: process.env.WINDOWS_CERTIFICATE_PASSWORD ?? "",
      timestampUrl: env("WINDOWS_TIMESTAMP_URL") ?? "http://timestamp.digicert.com",
    };
  }

  return null;
}

function findSigntool(): string {
  const override = env("WINDOWS_SIGNTOOL");
  if (override) {
    if (!existsSync(override)) throw new Error(`WINDOWS_SIGNTOOL does not exist: ${override}`);
    return override;
  }
  if (process.platform !== "win32") {
    throw new Error("signtool.exe is only available on Windows. Use Azure Artifact Signing or run this step on Windows.");
  }
  const where = Bun.spawnSync(["where", "signtool.exe"], { stdout: "pipe", stderr: "ignore" });
  if (where.exitCode === 0) {
    const found = where.stdout
      .toString()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && existsSync(line));
    if (found) return found;
  }
  const kits = path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  if (existsSync(kits)) {
    const versions = readdirSync(kits)
      .filter((version) => existsSync(path.join(kits, version, "x64", "signtool.exe")))
      .sort()
      .reverse();
    if (versions[0]) return path.join(kits, versions[0], "x64", "signtool.exe");
  }
  throw new Error("signtool.exe was not found. Install the Windows SDK or set WINDOWS_SIGNTOOL.");
}

function verifySignature(file: string): void {
  if (process.platform !== "win32") return;
  const escaped = path.resolve(file).replace(/'/g, "''");
  const command = [
    `$signature = Get-AuthenticodeSignature -LiteralPath '${escaped}'`,
    `if ($signature.Status -ne 'Valid') { Write-Error "Invalid Authenticode signature: $($signature.Status)"; exit 1 }`,
    `if (-not $signature.TimeStamperCertificate) { Write-Error 'Authenticode signature is not timestamped'; exit 1 }`,
    `Write-Output "Verified signature: $($signature.SignerCertificate.Subject) [$($signature.Status)]"`,
  ].join("; ");
  runTool("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command]);
}

export function windowsSigningConfigured(): boolean {
  return Boolean(
    env("AZURE_ARTIFACT_SIGNING_ENDPOINT") ||
      env("AZURE_ARTIFACT_SIGNING_ACCOUNT") ||
      env("AZURE_ARTIFACT_SIGNING_PROFILE") ||
      env("WINDOWS_CERTIFICATE_THUMBPRINT") ||
      env("WINDOWS_CERTIFICATE_PFX"),
  );
}

export function signWindowsFiles(files: string[], options: { required?: boolean } = {}): boolean {
  const targets = files.map((file) => path.resolve(file));
  for (const file of targets) {
    if (!existsSync(file)) throw new Error(`Cannot sign missing file: ${file}`);
  }
  const required = options.required || env("WINDOWS_SIGN_REQUIRED") === "1";
  const mode = resolveMode();
  if (!mode) {
    const message = "No Windows signing credentials configured; skipping Authenticode signing.";
    if (required) {
      throw new Error(
        `${message} Set Azure Artifact Signing credentials, WINDOWS_CERTIFICATE_THUMBPRINT, or WINDOWS_CERTIFICATE_PFX before producing a production build.`,
      );
    }
    console.warn(`[windows-sign] ${message}`);
    return false;
  }

  if (mode.kind === "artifact") {
    for (const file of targets) {
      console.log(`[windows-sign] Signing with Azure Artifact Signing: ${file}`);
      runTool(mode.tool, ["-e", mode.endpoint, "-a", mode.account, "-c", mode.profile, "-d", mode.description, file]);
    }
  } else {
    const signtool = findSigntool();
    for (const file of targets) {
      console.log(`[windows-sign] Signing with signtool: ${file}`);
      const args =
        mode.kind === "pfx"
          ? ["sign", "/fd", "sha256", "/tr", mode.timestampUrl, "/td", "sha256", "/f", mode.pfx, "/p", mode.password, file]
          : ["sign", "/fd", "sha256", "/tr", mode.timestampUrl, "/td", "sha256", "/sha1", mode.thumbprint, file];
      runTool(signtool, args);
    }
  }

  for (const file of targets) verifySignature(file);
  return true;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const required = args.includes("--required");
  const files = args.filter((arg) => !arg.startsWith("--"));
  if (files.length === 0) {
    console.error("Usage: bun scripts/windows-sign.ts [--required] <file> [...]");
    process.exit(1);
  }
  try {
    signWindowsFiles(files, { required });
  } catch (error) {
    console.error(`[windows-sign] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
