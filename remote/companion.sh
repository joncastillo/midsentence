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
fail() {   # what failed, and (when a log is named) its last error line, which the site shows; the site then destroys the machine
  say "failed: $1"
  [ -n "${2:-}" ] && grep -a -i -E "error|not found|denied|no space|refused|timed out" "$DIR/$2" 2> /dev/null | tail -n 1 | sed "s/\x1b\[[0-9;]*m//g" | cut -c1-300 > "$DIR/why"
  exit 1
}
# What is running right now, one file a job in $DIR/tasks (user, 2026-12-12: "Installing" alone is not transparent enough);
# hosted_agent.sh sends them with each report and the page lists them under the stage.
mkdir -p "$DIR/tasks"; rm -f "$DIR/tasks"/*
task() { echo "$2" > "$DIR/tasks/$1"; }
untask() { rm -f "$DIR/tasks/$1"; }
job() { local name=$1 text=$2; shift 2; task "$name" "$text"; "$@"; local r=$?; untask "$name"; return $r; }   # job name text command...
[ -n "${MS_REPORT_KEY:-}" ] || fail "no report key"
say "installing the download tools"
export PATH="$HOME/.local/bin:$PATH" UV_HTTP_TIMEOUT=300
try() { for i in 1 2 3 4 5; do "$@" && return 0; sleep 10; done; return 1; }   # package servers time out on slow hosts (seen 2026-12-11)
command -v uv > /dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh || fail "uv"
command -v cloudflared > /dev/null || { curl -fsSL -o /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared; } || fail "cloudflared"
# The companion itself: the public repository, at the revision the site names when it has one.
say "fetching the app's code"
[ -d "$APP" ] || try git clone -q https://github.com/joncastillo/midsentence.git "$APP" || fail "clone of the app"
cd "$APP" && { [ -z "${MS_REVISION:-}" ] || git checkout -q "$MS_REVISION" || fail "revision $MS_REVISION"; }
# Everything at once from the first minute (user, 2026-12-12: "i want to maximize bandwidth"): every download starts here,
# many streams each, while the packages install beside them: her face's weights, wav2vec, her voice (Kokoro), the duplex
# model (remote/duplex.sh, which also downloads before it installs), the app's packages and the face's packages. Nothing
# downloaded waits for an install. The companion adopts the duplex run (duplex_live.DuplexRunner.adopt).
say "fetching the face model's code"
[ -d "$FH" ] || try git clone -q https://github.com/Soul-AILab/SoulX-FlashHead.git "$FH" || fail "clone of the face model"
(cd "$FH" && git checkout -q 8ca0f753181ec972eb6eff8455638f0878a74317) || fail "checkout"
say "downloading models"
export HF_XET_HIGH_PERFORMANCE=1
hfget() { uvx --from "huggingface_hub==2.7.0" hf download "$@"; }   # the download tool, needs no install of ours. Pinned: a new
# release changed how --include reads its patterns and every machine failed its download (2026-12-12); move it on purpose.
# About 8.5 GB. The site measures this download (with the packages beside it): a machine that is too slow is destroyed.
job face "downloading her face's model" try hfget Soul-AILab/SoulX-FlashHead-1_3B --include "Model_Lite/*" --include "VAE_LTX/*" --local-dir "$FH/models/SoulX-FlashHead-1_3B" --max-workers 16 > "$DIR/face_download.log" 2>&1 &
A=$!
job wav2vec "downloading the speech features model" try hfget facebook/wav2vec2-base-960h --local-dir "$FH/models/wav2vec2-base-960h" --max-workers 16 > "$DIR/face_download2.log" 2>&1 &
B=$!
# Her voice: Kokoro's two files from its GitHub release (about 340 MB), each in 8 ranged streams; tts.py skips files present.
pget() {   # url out streams: a file in parallel byte ranges, one plain stream when the server gives no size
  local url=$1 out=$2 n=$3 size real part i s e
  size=$(curl -sIL "$url" | tr -d '\r' | awk 'tolower($1) == "content-length:" { v = $2 } END { print v }')
  real=$(curl -sIL -o /dev/null -w '%{url_effective}' "$url")
  if [ -z "$size" ] || [ "$size" -lt 20000000 ]; then curl -fsSL -o "$out.part" "$url" && mv "$out.part" "$out"; return; fi
  part=$(( (size + n - 1) / n )); local pids=()
  for i in $(seq 0 $((n - 1))); do
    s=$((i * part)); e=$((s + part - 1)); [ $e -ge $size ] && e=$((size - 1))
    curl -fsSL --retry 5 -r "$s-$e" -o "$out.p$i" "$real" & pids+=($!)
  done
  for i in "${pids[@]}"; do wait "$i" || return 1; done
  for i in $(seq 0 $((n - 1))); do cat "$out.p$i"; done > "$out.part" && rm -f "$out".p[0-9]*
  [ "$(stat -c %s "$out.part")" = "$size" ] && mv "$out.part" "$out"
}
KOKORO="$APP/data/models/kokoro"; mkdir -p "$KOKORO"
K="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
{ task voice "downloading her voice (Kokoro)"; try pget "$K/kokoro-v1.0.onnx" "$KOKORO/kokoro-v1.0.onnx" 8 && try pget "$K/voices-v1.0.bin" "$KOKORO/voices-v1.0.bin" 8; r=$?; untask voice; exit $r; } > "$DIR/voice_download.log" 2>&1 &
VOICE=$!
job app "installing the app's packages" try uv sync --project backend --no-dev > "$DIR/app_sync.log" 2>&1 &
SYNC=$!
read -r SIZE CARD < <(uv run --no-project --python 3.12 python "$APP/backend/midsentence/duplex.py" auto "${MS_DUPLEX:-}" 2> /dev/null)
if [ -n "${SIZE:-}" ] && [ "$SIZE" != none ]; then
  mkdir -p "$DIR/duplex"; rm -f "$DIR/duplex/go"
  setsid nohup bash "$APP/remote/duplex.sh" "$SIZE" "$CARD" > "$DIR/duplex/duplex.log" 2>&1 < /dev/null &
  echo "$! $SIZE" > "$DIR/duplex/pid"
  echo "== duplex: $SIZE on a $CARD GB card, setting up beside the face"
fi
# Her face: SoulX-FlashHead at the revision tested on the PC (cloned above), in its own Python 3.10 environment (as remote/face.sh).
cd "$FH" || fail "no face model folder"
[ -d "$V" ] || job face_env "making the face's Python environment" uv venv --python 3.10 "$V" || fail "venv"
PY="$V/bin/python"
job torch "installing PyTorch for the face (about 3 GB)" try uv pip install --python "$PY" torch==2.7.1 torchvision==0.22.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu128 || fail "torch"
# mediapipe 0.10.9 is no longer published, the nccl pin contradicts torch 2.7.1, and the newest xfuser needs a newer torch.
grep -v -i -E "^(gradio|flask|nvidia-nccl|# )" requirements.txt | sed -e "s/^mediapipe==.*/mediapipe>=0.10.9/" -e "s/^xfuser.*/xfuser==0.4.3/" > /tmp/fh-req.txt
job face_pkgs "installing the face's packages" try uv pip install --python "$PY" -r /tmp/fh-req.txt websockets "huggingface_hub[cli]" || fail "requirements"
wait $A || fail "weights" face_download.log; wait $B || fail "wav2vec" face_download2.log
wait $VOICE || fail "her voice's files" voice_download.log
wait $SYNC || fail "the app's packages" app_sync.log
# Where the app finds her face model and her portrait. The owner's own face (Interviewer tab), when the site has one, wins.
mkdir -p "$APP/data/avatar" "$APP/config"
printf 'avatar:\n  worker_python: %s\n  worker_dir: %s\n' "$PY" "$FH" > "$APP/config/local.yaml"
cp "$DIR/interviewer.png" "$APP/data/avatar/interviewer.png" || fail "no portrait"
[ -s "$DIR/face.jpg" ] && cp "$DIR/face.jpg" "$APP/data/avatar/custom.jpg"
cd "$APP"
# Her voice: the Kokoro files are already here (downloaded above); one sentence now loads it once.
say "loading her voice"
try uv run --project backend --no-dev python -c "from pathlib import Path; from midsentence.practice import tts; tts.synthesise('Hello.', Path('data/models/kokoro'), 'bf_emma')" > "$DIR/voice.log" 2>&1 || fail "her voice" voice.log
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
