#!/bin/bash

set -e

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

source tools/linux-node.sh
use_available_node || { echo "Run bash install.sh or install Node.js 22+ with npm first." >&2; exit 1; }

ARDY_ROOT="${ARDY_ROOT:-${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/ardy-engine}"

export HF_HOME="${HF_HOME:-$ARDY_ROOT/hf-cache}"
export ARDY_TEXT_ENCODER="${ARDY_TEXT_ENCODER:-nf4}"
if [[ "$ARDY_TEXT_ENCODER" == nf4 ]]; then
    export TEXT_ENCODER_DEVICE="${TEXT_ENCODER_DEVICE:-cuda}"
elif [[ "$ARDY_TEXT_ENCODER" == standard ]]; then
    export TEXT_ENCODER_DEVICE="${TEXT_ENCODER_DEVICE:-cpu}"
else
    echo "ARDY_TEXT_ENCODER must be nf4 or standard" >&2
    exit 2
fi
export PYTHONUNBUFFERED=1
export NODE_OPTIONS="${NODE_OPTIONS:-} --use-system-ca"

# Also upgrade existing editable ARDY installs on persistent Docker volumes.
if [[ -z "${ARDY_MINI_ENCODER:-}" ]]; then
    "$ARDY_ROOT/venv/bin/python" tools/ardy-engine/pin_llm2vec.py "$ARDY_ROOT"
fi

# ARDYサーバの起動
ardy_port=$(node tools/server-config.mjs ardy-port)
ardy_args=(--port "$ardy_port")
if [[ "$ARDY_TEXT_ENCODER" == standard && -d "$ARDY_ROOT/llm2vec-base-merged" ]]; then
    ardy_args+=(--merged-base "$ARDY_ROOT/llm2vec-base-merged")
fi
"$ARDY_ROOT/venv/bin/python" \
    tools/ardy-engine/server.py \
    "${ardy_args[@]}" &

ARDY_PID=$!

# Text-to-VRMA APIサーバの起動
npm run api &

API_PID=$!

# 終了時に両方のサーバを停止
cleanup() {
    kill "$ARDY_PID" "$API_PID" 2>/dev/null || true
    wait "$ARDY_PID" "$API_PID" 2>/dev/null || true
}

trap cleanup EXIT
trap 'exit 0' TERM INT

# どちらかのサーバが終了したら全体を終了
wait -n "$ARDY_PID" "$API_PID"

