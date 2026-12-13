#!/bin/sh
# MidSentence companion for this computer (Mac or Linux): fetches what it needs once, then starts it with a pairing code.
# Run with:  curl -fsSL https://midsentence.joncastillo.dev/install/companion.sh | sh
# Everything goes under ~/MidSentence (uv, the Python tool manager, under ~/.local/bin); no administrator rights. Running
# it again updates the app. Text only: Claude Code or Codex writes when signed in here, Whisper hears and Kokoro speaks
# on the processor; the moving face needs a rented GPU.
set -e
SITE=https://midsentence.joncastillo.dev
REPO=https://github.com/joncastillo/midsentence
ROOT="$HOME/MidSentence"
APP="$ROOT/app"
BIN="$ROOT/bin"
PATH="$BIN:$HOME/.local/bin:$PATH"
export PATH

# First (user, 2026-12-13): memory and disk for the text companion, the graphics card's free memory for the face, and
# whether Claude Code and Codex are signed in and answer (one short question each); when both answer, which writes.
# MS_CHECK_ONLY=1 stops after the checks.
echo "MidSentence companion: looking at this computer."
if [ "$(uname -s)" = Darwin ]; then
  RAM=$(( $(sysctl -n hw.memsize) / 1073741824 ))
else
  RAM=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1048576 ))
fi
mkdir -p "$HOME"
DISK=$(( $(df -Pk "$HOME" | awk 'NR==2 {print $4}') / 1048576 ))
echo "- memory $RAM GB, free disk $DISK GB"
BAD=""
[ "$RAM" -lt 8 ] && BAD="$BAD
  - it has $RAM GB of memory; the text companion needs at least 8 GB (Whisper and Kokoro run in it)"
[ "$DISK" -lt 8 ] && BAD="$BAD
  - $DISK GB free on disk; the companion needs about 8 GB (Python packages and the two speech models)"
if [ -n "$BAD" ]; then
  echo ""
  echo "This computer cannot run the companion:$BAD"
  echo "Nothing was installed. The site still works without a companion (its own models write, hear and speak)."
  exit 1
fi
if command -v nvidia-smi > /dev/null 2>&1; then
  ROW=$(nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader,nounits 2>/dev/null | head -1)
  if [ -n "$ROW" ]; then
    FREE=$(echo "$ROW" | awk -F', *' '{printf "%d", $3/1024}')
    echo "- graphics card $(echo "$ROW" | cut -d, -f1): $FREE GB free"
    if [ "$FREE" -ge 16 ]; then
      echo "  Enough for the moving face, but this installer does not set the face up yet: starting the text companion."
    else
      echo "  Not enough free for the moving face (about 16 GB): starting the text companion, which does not use the card."
    fi
  fi
else
  echo "- no NVIDIA graphics card found: the text companion, which runs on the processor"
fi

CHECK=$(mktemp -d)
ASK="Reply with the single word OK."
# Runs a command for at most 90 s (macOS has no timeout command); prints yes, no or timeout.
answers() {
  name=$1; shift
  ( cd "$CHECK" && "$@" < /dev/null > "$CHECK/$name.out" 2>&1 ) &
  pid=$!
  n=0
  while kill -0 "$pid" 2>/dev/null; do
    n=$((n + 1))
    if [ "$n" -gt 90 ]; then kill "$pid" 2>/dev/null; echo timeout; return; fi
    sleep 1
  done
  if wait "$pid" && grep -q OK "$CHECK/$name.out"; then echo yes; else echo no; fi
}
echo "- asking Claude Code and Codex one short question each (up to a minute and a half)"
CLAUDE=no; CODEX=no
command -v claude > /dev/null 2>&1 && CLAUDE=$(answers claude claude -p "$ASK" --output-format text) || CLAUDE=missing
command -v codex > /dev/null 2>&1 && CODEX=$(answers codex codex exec --skip-git-repo-check --ephemeral -s read-only --color never "$ASK") || CODEX=missing
rm -rf "$CHECK"
state() {
  case "$2" in
    missing) echo "  $1: not installed" ;;
    yes) echo "  $1: signed in and answering" ;;
    timeout) echo "  $1: installed, but did not answer within 90 s" ;;
    *) echo "  $1: installed, but not signed in or refused ($3)" ;;
  esac
}
state "Claude Code" "$CLAUDE" "run: claude, then /login"
state "Codex" "$CODEX" "run: codex login"
WRITER=auto
if [ "$CLAUDE" = yes ] && [ "$CODEX" = yes ]; then
  echo ""
  echo "Both answer. Which should write the questions, scores and the interviewer's lines here?"
  echo "  1  Claude Code"
  echo "  2  Codex"
  echo "  3  Both (the order is set on the site, Companion settings > Writers)"
  PICK=""
  while [ "$PICK" != 1 ] && [ "$PICK" != 2 ] && [ "$PICK" != 3 ]; do
    printf "Choose 1, 2 or 3: "
    read -r PICK < /dev/tty || PICK=3   # the script itself arrives on standard input
  done
  case "$PICK" in 1) WRITER=claude ;; 2) WRITER=codex ;; *) WRITER=auto ;; esac
elif [ "$CLAUDE" = yes ]; then WRITER=claude
elif [ "$CODEX" = yes ]; then WRITER=codex
else
  echo ""
  echo "Neither Claude Code nor Codex answers here, so this companion will only hear and speak; the site's other"
  echo "writers (stored API keys, then the free Llama) write. Sign one in and run this again to change that."
fi
if [ -n "${MS_CHECK_ONLY:-}" ]; then echo "Check only: would start the text companion, writer $WRITER."; exit 0; fi

echo ""
mkdir -p "$APP" "$BIN"
echo "Getting ready (the first time takes several minutes)."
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
exec uv run --project backend --no-dev python -m midsentence.companion --pair --text --writer "$WRITER" --site "$SITE" ${MS_COMPANION_ARGS:-}
