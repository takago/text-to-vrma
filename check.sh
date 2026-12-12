#!/usr/bin/env bash
# Check the configured API and ARDY without putting the token in command-line arguments.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
source tools/linux-node.sh
use_available_node || { echo 'Run bash install.sh first.' >&2; exit 1; }
exec node tools/check-server.mjs "$@"
