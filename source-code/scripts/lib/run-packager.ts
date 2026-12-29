import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const payloadMarker = "__UNCENSOREDCODE_PAYLOAD__";
const gitTar = "C:\\Program Files\\Git\\usr\\bin\\tar.exe";

export function tarBinary(): string {
  return process.platform === "win32" && existsSync(gitTar) ? gitTar : "tar";
}

export function createTarGz(stagingDir: string, archivePath: string): void {
  const cwd = path.dirname(stagingDir);
  const env = { ...process.env };
  if (process.platform === "win32" && existsSync(gitTar)) {
    env.PATH = `${path.dirname(gitTar)};${env.PATH ?? ""}`;
    env.Path = env.PATH;
  }
  const stagingName = path.basename(stagingDir);
  const archiveName = path.basename(archivePath);
  const result = Bun.spawnSync([tarBinary(), "-czf", archiveName, "--mode=0755", "-C", stagingName, "."], {
    cwd,
    env,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) throw new Error(`tar failed with exit code ${result.exitCode}`);
}

function headerScript(displayName: string): string {
  return `#!/bin/sh
# ${displayName} - self-extracting installer
set -eu
SELF="$0"
MARKER="${payloadMarker}"
PAYLOAD_LINE=$(awk -v marker="$MARKER" '$0 == marker { print NR + 1; exit }' "$SELF")
if [ -z "$PAYLOAD_LINE" ]; then
  echo "Installer payload is missing or corrupted." >&2
  exit 1
fi
TMP_DIR=$(mktemp -d "\${TMPDIR:-/tmp}/uncensoredcode-install.XXXXXX")
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT HUP INT TERM
tail -n +"$PAYLOAD_LINE" "$SELF" | tar -xzf - -C "$TMP_DIR"
chmod +x "$TMP_DIR"/*.sh 2>/dev/null || true
chmod +x "$TMP_DIR/uncensoredcode" "$TMP_DIR/uncensoredcode-daemon" "$TMP_DIR/uncensoredcode-desktop" 2>/dev/null || true
set +e
"$TMP_DIR/install.sh" "$@"
STATUS=$?
set -e
exit "$STATUS"
${payloadMarker}
`;
}

/**
 * Assemble a self-extracting Linux `.run` installer: a POSIX shell header followed by
 * a gzip-compressed tar payload. Can be assembled on Windows for cross-built Linux artifacts.
 */
export function writeSelfExtractingRun(options: { stagingDir: string; archivePath: string; outputPath: string; displayName: string }): void {
  createTarGz(options.stagingDir, options.archivePath);
  const header = Buffer.from(headerScript(options.displayName), "utf8");
  const payload = readFileSync(options.archivePath);
  writeFileSync(options.outputPath, Buffer.concat([header, payload]));
  if (process.platform !== "win32") chmodSync(options.outputPath, 0o755);
}
