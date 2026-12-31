#!/usr/bin/env bash
set -euo pipefail
# Native Wayland only. Keep the working Secret Service session for this home.
unset DISPLAY XAUTHORITY
export XDG_SESSION_TYPE=wayland ELECTRON_OZONE_PLATFORM_HINT=auto
printf '%s\n' 'xwayland disable' 'output * mode 1440x1000' > "$HOME/sway.conf"
WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 \
  sway -c "$HOME/sway.conf" > "$HOME/sway.log" 2>&1 &
compositor=$!
trap 'kill "$compositor" 2>/dev/null || true' EXIT
export SWAYSOCK="$XDG_RUNTIME_DIR/sway-ipc.$UID.$compositor.sock"
for ((attempt = 0; attempt < 60; attempt++)); do
  kill -0 "$compositor"
  for socket in "$XDG_RUNTIME_DIR"/wayland-*; do
    if [[ -S $socket && -S $SWAYSOCK ]]; then
      export WAYLAND_DISPLAY="${socket##*/}"
      python3 "$1/journey.py" wayland
      exit 0
    fi
  done
  sleep 0.25
done
echo 'Headless Wayland compositor did not become ready' >&2
exit 1
