#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
INSTALL_DIR="${UNCENSOREDCODE_INSTALL_DIR:-$HOME/.local/bin}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dir)
      if [ "$#" -lt 2 ]; then
        echo "install.sh: --dir needs a path" >&2
        exit 1
      fi
      INSTALL_DIR="$2"
      shift 2
      ;;
    --help|-h)
      echo "Usage: ./install.sh [--dir <folder>]"
      echo "Installs uncensoredcode and its bundled daemon. Default: \$HOME/.local/bin"
      exit 0
      ;;
    *)
      echo "install.sh: unknown option $1" >&2
      exit 1
      ;;
  esac
done

for file in uncensoredcode uncensoredcode-daemon; do
  if [ ! -f "$SCRIPT_DIR/$file" ]; then
    echo "install.sh: missing $file next to this script. Run it from the extracted release folder." >&2
    exit 1
  fi
done

mkdir -p "$INSTALL_DIR"
cli_tmp="$INSTALL_DIR/.uncensoredcode.tmp.$$"
daemon_tmp="$INSTALL_DIR/.uncensoredcode-daemon.tmp.$$"
trap 'rm -f "$cli_tmp" "$daemon_tmp"' EXIT HUP INT TERM
cp "$SCRIPT_DIR/uncensoredcode" "$cli_tmp"
cp "$SCRIPT_DIR/uncensoredcode-daemon" "$daemon_tmp"
chmod 755 "$cli_tmp" "$daemon_tmp"
mv -f "$cli_tmp" "$INSTALL_DIR/uncensoredcode"
mv -f "$daemon_tmp" "$INSTALL_DIR/uncensoredcode-daemon"
ln -sf uncensoredcode "$INSTALL_DIR/uc"
trap - EXIT HUP INT TERM

echo "Installed UncensoredCode to $INSTALL_DIR"
"$INSTALL_DIR/uncensoredcode" --version
case ":$PATH:" in
  *":$INSTALL_DIR:"*) ;;
  *)
    echo ""
    echo "Add this folder to your PATH if it is not there yet:"
    echo "  export PATH=\"$INSTALL_DIR:\$PATH\""
    ;;
esac
echo "Run 'uncensoredcode' to start, or 'uc' for short."
