#!/usr/bin/env bash
set -euo pipefail
[[ $RUNNER_ENVIRONMENT == github-hosted && $(id -u) != 0 ]]
tools=$(realpath "$(dirname "$0")")
deb=$(realpath "$1")
version=$2
engine=$3
staged=$4
app=/opt/tuturuuu-desktop/tuturuuu
policy=/etc/apparmor.d/tuturuuu-desktop
[[ ! -e $app && ! -e $policy && ! -L $policy ]]
[[ $(dpkg-deb -f "$deb" Package) == tuturuuu-desktop ]]
[[ $(dpkg-deb -f "$deb" Version) == "$version" ]]
[[ $(dpkg-deb -f "$deb" Architecture) == amd64 ]]
dpkg-deb --fsys-tarfile "$deb" | tar tf - > files
if grep -E '^\./(etc/apt|usr/share/keyrings|opt/tuturuuu/|usr/lib/tuturuuu/|home/)|com\.tuturuuu\.app\.mobile' files; then
  exit 1
fi
modes=(BUN_OPTIONS BUN_INSPECT_PRELOAD BUN_BE_BUN BUN_INSTALL_CACHE_DIR missing available wayland)
sandbox=$(mktemp -d)
source "$tools/profile-tests.sh"
no_profile
restriction 1
for mode in "${modes[@]}" transition; do
  home="$sandbox/$mode"
  mkdir -m700 "$home" "$home/runtime"
  mkdir -p "$home/data/com.tuturuuu.app.mobile"
  printf preserved > "$home/data/com.tuturuuu.app.mobile/sentinel"
done
sudo apt-get update -qq
sudo apt-get install -y --no-install-recommends apparmor xvfb xauth xdotool x11-utils openbox \
  dbus-x11 gnome-keyring libsecret-tools tesseract-ocr-eng tesseract-ocr imagemagick sway grim lsof procps
[[ -x /sbin/apparmor_parser && -f /etc/apparmor.d/abi/4.0 ]]
sudo apt-get install -y --no-install-recommends "$deb"
[[ $(dpkg-query -W -f='${Version}' tuturuuu-desktop) == "$version" ]]
installed 1
(cd "$staged" && node "$tools/../../beta/fuses.mjs" "$app")
if [[ $engine == none ]]; then
  [[ ! -e /opt/tuturuuu-desktop/resources/lumen ]]
else
  test -x /opt/tuturuuu-desktop/resources/lumen/lumen
  echo "$engine  /opt/tuturuuu-desktop/resources/lumen/lumen" | sha256sum -c -
  test -x /bin/ps
  test -x /usr/bin/lsof
  dpkg-query -W -f='${Package} ${Version}\n' lsof procps
  node_bin=$(realpath "$(command -v node)")
  test -x "$node_bin"
  mkdir -m700 "$sandbox/engine"
  echo 'Linux installed engine checks on loopback only'
  sudo unshare --net -- bash -ec '
    ip link set lo up
    exec runuser -u "$1" -- env -i PATH=/usr/bin:/bin HOME="$2" TMPDIR="$2" LANG=C.UTF-8 \
      "$3" "$4/../../beta/real-native.mjs" "$5" /opt/tuturuuu-desktop/resources/lumen/lumen
  ' proof "$(id -un)" "$sandbox/engine" "$node_bin" "$tools" "$staged"
fi
# Chromium normally refuses root before Electron can run the application gate.
sudo unshare --net -- env -i PATH=/usr/bin:/bin LANG=C.UTF-8 bash -eu <<'ROOT'
ulimit -c 0
HOME=$(mktemp -d)
export HOME
cd "$HOME"
trap 'rm -rf -- "$HOME"' EXIT
status=0
timeout 25s xvfb-run -a /opt/tuturuuu-desktop/tuturuuu >root.log 2>&1 || status=$?
[[ $status != 0 && $status != 124 ]]
grep -Fiq 'Running as root without --no-sandbox is not supported' root.log
[[ ! -e "$HOME/.config/Tuturuuu Desktop/Partitions" && ! -e "$HOME/.config/Tuturuuu Desktop/This Mac" && ! -e "$HOME/.config/Tuturuuu Desktop/Lumen" ]]
echo 'Chromium refused root before desktop admission'
ROOT
# All desktop sessions run without external network access or runner credentials.
run_session() {
  local mode=$1 home="$sandbox/$2" limit start result
  echo "Linux installed desktop check: $mode"
  limit=300s
  if [[ $mode == available ]]; then limit=600s; fi
  start=$SECONDS
  result=0
  sudo unshare --net -- bash -ec '
    ip link set lo up
    display=()
    if [[ $4 != wayland ]]; then
      display=(xvfb-run -a -s "-screen 0 1440x1000x24")
    fi
    exec runuser -u "$1" -- env -i PATH=/usr/bin:/bin HOME="$2" LANG=C.UTF-8 PLANNER_ENGINE="$5" \
      XDG_RUNTIME_DIR="$2/runtime" XDG_CONFIG_HOME="$2/config" XDG_DATA_HOME="$2/data" \
      XDG_CACHE_HOME="$2/cache" timeout "$6" "${display[@]}" \
      bash "$3/session.sh" "$4" "$3"
  ' proof "$(id -un)" "$home" "$tools" "$mode" "$engine" "$limit" || result=$?
  echo "Linux session $mode took $((SECONDS-start))s"
  if ((result)); then exit "$result"; fi
}
for mode in "${modes[@]}"; do
  run_session "$mode" "$mode"
done
profile_lifecycle
for mode in "${modes[@]}" transition; do
  [[ $(cat "$sandbox/$mode/data/com.tuturuuu.app.mobile/sentinel") == preserved ]]
done
find "$sandbox/available/config/Tuturuuu Desktop/This Mac" -name mac.db -size +0c | grep -q .
echo 'Linux Beta installation, offline restart and removal passed'
