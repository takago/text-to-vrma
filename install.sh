#!/usr/bin/env bash
# Linux NVIDIA/NF4 server setup. Run as the regular user, not with sudo.
set -Eeuo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
source tools/linux-node.sh

service=1
host_arg=
port_arg=
key_arg=
clean_pip=0
usage() {
    cat <<'HELP'
Usage: bash install.sh [--host ADDRESS] [--port PORT] [--key TOKEN] [--no-service] [--clean-pip]
  (default)    Install the NVIDIA CUDA/NF4 server, create a local-only .env
               if missing, enable and start the systemd user service.
  --host ADDRESS   API bind address (default 127.0.0.1).
  --port PORT      API port (default 8787).
  --key TOKEN      API Bearer token (random on new install if omitted).
  --no-service Install only; use bash start.sh to run manually.
  --clean-pip  Ignore local pip config and extra indexes for this run.
  -h, --help   Show this help.
Existing .env settings are retained except explicitly supplied network options or token. Stop manually launched servers
before installation. NVIDIA drivers must already be working.
HELP
}
while (($#)); do
    case "$1" in
        --host|--port|--key)
            [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || { usage >&2; exit 2; }
            case "$1" in
                --host) host_arg=$2 ;;
                --port) port_arg=$2 ;;
                --key) key_arg=$2 ;;
            esac
            shift ;;
        --no-service) service=0 ;;
        --clean-pip) clean_pip=1 ;;
        -h|--help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
    shift
done
[[ $(uname -s) == Linux ]] || { echo 'Linux only.' >&2; exit 1; }
(( EUID != 0 )) || { echo 'Run as a normal user, not sudo.' >&2; exit 1; }
command -v nvidia-smi >/dev/null && nvidia-smi >/dev/null || {
    echo 'A working NVIDIA driver is required for NF4. Install it first.' >&2; exit 1;
}
if (( service )); then
    command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null || {
        echo 'The systemd user manager is unavailable. Use --no-service for manual startup.' >&2; exit 1;
    }
fi
# Avoid modifying a running installation (including a shared engine).
if command -v systemctl >/dev/null && systemctl --user is-active --quiet text-to-vrma.service; then
    echo 'Stop the existing service first: systemctl --user stop text-to-vrma' >&2
    exit 1
fi
if (( clean_pip )); then
    unset PIP_EXTRA_INDEX_URL
    export PIP_CONFIG_FILE=/dev/null PIP_INDEX_URL=https://pypi.org/simple
fi
export ARDY_ROOT="${ARDY_ROOT:-${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/ardy-engine}"
[[ "$ARDY_ROOT" = /* ]] || { echo 'ARDY_ROOT must be an absolute path.' >&2; exit 1; }
export HF_HOME="$ARDY_ROOT/hf-cache"

printf '\n[1/5] Node.js and npm\n'
if ! use_available_node; then
    missing=()
    for cmd in curl tar xz sha256sum; do
        command -v "$cmd" >/dev/null || missing+=("$cmd")
    done
    if ((${#missing[@]})); then
        if command -v apt-get >/dev/null && command -v sudo >/dev/null; then
            sudo apt-get update
            sudo apt-get install -y curl tar xz-utils coreutils ca-certificates
        else
            printf 'Install these commands first: %s\n' "${missing[*]}" >&2; exit 1
        fi
    fi
    install_node
    use_available_node
fi
node --version
npm --version

if [[ -L .env || ( -e .env && ! -f .env ) ]]; then
    echo '.env must be a regular file, not a symlink.' >&2; exit 1
fi
ports=$(TEXT_TO_VRMA_INSTALL_KEY="$key_arg" node tools/server-config.mjs plan "$host_arg" "$port_arg")
read -r api_port ardy_port <<< "$ports"
if command -v ss >/dev/null; then
    for p in "$api_port" "$ardy_port"; do
        if [[ -n $(ss -H -ltn "sport = :$p") ]]; then
            echo "Port $p is in use. Stop the existing server before installing." >&2; exit 1
        fi
    done
fi

printf '\n[2/5] npm dependencies\n'
npm ci

printf '\n[3/5] ARDY and CUDA dependencies\n'
py="$ARDY_ROOT/venv/bin/python"
if [[ -x "$py" ]] && "$py" -c 'import torch; assert torch.cuda.is_available(); from ardy.model.llm2vec import LLM2Vec, LLM2VecEncoder; from ardy.model import load_model; from huggingface_hub import snapshot_download; from transformers import MarianMTModel, MarianTokenizer' >/dev/null 2>&1; then
    echo 'Reusing the existing ARDY Python environment (PyTorch is not reinstalled).'
else
    bash tools/ardy-engine/install_linux.sh --engine-root "$ARDY_ROOT" --server-nf4 </dev/null
fi
if ! "$py" -c 'import bitsandbytes, accelerate' >/dev/null 2>&1; then
    "$py" -m pip install bitsandbytes accelerate
fi
"$py" -c 'import torch, bitsandbytes, accelerate; assert torch.cuda.is_available(), "CUDA unavailable"'

printf '\n[4/5] NF4 models and API configuration\n'
mkdir -p -- "$HF_HOME"
"$py" - <<'PY'
from huggingface_hub import snapshot_download
for repo, revision in [
    ('nvidia/ARDY-Core-RP-20FPS-Horizon40', 'abe6c43beb28c867c950acb824b9c4ef3d63fb76'),
    ('voxta/Llama-3-8B-LLM2Vec-ARDY-NF4', None),
    ('staka/fugumt-ja-en', None),
]:
    print('Preparing', repo, flush=True)
    snapshot_download(repo_id=repo, revision=revision)
PY
TEXT_TO_VRMA_INSTALL_KEY="$key_arg" node tools/server-config.mjs apply "$host_arg" "$port_arg"

printf '\n[5/5] Service setup\n'
if (( service )); then
    bash install-service.sh
    echo 'Service registered and start requested. Model loading may still be in progress.'
    echo 'Check: bash check.sh'
    echo 'Logs: journalctl --user -u text-to-vrma -f'
    echo 'Optional boot-before-login: sudo loginctl enable-linger "$USER"'
else
    echo 'Setup complete. Start manually: bash start.sh'
fi
echo 'API token: see your local .env (do not publish it).'
