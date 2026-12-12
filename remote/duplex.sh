#!/bin/bash
# Full-duplex voice on a rented machine (user, 2026-12-12): Sophon-Realtime, sized to the card by the companion
# (backend/midsentence/duplex.py), beside her face. Started by the companion itself; installs and downloads at once, then
# waits for the file "$DIR/go" (written when her face has loaded and taken its memory) before loading the model.
#   bash duplex.sh <small|mid|large> <card GB>
# The model listens on 127.0.0.1:8100 only; the companion relays to it. Progress is one line in $DIR/stage:
#   installing | downloading | waiting for the face | loading | ready | failed: <what>
# The model's folder is written to $DIR/model_dir and the voice-name style to $DIR/voice_style (plain or clone_).
set -u
SIZE="$1"; CARD="${2:-32}"
DIR=/root/midsentence/duplex; mkdir -p "$DIR"; ROOT=/root/sophon; mkdir -p "$ROOT"
say() { echo "$1" > "$DIR/stage"; echo "== $1 ($(date -u +%H:%M:%S))"; }
fail() { say "failed: $1"; exit 1; }
try() { for i in 1 2 3 4 5; do "$@" && return 0; sleep 10; done; return 1; }   # package servers time out on slow hosts
export PATH="$HOME/.local/bin:$PATH" UV_HTTP_TIMEOUT=300 HF_XET_HIGH_PERFORMANCE=1
command -v uv > /dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh || fail "uv"
hfget() { uvx --from "huggingface_hub==2.7.0" hf download "$@"; }   # the download tool, needs no install of ours. Pinned: a new
# release changed how --include reads its patterns and every machine failed its download (2026-12-12); move it on purpose.
# Pins the CUDA compiler to the headers torch ships (the install pulls a newer compiler and the voice model's start-up
# build then stops with "CUDA compiler and CUDA toolkit headers are incompatible"; seen on the PC and on 2026-12-11).
pin_nvcc() {
  local py="$1" H
  H=$(grep -h -o -E "define CUDA_VERSION [0-9]+" "$(dirname "$(dirname "$py")")"/lib/python3.12/site-packages/nvidia/cu13/include/*.h 2> /dev/null | head -n 1 | grep -o -E "[0-9]+$")
  [ -z "$H" ] || try uv pip install --python "$py" "nvidia-cuda-nvcc==$((H / 1000)).$((H % 1000 / 10)).*" "nvidia-cuda-crt==$((H / 1000)).$((H % 1000 / 10)).*" "nvidia-nvvm==$((H / 1000)).$((H % 1000 / 10)).*"
}
wait_for_face() {
  say "waiting for the face"
  for i in $(seq 360); do [ -f "$DIR/go" ] && return 0; sleep 5; done   # 30 minutes
  fail "the face never loaded"
}

say "installing"
case "$SIZE" in
small)
  # Sophon-Realtime 4B-Flash: the recipe that runs on the owner's PC (docs/REFERENCE.md), on plain Linux.
  M="$ROOT/4B-Flash"; S="$ROOT/sophon-realtime"
  [ -d "$S" ] || try git clone -q https://github.com/adventists-ai/sophon-realtime.git "$S" || fail "clone of the voice model's code"
  cd "$S/flash" || fail "no flash folder"
  # The download starts before the install, beside it (user, 2026-12-12: maximize bandwidth).
  try hfget adventists-ai/Sophon-Realtime-4B-Flash --local-dir "$M" --max-workers 16 > "$DIR/download.log" 2>&1 &
  DL=$!
  [ -x .venv/bin/python ] || SIZE=4B bash install.sh > "$DIR/install.log" 2>&1 || fail "install (install.log)"
  pin_nvcc "$S/flash/.venv/bin/python" >> "$DIR/install.log" 2>&1 || fail "cuda compiler pin"
  export CUDA_HOME="$S/flash/.venv/lib/python3.12/site-packages/nvidia/cu13"; export PATH="$CUDA_HOME/bin:$PATH"
  chmod +x "$CUDA_HOME"/bin/* 2> /dev/null
  mkdir -p "$CUDA_HOME/lib64"
  [ -e "$CUDA_HOME/lib64/libcudart.so" ] || ln -sf "$(ls "$CUDA_HOME"/lib/libcudart.so* 2> /dev/null | head -n 1)" "$CUDA_HOME/lib64/libcudart.so"
  say "downloading"
  wait $DL || fail "download (download.log)"
  # Its memory shares are measured for a 24 GB card (about 21 GB in all); on a larger card the same gigabytes, so the
  # rest stays free for her face and for hearing.
  F=$(awk -v c="$CARD" 'BEGIN { f = 24 / c; if (f > 1) f = 1; printf "%.3f", f }')
  awk -v f="$F" '/gpu_memory_utilization:/ { match($0, /[0-9.]+$/); v = substr($0, RSTART) * f; sub(/[0-9.]+$/, sprintf("%.3f", v)) } { print }' \
    config/sophon_realtime_flash_4b.yaml > config/sophon_realtime_flash_4b_ms.yaml || fail "config"
  echo "$M" > "$DIR/model_dir"; echo plain > "$DIR/voice_style"
  wait_for_face
  say "loading"
  rm -f logs/server_8100.log
  CONFIG=sophon_realtime_flash_4b_ms.yaml MODEL_DIR="$M" GPU=0 PORT=8100 nohup bash start.sh > "$DIR/serve.log" 2>&1 < /dev/null &
  ;;
mid|large)
  # Sophon-Realtime v2 29B (4-bit on a 48 GB card, full on a 96 GB card): the recipe of remote/sophon_v2.sh.
  [ "$SIZE" = mid ] && REPO=adventists-ai/Sophon-Realtime-v2-29B-4bit || REPO=adventists-ai/Sophon-Realtime-v2-29B
  M="$ROOT/$(basename "$REPO")"; V=/root/venv-duplex
  try hfget "$REPO" --local-dir "$M" --max-workers 16 > "$DIR/download.log" 2>&1 &   # beside the install, not after it
  DL=$!
  [ -d "$V" ] || uv venv --python 3.12 "$V" > /dev/null || fail "venv"
  try uv pip install --python "$V/bin/python" vllm==0.30.0 --torch-backend=auto > "$DIR/install.log" 2>&1 || fail "vllm"
  try uv pip install --python "$V/bin/python" vllm-omni==0.30.0 duplexjev-vllm==0.6.0 "huggingface_hub[cli]" >> "$DIR/install.log" 2>&1 || fail "vllm-omni"
  pin_nvcc "$V/bin/python" >> "$DIR/install.log" 2>&1 || fail "cuda compiler pin"
  say "downloading"
  wait $DL || fail "download (download.log)"
  echo "$M" > "$DIR/model_dir"; echo clone_ > "$DIR/voice_style"
  wait_for_face
  say "loading"
  # Her face keeps 8 GB: 0.78 of a 96 GB card was measured (2026-12-11); the 4-bit share on 48 GB is a guess, never run.
  [ "$SIZE" = mid ] && MEM=0.62 || MEM=0.78
  . "$V/bin/activate"
  cd "$M" && nohup bash serve.sh --gpu 0 --port 8100 --thinker-mem "$MEM" > "$DIR/serve.log" 2>&1 < /dev/null &
  ;;
*) fail "unknown size $SIZE" ;;
esac
SERVE=$!
for i in $(seq 360); do                                    # up to 30 minutes
  curl -s -m 3 -o /dev/null -w "%{http_code}" http://127.0.0.1:8100/health 2> /dev/null | grep -q 200 && { say "ready"; exit 0; }
  grep -q "is ready: ws://" "$DIR/serve.log" 2> /dev/null && { say "ready"; exit 0; }
  grep -q "Application startup complete" "$ROOT/sophon-realtime/flash/logs/server_8100.log" 2> /dev/null && { say "ready"; exit 0; }
  [ "$SIZE" = small ] || kill -0 $SERVE 2> /dev/null || fail "the model stopped while loading (serve.log)"
  sleep 5
done
fail "the model did not load in 30 minutes"
