#!/usr/bin/env bash
set -euo pipefail
export HOME="$1" XDG_CONFIG_HOME="$1/config" XDG_DATA_HOME="$1/share" XDG_CACHE_HOME="$1/cache"
export XDG_RUNTIME_DIR="$1/runtime"
install -d -m700 "$XDG_RUNTIME_DIR"
for attempt in 1 2; do
  /opt/tuturuuu-nightly/tuturuuu > "$HOME/window.log" 2>&1 &
  pid=$!
  trap 'kill -TERM "$pid" 2>/dev/null || true' EXIT
  if ! timeout 35s xdotool search --sync --all --onlyvisible --pid "$pid" --name 'Tuturuuu' >/dev/null; then
    grep -Eo 'FATAL:[a-zA-Z0-9_./:-]+|Startup failed|No usable sandbox|error while loading shared libraries' "$HOME/window.log" || true
    echo 'No visible Tuturuuu window' >&2
    exit 1
  fi
  kill -TERM "$pid"
  wait "$pid" || [[ $? == 143 ]]
  trap - EXIT
  echo "Visible packaged window $attempt"
done
