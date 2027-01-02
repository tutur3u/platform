#!/bin/bash
# Usage inside xvfb-run, with an empty HOME: session.sh MODE OUT PROBE. Opens the
# installed app with the password store in one state. Only a healthy store may be
# admitted. In every other state the app has to say why, keep nothing of an
# account and end.
#   store      GNOME Keyring, unlocked
#   second     unlocked, but the call that only the second store makes is denied
#   none       no password store at all
#   locked     GNOME Keyring locked, its question left unanswered
#   dismissed  GNOME Keyring locked, its question dismissed
#   kwallet    KDE without a set-up wallet, its question dismissed
set -euo pipefail
mode=$1
out=$2
probe=$3
cd "$HOME"
export XDG_CONFIG_HOME="$HOME/config" XDG_DATA_HOME="$HOME/data"
unlock() {
  printf %s "$1" |
    timeout 15s gnome-keyring-daemon --unlock --components=secrets >/dev/null
}
if [[ ${4-} != inside ]]; then
  export XDG_CURRENT_DESKTOP=GNOME
  bus=(dbus-run-session)
  case $mode in
    none)
      export XDG_CURRENT_DESKTOP=unknown DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/absent"
      exec bash "$0" "$mode" "$out" "$probe" inside
      ;;
    kwallet) export XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=5 ;;
    second)
      cat >bus.conf <<'CONF'
<busconfig>
  <type>session</type>
  <listen>unix:tmpdir=/tmp</listen>
  <auth>EXTERNAL</auth>
  <standard_session_servicedirs/>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow own="*"/>
    <deny send_destination="org.freedesktop.secrets" send_interface="org.freedesktop.DBus.Properties" send_member="Get"/>
  </policy>
</busconfig>
CONF
      bus+=("--config-file=$HOME/bus.conf")
      ;;
  esac
  if [[ $mode == locked || $mode == dismissed ]]; then
    # A first session makes the keyring. The app meets it locked in a new one.
    openssl rand -hex 24 | tr -d '\n' | dbus-run-session -- bash -euc '
      timeout 15s gnome-keyring-daemon --unlock --components=secrets >/dev/null
      printf probe | timeout 10s secret-tool store --label=Test desktop check
    '
  fi
  exec "${bus[@]}" -- bash "$0" "$mode" "$out" "$probe" inside
fi
case $mode in
  store | second) unlock "$(openssl rand -hex 24)" ;;
  locked | dismissed)
    gnome-keyring-daemon --start --components=secrets >/dev/null
    ;;
esac
if [[ $mode == second ]]; then
  # The first store's way in still works; the one call is refused.
  printf probe | timeout 10s secret-tool store --label=Test desktop check
  test "$(timeout 10s secret-tool lookup desktop check)" = probe
  if dbus-send --session --print-reply --dest=org.freedesktop.secrets \
    /org/freedesktop/secrets org.freedesktop.DBus.Properties.Get \
    string:org.freedesktop.Secret.Service string:Collections >/dev/null 2>&1; then
    echo 'second: the call is not denied'
    exit 1
  fi
fi
fail() {
  echo "$mode: $1"
  [[ ! -f app.log ]] || tail -20 app.log
  exit 1
}
if [[ $mode == second ]]; then
  PROBE_SECOND=1 PROBE_DATA="$HOME/second-probe" timeout 60s "$probe/electron" --no-sandbox ||
    fail 'the state is not the one where only the second store fails'
  rm -rf -- "$HOME/second-probe"
fi
running() { pgrep -f '^/opt/tuturuuu-desktop/tuturuuu' >/dev/null; }
ended() {
  for ((tries = 0; tries < 60; tries += 1)); do
    running || return 0
    sleep 0.5
  done
  return 1
}
# Takes a picture and says whether the screen shows these words.
shows() {
  import -window root "$out/linux-$1.png"
  tesseract "$out/linux-$1.png" - 2>/dev/null | tr '\n' ' ' | grep -Eqi "$2"
}
refusal='your sign.?in safe'
# The keyring's own question. The app's refusal names the keyring too, so its
# words must be absent from the same picture.
question='authentication required|login keyring'
asks() {
  shows "$1" "$question" || return 1
  ! tesseract "$out/linux-$1.png" - 2>/dev/null | tr '\n' ' ' | grep -Eqi "$refusal"
}

openbox >wm.log 2>&1 &
wm=$!
/opt/tuturuuu-desktop/tuturuuu >app.log 2>&1 &
app=$!
trap 'kill "$wm" 2>/dev/null || true; pkill -f "^/opt/tuturuuu-desktop/" || true' EXIT
sleep 30

if [[ $mode == kwallet ]]; then
  dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus \
    org.freedesktop.DBus.NameHasOwner string:org.kde.kwalletd5 | grep -q 'boolean true' ||
    fail 'the wallet service never started'
fi
case $mode in
  store)
    running || fail 'the app is not running'
    import -window root "$out/linux-store.png"
    ;;
  locked)
    asks locked || fail "the keyring's question is not on the screen"
    ;;
  dismissed | kwallet)
    if [[ $mode == dismissed ]]; then
      asks dismissed-question || fail 'no question from the keyring appeared'
    else
      import -window root "$out/linux-$mode-question.png"
    fi
    # A question may come once for each of the two stores. No key is pressed
    # once the app's own window is there, so that it stays open.
    for turn in 1 2 3; do
      if shows "$mode-$turn" "$refusal"; then break; fi
      xdotool key Escape || true
      sleep 5
    done
    shows "$mode" "$refusal" || fail 'the app does not say why it stops'
    ;;
  *)
    shows "$mode" "$refusal" || fail 'the app does not say why it stops'
    ;;
esac

mark=$(find "$HOME" -name kept-by-system-store)
if [[ $mode != store ]]; then
  [[ -z $mark ]] || fail 'the app admitted the password store'
  [[ -z $(find "$HOME" \( -name Partitions -o -name Cookies \)) ]] ||
    fail 'an account store was made'
else
  [[ -n $mark ]] || fail 'the app did not admit the password store'
fi

case $mode in
  # Only the app itself is asked: Chromium stops with a crash if its helpers
  # are killed under it.
  store) kill "$app" ;;
  # With the question unanswered, the app still has to end when asked.
  locked) kill "$app" ;;
  *) xdotool key Return ;;
esac
ended || fail 'the app did not end'
status=0
wait "$app" || status=$?
echo "$mode: the app ended with status $status"
case $status in
  133 | 134 | 139) fail 'the app crashed while ending' ;;
esac

if [[ $mode == store ]]; then
  # A cookie written by Electron itself, with cookies encrypted as in the app,
  # has to be sealed with the store's own key. So has any cookie of the app.
  PROBE_DATA="$HOME/cookie-probe" timeout 60s "$probe/electron" --no-sandbox
  python3 - "$HOME" <<'PY'
import pathlib, sqlite3, sys
home = pathlib.Path(sys.argv[1])
probed = 0
for path in home.rglob('Cookies'):
    db = sqlite3.connect(f'file:{path}?mode=ro', uri=True)
    for value, sealed in db.execute('select value, encrypted_value from cookies'):
        assert not value, f'A cookie is kept unsealed in {path}'
        assert bytes(sealed).startswith(b'v11'), f'A weak seal in {path}'
        probed += 'cookie-probe' in path.parts
assert probed, 'No cookie was written to look at'
PY
  echo 'store: the app was admitted and a cookie is sealed with the store key'
else
  echo "$mode: nothing of an account was kept; the app ended"
fi
