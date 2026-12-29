import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { archTag, version } from "./build-cli.ts";
import { writeSelfExtractingRun } from "./lib/run-packager.ts";

const root = path.resolve(import.meta.dir, "..");
const arch = process.argv.find((arg) => arg.startsWith("--arch="))?.slice("--arch=".length) ?? "x64";
if (process.platform !== "linux") {
  console.error("Desktop Linux .run packaging must run on Linux after `bun run --cwd apps/desktop tauri build --no-bundle`.");
  console.error("On Windows, use the GitHub Actions installer workflow (.github/workflows/installers.yml) or a Linux machine.");
  console.error("The cross-built Linux CLI .run installer can still be built on Windows with `bun run package:cli:linux-run`.");
  process.exit(1);
}

const triple = `x86_64-unknown-linux-gnu`;
const cargoTargetDir = process.env.CARGO_TARGET_DIR ? path.resolve(process.env.CARGO_TARGET_DIR) : path.join(root, "apps", "desktop", "src-tauri", "target");
const desktopCandidates = [
  process.env.UNCENSOREDCODE_DESKTOP_BIN,
  path.join(cargoTargetDir, "release", "uncensoredcode-desktop"),
  path.join(root, "apps", "desktop", "src-tauri", "target", "release", "uncensoredcode-desktop"),
].filter((value): value is string => Boolean(value));
const daemonCandidates = [
  process.env.UNCENSOREDCODE_DAEMON_SIDECAR,
  path.join(root, "apps", "desktop", "src-tauri", "binaries", `uncensoredcode-daemon-${triple}`),
  path.join(root, "apps", "desktop", "src-tauri", "binaries", "uncensoredcode-daemon"),
  path.join(cargoTargetDir, "release", "uncensoredcode-daemon"),
].filter((value): value is string => Boolean(value));

const desktopBin = desktopCandidates.find((candidate) => existsSync(candidate));
const daemonBin = daemonCandidates.find((candidate) => existsSync(candidate));
if (!desktopBin) {
  console.error("Desktop Linux binary not found. Build it first on Linux with:");
  console.error("  bun run --cwd apps/desktop tauri build --no-bundle");
  console.error(`Looked in:\n  ${desktopCandidates.join("\n  ")}`);
  process.exit(1);
}
if (!daemonBin) {
  console.error("Linux daemon sidecar not found. Build it first on Linux with `bun run build:sidecar`.");
  console.error(`Looked in:\n  ${daemonCandidates.join("\n  ")}`);
  process.exit(1);
}

const tag = `linux-${archTag(arch)}`;
const buildsDir = path.join(root, "builds");
const staging = path.join(root, "dist", `run-desktop-${tag}`);
const archive = path.join(root, "dist", `run-desktop-${tag}.tar.gz`);
const output = path.join(buildsDir, `UncensoredCode-${version}-${tag}.run`);
const iconSource = path.join(root, "apps", "desktop", "src-tauri", "icons", "128x128.png");

mkdirSync(buildsDir, { recursive: true });
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
copyFileSync(desktopBin, path.join(staging, "uncensoredcode-desktop"));
copyFileSync(daemonBin, path.join(staging, "uncensoredcode-daemon"));
if (existsSync(iconSource)) copyFileSync(iconSource, path.join(staging, "icon.png"));

const installScript = `#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
APP_DIR="\${UNCENSOREDCODE_APP_DIR:-$HOME/.local/opt/uncensoredcode}"
BIN_DIR="\${UNCENSOREDCODE_BIN_DIR:-$HOME/.local/bin}"
DATA_DIR="\${XDG_DATA_HOME:-$HOME/.local/share}"
APPS_DIR="$DATA_DIR/applications"
ICONS_DIR="$DATA_DIR/icons/hicolor/128x128/apps"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --app-dir)
      if [ "$#" -lt 2 ]; then echo "install.sh: --app-dir needs a path" >&2; exit 1; fi
      APP_DIR="$2"
      shift 2
      ;;
    --bin-dir)
      if [ "$#" -lt 2 ]; then echo "install.sh: --bin-dir needs a path" >&2; exit 1; fi
      BIN_DIR="$2"
      shift 2
      ;;
    --help|-h)
      echo "Usage: ./install.sh [--app-dir <folder>] [--bin-dir <folder>]"
      echo "Installs the UncensoredCode desktop app to $HOME/.local/opt/uncensoredcode"
      echo "and links uncensoredcode into $HOME/.local/bin, plus an application menu entry."
      exit 0
      ;;
    *)
      echo "install.sh: unknown option $1" >&2
      exit 1
      ;;
  esac
done

mkdir -p "$APP_DIR" "$BIN_DIR" "$APPS_DIR" "$ICONS_DIR"
cp "$SCRIPT_DIR/uncensoredcode-desktop" "$APP_DIR/uncensoredcode-desktop.tmp"
cp "$SCRIPT_DIR/uncensoredcode-daemon" "$APP_DIR/uncensoredcode-daemon.tmp"
mv -f "$APP_DIR/uncensoredcode-desktop.tmp" "$APP_DIR/uncensoredcode-desktop"
mv -f "$APP_DIR/uncensoredcode-daemon.tmp" "$APP_DIR/uncensoredcode-daemon"
chmod 755 "$APP_DIR/uncensoredcode-desktop" "$APP_DIR/uncensoredcode-daemon"
if [ -f "$SCRIPT_DIR/icon.png" ]; then
  cp "$SCRIPT_DIR/icon.png" "$ICONS_DIR/uncensoredcode.png"
fi
ln -sf "$APP_DIR/uncensoredcode-desktop" "$BIN_DIR/uncensoredcode"

cat > "$APPS_DIR/uncensoredcode.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=UncensoredCode
Comment=Free, open-source coding agent
Exec="$APP_DIR/uncensoredcode-desktop"
TryExec=$APP_DIR/uncensoredcode-desktop
Icon=uncensoredcode
Terminal=false
Categories=Development;IDE;
StartupNotify=true
EOF

cat > "$APP_DIR/uninstall.sh" <<EOF
#!/bin/sh
set -eu
rm -f "$BIN_DIR/uncensoredcode" "$APPS_DIR/uncensoredcode.desktop" "$ICONS_DIR/uncensoredcode.png"
rm -rf "\${UNCENSOREDCODE_APP_DIR:-$APP_DIR}"
echo "UncensoredCode has been removed. Your sessions in ~/.uncensoredcode were kept."
EOF
chmod 755 "$APP_DIR/uninstall.sh"

echo "Installed UncensoredCode desktop to $APP_DIR"
echo "Launcher: $BIN_DIR/uncensoredcode (also available in your application menu)"
echo "Uninstall: $APP_DIR/uninstall.sh"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Add $BIN_DIR to your PATH to run 'uncensoredcode' from a terminal." ;;
esac
`;
writeFileSync(path.join(staging, "install.sh"), installScript, "utf8");
chmodSync(path.join(staging, "install.sh"), 0o755);
writeFileSync(
  path.join(staging, "README.txt"),
  [
    `UncensoredCode Desktop v${version} (${tag})`,
    "",
    "Install:",
    "  chmod +x UncensoredCode-" + version + "-" + tag + ".run",
    "  ./UncensoredCode-" + version + "-" + tag + ".run",
    "",
    "Options:",
    "  --app-dir <folder>   install location (default: ~/.local/opt/uncensoredcode)",
    "  --bin-dir <folder>   launcher folder (default: ~/.local/bin)",
    "",
  ].join("\n"),
  "utf8",
);

writeSelfExtractingRun({
  stagingDir: staging,
  archivePath: archive,
  outputPath: output,
  displayName: `UncensoredCode Desktop ${version} for ${tag}`,
});
rmSync(staging, { recursive: true, force: true });
rmSync(archive, { force: true });
console.log(`Built Linux desktop .run installer: ${output} (${(readFileSync(output).byteLength / (1024 * 1024)).toFixed(1)} MB)`);
