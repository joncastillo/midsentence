#!/bin/bash
# Sets up the MidSentence companion on a rented machine: the same program the owner runs on a PC (backend/midsentence/companion.py),
# started with --replies none. It gives her a voice (Kokoro) and a moving face (SoulX-FlashHead) and nothing else: no language
# model and no model key is on this machine. Her lines are written by the site and arrive here as text to say.
#   companion (127.0.0.1:8766) <- its second door (127.0.0.1:8001) <- cloudflared (a throwaway tunnel of its own, dials out;
#   the companion starts it and tells the site its address with MS_REPORT_KEY). Needs MS_SITE and MS_REPORT_KEY in the environment. Progress is one line in $DIR/stage (hosted_agent.sh reports it):
#   installing | downloading models | loading the face | ready | failed: <what>
set -u
DIR=/root/midsentence; APP=/root/app; FH=/root/SoulX-FlashHead; V=/root/fh-venv
say() { echo "$1" > "$DIR/stage"; echo "== $1 ($(date -u +%H:%M:%S))"; }
fail() { say "failed: $1"; exit 1; }
[ -n "${MS_REPORT_KEY:-}" ] || fail "no report key"
say "installing"
export PATH="$HOME/.local/bin:$PATH" UV_HTTP_TIMEOUT=300
try() { for i in 1 2 3 4 5; do "$@" && return 0; sleep 10; done; return 1; }   # package servers time out on slow hosts (seen 2026-12-11)
command -v uv > /dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh || fail "uv"
command -v cloudflared > /dev/null || { curl -fsSL -o /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared; } || fail "cloudflared"
# The companion itself: the public repository, at the revision the site names when it has one.
[ -d "$APP" ] || try git clone -q https://github.com/joncastillo/midsentence.git "$APP" || fail "clone of the app"
cd "$APP" && { [ -z "${MS_REVISION:-}" ] || git checkout -q "$MS_REVISION" || fail "revision $MS_REVISION"; }
# Three things at once (user, 2026-12-12: the set-up took too long): the app's packages, the face's packages and weights
# below, and the duplex model's install and download (remote/duplex.sh; it loads only once her face holds its memory).
# The companion adopts that run (duplex_live.DuplexRunner.adopt) instead of starting another.
try uv sync --project backend --no-dev > "$DIR/app_sync.log" 2>&1 &
SYNC=$!
read -r SIZE CARD < <(uv run --no-project --python 3.12 python "$APP/backend/midsentence/duplex.py" auto "${MS_DUPLEX:-}" 2> /dev/null)
if [ -n "${SIZE:-}" ] && [ "$SIZE" != none ]; then
  mkdir -p "$DIR/duplex"; rm -f "$DIR/duplex/go"
  setsid nohup bash "$APP/remote/duplex.sh" "$SIZE" "$CARD" > "$DIR/duplex/duplex.log" 2>&1 < /dev/null &
  echo "$! $SIZE" > "$DIR/duplex/pid"
  echo "== duplex: $SIZE on a $CARD GB card, setting up beside the face"
fi
# Her face: SoulX-FlashHead at the revision tested on the PC, in its own Python 3.10 environment (as remote/face.sh).
[ -d "$FH" ] || try git clone -q https://github.com/Soul-AILab/SoulX-FlashHead.git "$FH" || fail "clone of the face model"
cd "$FH" && git checkout -q 8ca0f753181ec972eb6eff8455638f0878a74317 || fail "checkout"
[ -d "$V" ] || uv venv --python 3.10 "$V" || fail "venv"
PY="$V/bin/python"
try uv pip install --python "$PY" torch==2.7.1 torchvision==0.22.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu128 || fail "torch"
# mediapipe 0.10.9 is no longer published, the nccl pin contradicts torch 2.7.1, and the newest xfuser needs a newer torch.
grep -v -i -E "^(gradio|flask|nvidia-nccl|# )" requirements.txt | sed -e "s/^mediapipe==.*/mediapipe>=0.10.9/" -e "s/^xfuser.*/xfuser==0.4.3/" > /tmp/fh-req.txt
try uv pip install --python "$PY" -r /tmp/fh-req.txt websockets "huggingface_hub[cli]" || fail "requirements"
say "downloading models"
# About 8.5 GB, many streams at once. The site measures this download: a machine that is too slow is destroyed.
export HF_XET_HIGH_PERFORMANCE=1
try "$V/bin/hf" download Soul-AILab/SoulX-FlashHead-1_3B --include "Model_Lite/*" "VAE_LTX/*" --local-dir models/SoulX-FlashHead-1_3B --max-workers 16 > "$DIR/face_download.log" 2>&1 &
A=$!
try "$V/bin/hf" download facebook/wav2vec2-base-960h --local-dir models/wav2vec2-base-960h --max-workers 16 > "$DIR/face_download2.log" 2>&1 &
B=$!
wait $A || fail "weights"; wait $B || fail "wav2vec"
wait $SYNC || fail "the app's packages (app_sync.log)"
# Where the app finds her face model and her portrait. The owner's own face (Interviewer tab), when the site has one, wins.
mkdir -p "$APP/data/avatar" "$APP/config"
printf 'avatar:\n  worker_python: %s\n  worker_dir: %s\n' "$PY" "$FH" > "$APP/config/local.yaml"
cp "$DIR/interviewer.png" "$APP/data/avatar/interviewer.png" || fail "no portrait"
[ -s "$DIR/face.jpg" ] && cp "$DIR/face.jpg" "$APP/data/avatar/custom.jpg"
cd "$APP"
# Her voice: the Kokoro files (about 350 MB) are fetched by the first sentence, so say one now.
try uv run --project backend --no-dev python -c "from pathlib import Path; from midsentence.practice import tts; tts.synthesise('Hello.', Path('data/models/kokoro'), 'bf_emma')" > "$DIR/voice.log" 2>&1 || fail "her voice (voice.log)"
say "loading the face"
# From here the companion writes the stage itself: "ready" once her face is loaded and connected.
MS_FACE_JPEG_QUALITY=72 nohup uv run --project backend --no-dev python -m midsentence.companion --replies none --rented --stage-file "$DIR/stage" --site "$MS_SITE" > "$DIR/companion.log" 2>&1 < /dev/null &
C=$!
for i in $(seq 120); do
  [ "$(cat "$DIR/stage" 2> /dev/null)" = ready ] && { echo "== ready ($(date -u +%H:%M:%S))"; exit 0; }
  kill -0 $C 2> /dev/null || fail "the companion stopped (companion.log)"
  sleep 5
done
fail "her face did not load in 10 minutes"
