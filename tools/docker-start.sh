#!/usr/bin/env bash
set -Eeuo pipefail
cd /app
if [[ "${MOTION_INTERNAL:-0}" == 1 ]]; then
    [[ -z "${TEXT_TO_MOTION_API_TOKEN:-}" ]] || { echo 'Internal mode conflicts with API token' >&2; exit 2; }
    echo 'Internal API without authentication. Do not publish this port.' >&2
else
    : "${TEXT_TO_MOTION_API_TOKEN:?API token required}"
    [[ "$TEXT_TO_MOTION_API_TOKEN" =~ ^[A-Za-z0-9._~+/-]+=*$ ]] || { echo 'Invalid Bearer token format' >&2; exit 2; }
fi
nvidia-smi >/dev/null || { echo 'NVIDIA GPU unavailable; check NVIDIA Container Toolkit.' >&2; exit 1; }
py="$ARDY_ROOT/venv/bin/python"
marker="$ARDY_ROOT/.docker-nf4-ready-v1"
if [[ ! -f "$marker" ]] || ! "$py" -c 'import torch, bitsandbytes, accelerate; assert torch.cuda.is_available(); from ardy.model.llm2vec import LLM2Vec' >/dev/null 2>&1; then
    echo 'Preparing ARDY and NF4 dependencies (first launch)'
    rm -f "$marker"
    bash tools/ardy-engine/install_linux.sh --engine-root "$ARDY_ROOT" --server-nf4 </dev/null
    "$py" -m pip install bitsandbytes accelerate
    "$py" -c 'import torch, bitsandbytes, accelerate; assert torch.cuda.is_available()'
    "$py" - <<'PY'
from huggingface_hub import snapshot_download
for repo in ['voxta/Llama-3-8B-LLM2Vec-ARDY-NF4', 'staka/fugumt-ja-en']:
    print('Preparing', repo, flush=True)
    snapshot_download(repo_id=repo)
PY
    touch "$marker"
fi
exec bash start.sh
