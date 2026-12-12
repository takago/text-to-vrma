#!/usr/bin/env bash
set -euo pipefail
if (( EUID == 0 )); then
    echo 'Run as the regular user, without sudo.' >&2
    exit 1
fi
unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/text-to-vrma.service"
systemctl --user show-environment >/dev/null
if [[ -f "$unit" || -L "$unit" ]]; then
    systemctl --user disable --now text-to-vrma.service
    rm -- "$unit"
    systemctl --user daemon-reload
    echo 'Service removed; source, models, .env and systemd overrides retained.'
else
    echo 'No installed user service found at the expected path.'
fi
