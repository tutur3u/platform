#!/usr/bin/env bash
set -euo pipefail
cd "$HOME"
if [[ $1 != wayland ]]; then
  openbox >wm.log 2>&1 &
  wm=$!
  trap 'kill "$wm" 2>/dev/null || true' EXIT
fi
if [[ $1 == missing ]]; then
  export XDG_CURRENT_DESKTOP=unknown DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/absent"
  python3 "$2/journey.py" missing
else
  export XDG_CURRENT_DESKTOP=GNOME
  dbus-run-session -- bash -euc '
    printf "%s" "$(openssl rand -hex 24)" | timeout 15s gnome-keyring-daemon --unlock --components=secrets >/dev/null
    printf "%s" probe | timeout 10s secret-tool store --label="Test" desktop check
    test "$(timeout 10s secret-tool lookup desktop check)" = probe
    timeout 10s secret-tool clear desktop check
    if [[ $2 == wayland ]]; then
      exec bash "$1/wayland.sh" "$1"
    fi
    python3 "$1/journey.py" "$2"
  ' keyring "$2" "$1"
fi
