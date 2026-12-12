#!/bin/sh
# MidSentence companion for this computer (Mac or Linux): fetches what it needs once, then starts it with a pairing code.
# Run with:  curl -fsSL https://midsentence.joncastillo.dev/install/companion.sh | sh
# Everything goes under ~/MidSentence (uv, the Python tool manager, under ~/.local/bin); no administrator rights. Running
# it again updates the app. Text only: Claude Code writes when it is installed and signed in here, Whisper hears and
# Kokoro speaks on the processor; the moving face needs a rented GPU.
set -e
SITE=https://midsentence.joncastillo.dev
REPO=https://github.com/joncastillo/midsentence
ROOT="$HOME/MidSentence"
APP="$ROOT/app"
BIN="$ROOT/bin"
mkdir -p "$APP" "$BIN"
PATH="$BIN:$HOME/.local/bin:$PATH"
export PATH

echo "MidSentence companion: getting ready (the first time takes several minutes)."
if ! command -v uv > /dev/null 2>&1; then
  echo "- installing uv (Python tools)"
  curl -LsSf https://astral.sh/uv/install.sh | sh > /dev/null
fi
if ! command -v cloudflared > /dev/null 2>&1; then
  echo "- downloading cloudflared (the connection to the site)"
  case "$(uname -m)" in
    x86_64|amd64) A=amd64 ;;
    arm64|aarch64) A=arm64 ;;
    *) echo "This processor ($(uname -m)) is not supported."; exit 1 ;;
  esac
  U=https://github.com/cloudflare/cloudflared/releases/latest/download
  if [ "$(uname -s)" = Darwin ]; then
    curl -fsSL "$U/cloudflared-darwin-$A.tgz" | tar -xz -C "$BIN"
  else
    curl -fsSL -o "$BIN/cloudflared" "$U/cloudflared-linux-$A"
  fi
  chmod +x "$BIN/cloudflared"
fi
echo "- downloading the companion"
curl -fsSL "$REPO/archive/refs/heads/main.tar.gz" | tar -xz --strip-components=1 -C "$APP"
echo "- setting up Python and its packages"
uv sync --project "$APP/backend" --no-dev --quiet

echo ""
echo "Starting. Open $SITE on this computer and sign in: the page connects to it by itself."
echo "On another device, enter the pairing code printed below under (+) in the header. Ctrl+C stops it."
cd "$APP"
# shellcheck disable=SC2086
exec uv run --project backend --no-dev python -m midsentence.companion --pair --text --site "$SITE" ${MS_COMPANION_ARGS:-}
