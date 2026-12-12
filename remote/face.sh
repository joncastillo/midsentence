#!/bin/bash
# Her animated face (SoulX-FlashHead Lite) on the same rented machine as the conversation model. Optional: if anything here
# fails the conversation still works, voice only. Progress is one line in $DIR/face_stage:
#   installing | downloading | waiting for the model | starting | ready | failed: <what>
set -u
DIR=/root/midsentence; FH=/root/SoulX-FlashHead; V=/root/fh-venv
say() { echo "$1" > "$DIR/face_stage"; echo "== face: $1 ($(date -u +%H:%M:%S))"; }
fail() { say "failed: $1"; exit 1; }
export PATH="$HOME/.local/bin:$PATH" UV_HTTP_TIMEOUT=300
try() { for i in 1 2 3 4 5; do "$@" && return 0; sleep 10; done; return 1; }   # package servers time out on slow hosts (seen 2026-12-11)
say "installing"
[ -d "$FH" ] || git clone -q https://github.com/Soul-AILab/SoulX-FlashHead.git "$FH" || fail "clone"
cd "$FH" && git checkout -q 8ca0f753181ec972eb6eff8455638f0878a74317 || fail "checkout"     # the revision tested on the PC
[ -d "$V" ] || uv venv --python 3.10 "$V" || fail "venv"
PY="$V/bin/python"
try uv pip install --python "$PY" torch==2.7.1 torchvision==0.22.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu128 || fail "torch"
# mediapipe 0.10.9 is no longer published, and the nccl pin contradicts torch 2.7.1 (both as on the PC).
grep -v -i -E "^(gradio|flask|nvidia-nccl|# )" requirements.txt | sed -e "s/^mediapipe==.*/mediapipe>=0.10.9/" -e "s/^xfuser.*/xfuser==0.4.3/" > /tmp/fh-req.txt
try uv pip install --python "$PY" -r /tmp/fh-req.txt websockets "huggingface_hub[cli]" || fail "requirements"
say "downloading"
# Both sets of files at once, each with many parallel streams.
export HF_XET_HIGH_PERFORMANCE=1
try "$V/bin/hf" download Soul-AILab/SoulX-FlashHead-1_3B --include "Model_Lite/*" --include "VAE_LTX/*" --local-dir models/SoulX-FlashHead-1_3B --max-workers 16 > "$DIR/face_download.log" 2>&1 &
A=$!
try "$V/bin/hf" download facebook/wav2vec2-base-960h --local-dir models/wav2vec2-base-960h --max-workers 16 > "$DIR/face_download2.log" 2>&1 &
B=$!
wait $A || fail "weights"; wait $B || fail "wav2vec"
say "waiting for the model"
# The conversation model takes its share of the card first; the face then uses about 8 GB of what is left.
for i in $(seq 720); do [ "$(cat "$DIR/stage" 2> /dev/null)" = ready ] && break; sleep 5; done
[ "$(cat "$DIR/stage" 2> /dev/null)" = ready ] || fail "the model never became ready"
say "starting"
TORCHDYNAMO_DISABLE=1 nohup "$PY" "$DIR/flashhead_worker.py" --image "$DIR/interviewer.png" --jpeg-quality 72 > "$DIR/face_worker.log" 2>&1 < /dev/null &
W=$!
for i in $(seq 120); do
  grep -q "flashhead worker ready" "$DIR/face_worker.log" 2> /dev/null && { say "ready"; exit 0; }
  kill -0 $W 2> /dev/null || fail "the worker stopped (face_worker.log)"
  sleep 5
done
fail "the worker did not start in 10 minutes"