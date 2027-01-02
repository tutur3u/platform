#!/bin/bash
# Usage inside xvfb-run, with an empty HOME: session.sh MODE OUT. Opens the
# installed app with the password store in one state. Only a healthy store may be
# admitted. In every other state nothing of an account may be kept.
#   store      GNOME Keyring, unlocked
#   none       no password store at all
#   locked     GNOME Keyring locked, its question left unanswered
#   dismissed  GNOME Keyring locked, its question dismissed
#   kwallet    KDE without a set-up wallet, its question dismissed
set -euo pipefail
mode=$1
out=$2
cd "$HOME"
export XDG_CONFIG_HOME="$HOME/config" XDG_DATA_HOME="$HOME/data"
unlock() {
  printf %s "$1" |
    timeout 15s gnome-keyring-daemon --unlock --components=secrets >/dev/null
}
if [[ ${3-} != inside ]]; then
  export XDG_CURRENT_DESKTOP=GNOME
  case $mode in
    none)
      export XDG_CURRENT_DESKTOP=unknown DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/absent"
      exec bash "$0" "$mode" "$out" inside
      ;;
    kwallet) export XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=5 ;;
  esac
  if [[ $mode == locked || $mode == dismissed ]]; then
    # A first session makes the keyring. The app meets it locked in a new one.
    secret=$(openssl rand -hex 24)
    printf %s "$secret" | dbus-run-session -- bash -euc '
      timeout 15s gnome-keyring-daemon --unlock --components=secrets >/dev/null
      printf probe | timeout 10s secret-tool store --label=Test desktop check
    '
  fi
  exec dbus-run-session -- bash "$0" "$mode" "$out" inside
fi
case $mode in
  store) unlock "$(openssl rand -hex 24)" ;;
  locked | dismissed)
    gnome-keyring-daemon --start --components=secrets >/dev/null
    ;;
esac
running() { pgrep -f '^/opt/tuturuuu-desktop/tuturuuu' >/dev/null; }

openbox >wm.log 2>&1 &
wm=$!
/opt/tuturuuu-desktop/tuturuuu >app.log 2>&1 &
trap 'kill "$wm" 2>/dev/null || true; pkill -f "^/opt/tuturuuu-desktop/" || true' EXIT
sleep 20
if [[ $mode == dismissed || $mode == kwallet ]]; then
  import -window root "$out/linux-$mode-question.png"
  # A question may come once for each of the two stores.
  for _ in 1 2 3; do
    xdotool key Escape || true
    sleep 5
  done
fi
sleep 10
import -window root "$out/linux-$mode.png"

mark=$(find "$HOME" -name kept-by-system-store)
# Every kept cookie has to be sealed with the store's own key.
weak=$(python3 - "$HOME" <<'PY'
import pathlib, sqlite3, sys
weak = 0
for path in pathlib.Path(sys.argv[1]).rglob('Cookies'):
    db = sqlite3.connect(f'file:{path}?mode=ro', uri=True)
    for (value,) in db.execute('select encrypted_value from cookies'):
        weak += bool(value) and not bytes(value).startswith(b'v11')
print(weak)
PY
)
[[ $weak == 0 ]] || { echo "$mode: $weak cookies sealed without the store's key"; exit 1; }
if [[ $mode == store ]]; then
  running || { echo 'The app is not running'; tail -20 app.log; exit 1; }
  [[ -n $mark ]] || { echo 'The app did not admit the password store'; tail -20 app.log; exit 1; }
  echo 'store: the app opened and admitted the password store'
else
  [[ -z $mark ]] || { echo "$mode: the app admitted the password store"; exit 1; }
  [[ -z $(find "$HOME" \( -name Partitions -o -name Cookies \)) ]] || { echo "$mode: an account store was made"; exit 1; }
  if running; then state='is still open'; else state='has closed'; fi
  echo "$mode: nothing of an account was kept; the app $state"
fi
pkill -f '^/opt/tuturuuu-desktop/' || true
for ((tries = 0; tries < 60; tries += 1)); do
  running || exit 0
  sleep 0.5
done
echo 'The app did not end'
exit 1
