#!/usr/bin/env bash
# Shared helpers for the Linux server scripts. No system-wide Node changes.
managed_node_root() {
    printf '%s\n' "${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/node22"
}
node_usable() {
    command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 &&
        node --use-system-ca -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' >/dev/null 2>&1 &&
        npm --version >/dev/null 2>&1
}
use_available_node() {
    if node_usable; then return 0; fi
    local root old_path=$PATH
    root=$(managed_node_root)
    export PATH="$root/bin:$PATH"
    if node_usable; then return 0; fi
    export PATH="$old_path"
    return 1
}
install_node() (
    set -euo pipefail
    local root arch base file hash tmp
    root=$(managed_node_root)
    case "$(uname -m)" in
        x86_64) arch=x64 ;;
        aarch64|arm64) arch=arm64 ;;
        *) echo 'Install Node.js 22+ and npm manually for this architecture.' >&2; exit 1 ;;
    esac
    base=https://nodejs.org/dist/latest-v22.x
    mkdir -p -- "$(dirname -- "$root")"
    tmp=$(mktemp -d "$(dirname -- "$root")/.node-install.XXXXXX")
    trap 'rm -rf -- "$tmp"' EXIT
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 3 "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
    read -r hash file < <(awk -v a="$arch" '$2 ~ ("^node-v22[.][0-9]+[.][0-9]+-linux-" a "[.]tar[.]xz$") {print $1, $2; exit}' "$tmp/SHASUMS256.txt")
    [[ "$hash" =~ ^[[:xdigit:]]{64}$ && "$file" =~ ^node-v22\.[0-9]+\.[0-9]+-linux-(x64|arm64)\.tar\.xz$ ]] || exit 1
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 3 "$base/$file" -o "$tmp/$file"
    (cd "$tmp" && printf '%s  %s\n' "$hash" "$file" | sha256sum -c -)
    mkdir "$tmp/node"
    tar -xJf "$tmp/$file" -C "$tmp/node" --strip-components=1
    PATH="$tmp/node/bin:$PATH" node_usable
    if [[ -e "$root" || -L "$root" ]]; then
        echo "Existing managed Node directory is unusable: $root. Move it aside and rerun." >&2
        exit 1
    fi
    mv -T -- "$tmp/node" "$root"
)
