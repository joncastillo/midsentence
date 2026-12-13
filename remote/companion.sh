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
# Ready-made parts from the site's bucket midsentence-boot (user, 2026-12-13: "ensure it is used everytime for interviews"):
# the Python interpreters, the face's and the app's environments, the face's model, Kokoro and Whisper, and the Normal
# duplex model, each unpacked where the steps below would have put it (remote/bootpack.py: parallel ranged streams, sha256
# per part). Any one that is missing or fails is installed or downloaded as before.
mkdir -p "$DIR/packs"
# A pack unpacked before (its .ok file, written by bootpack.py) is kept: a restart of the machine (the site's "Update
# this machine") does not fetch 27 GB again.
PACKS=0
command -v zstd > /dev/null || { apt-get install -y -qq zstd || { apt-get update -qq && apt-get install -y -qq zstd; }; } > /dev/null 2>&1
command -v zstd > /dev/null && command -v python3 > /dev/null \
  && curl -fsS -m 60 -H "Authorization: Bearer $MS_REPORT_KEY" "$MS_SITE/api/machine/file/bootpack.py" -o "$DIR/bootpack.py" \
  && curl -fsS -m 60 -H "Authorization: Bearer $MS_REPORT_KEY" "$MS_SITE/api/machine/pack/manifest.json" -o "$DIR/packs/manifest.json" && PACKS=1
listed() { [ "$PACKS" = 1 ] && grep -q "\"name\": *\"$1\"" "$DIR/packs/manifest.json"; }
unpack() { listed "$1" || return 1; [ -f "$DIR/packs/$1.ok" ] && return 0; job "pack_$1" "$2" python3 "$DIR/bootpack.py" "$1" "$DIR/tasks/pack_$1" >> "$DIR/packs.log" 2>&1; }   # name text
echo "== boot packs: $([ "$PACKS" = 1 ] && echo "from the site" || echo "none, installing everything")"
unpack python "unpacking Python"   # the interpreters the environments below point at (/.uv/python_install: the image sets UV_PYTHON_INSTALL_DIR)
# The companion itself: the public repository, at the revision the site names when it has one.
say "fetching the app's code"
if [ -d "$APP/.git" ]; then   # a restart (or "Update this machine"): the newest code, the machine's own files kept
  (cd "$APP" && git fetch -q origin && git checkout -q -f -B main origin/main) || echo "== could not update the app's code; starting what is there"
else
  try git clone -q https://github.com/joncastillo/midsentence.git "$APP" || fail "clone of the app"
fi
cd "$APP" && { [ -z "${MS_REVISION:-}" ] || git checkout -q "$MS_REVISION" || fail "revision $MS_REVISION"; }
# What the card is used for (user, 2026-12-13): interview (face, live voice) or studio (splat training), as the site keeps
# it for this rental (chosen when it was rented, or switched since). The companion follows the site after this.
MS_PURPOSE=$(curl -fsS -m 30 -H "Authorization: Bearer $MS_REPORT_KEY" "$MS_SITE/api/machine/purpose" 2> /dev/null | grep -o '"purpose": *"[a-z]*"' | grep -o '[a-z]*"$' | tr -d '"')
export MS_PURPOSE=${MS_PURPOSE:-interview}
echo "== used for: $MS_PURPOSE"
# Splat training's packs, beside everything else, only when the machine is for it (an interview rental does not wait for
# them; switching to Studio later unpacks them then).
[ "$MS_PURPOSE" = studio ] && listed splat-env && listed splat-files && { setsid nohup bash "$APP/remote/splat_setup.sh" > "$DIR/splat_setup.log" 2>&1 < /dev/null & }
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
# The face's Python environment from the bucket, beside everything else; installed below when it is not there.
# A machine for splat training sets up none of the face, voice or hearing (user, 2026-12-13: "are those necessary"):
# switching it to Interview later restarts it through the site, and this script then sets them up.
FACE=1; [ "$MS_PURPOSE" = studio ] && FACE=0 && echo "== splat training: the face, voice and hearing are not set up"
FE=""; [ $FACE = 1 ] && listed face-env && { unpack face-env "unpacking the face's Python environment" & FE=$!; }
{ [ $FACE = 0 ] && exit 0; unpack face-models "unpacking the face's model" && exit 0   # FlashHead Lite and wav2vec, else both from Hugging Face
  job wav2vec "downloading the speech features model" try hfget facebook/wav2vec2-base-960h --local-dir "$FH/models/wav2vec2-base-960h" --max-workers 16 > "$DIR/face_download2.log" 2>&1 & W=$!
  job face "downloading her face's model" try hfget Soul-AILab/SoulX-FlashHead-1_3B --include "Model_Lite/*" --include "VAE_LTX/*" --local-dir "$FH/models/SoulX-FlashHead-1_3B" --max-workers 16; R=$?
  wait $W && exit $R; exit 1; } > "$DIR/face_download.log" 2>&1 &
A=$!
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
  local ok=1
  for i in "${pids[@]}"; do wait "$i" || ok=0; done
  [ $ok = 1 ] && for i in $(seq 0 $((n - 1))); do cat "$out.p$i"; done > "$out.part"
  rm -f "$out".p[0-9]*
  [ $ok = 1 ] && [ "$(stat -c %s "$out.part" 2> /dev/null)" = "$size" ] && mv "$out.part" "$out" && return 0
  # A part failed or the sizes differ (2026-12-13: the first rental was destroyed on "her voice's files"): one plain stream.
  echo "pget: ranged download of $url failed, one stream instead"
  curl -fsSL --retry 5 -o "$out.part" "$url" && mv "$out.part" "$out"
}
KOKORO="$APP/data/models/kokoro"; mkdir -p "$KOKORO"
K="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
{ [ $FACE = 0 ] && exit 0; unpack speech "unpacking the voice and hearing models (Kokoro, Whisper)" && exit 0; task voice "downloading her voice (Kokoro)"; try pget "$K/kokoro-v1.0.onnx" "$KOKORO/kokoro-v1.0.onnx" 8 && try pget "$K/voices-v1.0.bin" "$KOKORO/voices-v1.0.bin" 8; r=$?; untask voice; exit $r; } > "$DIR/voice_download.log" 2>&1 &
VOICE=$!
{ unpack app-env "unpacking the app's packages"; job app "installing the app's packages" try uv sync --project backend --no-dev; } > "$DIR/app_sync.log" 2>&1 &
SYNC=$!
# Unpacks the Normal duplex model's environment and files (both at once), then becomes remote/duplex.sh (same pid).
cat > "$DIR/duplex_start.sh" << 'EOF'
D=/root/midsentence
for n in duplex-env duplex-model; do
  [ -f "$D/packs/$n.ok" ] && continue   # unpacked before this restart
  { [ $n = duplex-env ] && t="its environment" || t="its files"; echo "duplex voice model: unpacking $t" > "$D/tasks/pack_$n"
    python3 "$D/bootpack.py" "$n" "$D/tasks/pack_$n" >> "$D/packs.log" 2>&1; rm -f "$D/tasks/pack_$n"; } &
done
wait
exec bash "$@"
EOF
read -r SIZE CARD < <(uv run --no-project --python 3.12 python "$APP/backend/midsentence/duplex.py" auto "${MS_DUPLEX:-}" 2> /dev/null)
# On a machine for splat training the live voice is not set up now: switching to Interview starts it then.
if [ -n "${SIZE:-}" ] && [ "$SIZE" != none ] && [ "$MS_PURPOSE" != studio ]; then
  mkdir -p "$DIR/duplex"; rm -f "$DIR/duplex/go"
  # The Normal model (small) is unpacked first when the bucket has it; duplex.sh then finds it installed and downloaded
  # and only checks it. The unpacking script ends by exec-ing duplex.sh, so the pid the companion adopts stays the same.
  if [ "$SIZE" = small ] && listed duplex-env && listed duplex-model; then
    setsid nohup bash "$DIR/duplex_start.sh" "$APP/remote/duplex.sh" "$SIZE" "$CARD" > "$DIR/duplex/duplex.log" 2>&1 < /dev/null &
  else
    setsid nohup bash "$APP/remote/duplex.sh" "$SIZE" "$CARD" > "$DIR/duplex/duplex.log" 2>&1 < /dev/null &
  fi
  echo "$! $SIZE" > "$DIR/duplex/pid"
  echo "== duplex: $SIZE on a $CARD GB card, setting up beside the face"
fi
# Her face: SoulX-FlashHead at the revision tested on the PC (cloned above), in its own Python 3.10 environment.
cd "$FH" || fail "no face model folder"
PY="$V/bin/python"
if [ $FACE = 0 ]; then :
elif [ -n "$FE" ] && wait "$FE"; then echo "== the face's environment came from the bucket"
else
[ -d "$V" ] || job face_env "making the face's Python environment" uv venv --python 3.10 "$V" || fail "venv"
job torch "installing PyTorch for the face (about 3 GB)" try uv pip install --python "$PY" torch==2.7.1 torchvision==0.22.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu128 || fail "torch"
# mediapipe 0.10.9 is no longer published, the nccl pin contradicts torch 2.7.1, and the newest xfuser needs a newer torch.
grep -v -i -E "^(gradio|flask|nvidia-nccl|# )" requirements.txt | sed -e "s/^mediapipe==.*/mediapipe>=0.10.9/" -e "s/^xfuser.*/xfuser==0.4.3/" > /tmp/fh-req.txt
job face_pkgs "installing the face's packages" try uv pip install --python "$PY" -r /tmp/fh-req.txt websockets "huggingface_hub[cli]" || fail "requirements"
fi
wait $A || { grep -q -i error "$DIR/face_download2.log" 2> /dev/null && fail "wav2vec" face_download2.log; fail "weights" face_download.log; }
wait $VOICE || fail "her voice's files" voice_download.log
wait $SYNC || fail "the app's packages" app_sync.log
# Where the app finds her face model and her portrait. The owner's own face (Interviewer tab), when the site has one, wins.
mkdir -p "$APP/data/avatar" "$APP/config"
# Splat Studio where remote/splat_setup.sh unpacks it (started only while the machine is used for splat training).
printf 'avatar:\n  worker_python: %s\n  worker_dir: %s\n  splat_studio: /root/splat_poc/src/clipgen/splat_studio.py\n  splat_python: /root/splat_poc/src/likeness-splat/trainer/.venv/bin/python\n' "$PY" "$FH" > "$APP/config/local.yaml"
cp "$DIR/interviewer.png" "$APP/data/avatar/interviewer.png" || fail "no portrait"
[ -s "$DIR/face.jpg" ] && cp "$DIR/face.jpg" "$APP/data/avatar/custom.jpg"
cd "$APP"
# Her voice: the Kokoro files are already here (downloaded above); one sentence now loads it once.
say "loading her voice"
[ $FACE = 0 ] || try uv run --project backend --no-dev python -c "from pathlib import Path; from midsentence.practice import tts; tts.synthesise('Hello.', Path('data/models/kokoro'), 'bf_emma')" > "$DIR/voice.log" 2>&1 || fail "her voice" voice.log
say "loading the face"
# From here the companion writes the stage itself: "ready" once her face is loaded and connected.
# The same command again after "Update this machine" (remote/update.sh), so it is kept in a file.
cat > "$DIR/companion_cmd.sh" << CMD
cd "$APP"
MS_FACE_JPEG_QUALITY=72 exec uv run --project backend --no-dev python -m midsentence.companion --replies none --rented --stage-file "$DIR/stage" --site "$MS_SITE" >> "$DIR/companion.log" 2>&1 < /dev/null
CMD
: > "$DIR/companion.log"
setsid nohup bash "$DIR/companion_cmd.sh" > /dev/null 2>&1 < /dev/null &
C=$!
for i in $(seq 120); do
  [ "$(cat "$DIR/stage" 2> /dev/null)" = ready ] && { echo "== ready ($(date -u +%H:%M:%S))"; exit 0; }
  kill -0 $C 2> /dev/null || fail "the companion stopped (companion.log)"
  sleep 5
done
fail "her face did not load in 10 minutes"
