#!/usr/bin/env bash
set -euo pipefail

if (( EUID == 0 )); then
    echo 'Run as the regular user, without sudo.' >&2
    exit 1
fi
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
command -v systemctl >/dev/null
source "$root/tools/linux-node.sh"
use_available_node || { echo "Run bash install.sh or install Node.js 22+ with npm first." >&2; exit 1; }
node_dir=$(dirname -- "$(command -v node)")
npm_dir=$(dirname -- "$(command -v npm)")
service_path="$node_dir:$npm_dir:/usr/local/bin:/usr/bin:/bin"
unit_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
unit="$unit_dir/text-to-vrma.service"

# Check the user manager before touching the installed unit.
systemctl --user show-environment >/dev/null
mkdir -p -- "$unit_dir"
tmp=$(mktemp "$unit_dir/.text-to-vrma.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
# Quote literal systemd values, including spaces and percent specifiers.
quote_unit() {
    local s=$1
    [[ "$s" != *$'\n'* && "$s" != *$'\r'* ]] || return 1
    s=${s//\\/\\\\}
    s=${s//\"/\\\"}
    s=${s//%/%%}
    printf '"%s"' "$s"
}
# WorkingDirectory takes an unquoted absolute path (spaces are literal).
if [[ "$root" == *$'\n'* || "$root" == *$'\r'* || "$root" == *\\* || "$root" == *[[:space:]] ]]; then
    echo 'Unsupported characters in installation directory.' >&2
    exit 1
fi
working=${root//%/%%}
path_env=$(quote_unit "PATH=$service_path")
ardy_root=${ARDY_ROOT:-${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/ardy-engine}
hf_home=${HF_HOME:-$ardy_root/hf-cache}
ardy_env=$(quote_unit "ARDY_ROOT=$ardy_root")
hf_env=$(quote_unit "HF_HOME=$hf_home")
while IFS= read -r line; do
    case "$line" in
        WorkingDirectory=@WORKING_DIRECTORY@) printf 'WorkingDirectory=%s\n' "$working" ;;
        Environment=@PATH_ENVIRONMENT@) printf 'Environment=%s\n' "$path_env" ;;
        Environment=@ARDY_ROOT_ENVIRONMENT@) printf 'Environment=%s\n' "$ardy_env" ;;
        Environment=@HF_HOME_ENVIRONMENT@) printf 'Environment=%s\n' "$hf_env" ;;
        *) printf '%s\n' "$line" ;;
    esac
done < "$root/systemd/text-to-vrma.service" > "$tmp"
chmod 644 "$tmp"
mv -f -- "$tmp" "$unit"
systemctl --user daemon-reload
systemctl --user enable text-to-vrma.service
systemctl --user restart text-to-vrma.service
printf 'Installed: %s\n' "$unit"
echo 'Check startup: journalctl --user -u text-to-vrma -f'
