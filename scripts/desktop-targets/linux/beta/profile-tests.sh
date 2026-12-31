#!/usr/bin/env bash
# Sourced by prove.sh only inside the disposable GitHub-hosted Linux job.
set -euo pipefail
[[ $RUNNER_ENVIRONMENT == github-hosted && $GITHUB_ACTIONS == true && $(id -u) != 0 ]]
[[ $GITHUB_REPOSITORY == tutur3u/platform && $RUNNER_OS == Linux && $RUNNER_ARCH == X64 ]]
setting=kernel.apparmor_restrict_unprivileged_userns
profiles=/sys/kernel/security/apparmor/profiles
profile=/usr/share/tuturuuu-desktop/apparmor.profile
original=$(sysctl -n "$setting")
[[ $original == 0 || $original == 1 ]]
echo "Original $setting=$original"

restriction() {
  sudo sysctl -w "$setting=$1" || return 1
  [[ $(sysctl -n "$setting") == "$1" ]]
}

cleanup() {
  local status=$?
  restriction "$original" || status=1
  rm -rf -- "$sandbox"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

no_profile() {
  [[ ! -e $policy && ! -L $policy ]]
  if sudo grep -q '^tuturuuu-desktop ' "$profiles"; then
    echo 'Unexpected loaded Tuturuuu Desktop profile' >&2
    return 1
  else
    [[ $? == 1 ]]
  fi
}

installed() {
  [[ $(sysctl -n "$setting") == "$1" ]]
  [[ $(readlink "$policy") == "$profile" ]]
  sudo grep '^tuturuuu-desktop ' "$profiles"
  diff -u - "$profile" <<'PROFILE'
abi <abi/4.0>,
include <tunables/global>

profile tuturuuu-desktop /opt/tuturuuu-desktop/tuturuuu flags=(unconfined) {
  userns,
}
PROFILE
  cat "$profile"
  stat -c '%U %G %a %n' /opt /usr/share
  echo 'GitHub image parent directory modes are reported only. Package-owned paths are checked.'
  python3 "$tools/check_permissions.py"
  for path in /opt/tuturuuu-desktop "$app" /usr/share/tuturuuu-desktop "$profile"; do
    [[ ! -L $path && ! -w $path && $(stat -c %u "$path") == 0 ]]
    (( (8#$(stat -c %a "$path") & 0022) == 0 ))
    stat -c '%U %G %a %n' "$path"
  done
  [[ -x $app && ! -u $app ]]
  local helper=/opt/tuturuuu-desktop/chrome-sandbox
  [[ -f $helper && -x $helper && ! -L $helper && ! -u $helper ]]
  cmp "$staged/release/linux-unpacked/chrome-sandbox" "$helper"
  stat -c '%U %G %a %n' "$helper"
  cmp "$staged/release/linux-unpacked/tuturuuu" "$app"
}

remove_package() {
  sudo dpkg --remove tuturuuu-desktop
  [[ ! -e $app && ! -L $app && ! -e $profile && ! -L $profile ]]
  [[ ! -e /opt/tuturuuu-desktop && ! -e /usr/share/tuturuuu-desktop ]]
  no_profile
  echo 'Package removed, profile file, link and loaded policy gone'
}

# Use the identical data archive and the install hooks from the conditional
# installer. The control package stays in the temporary test directory.
old_installer() (
  cd "$sandbox"
  dpkg-deb --control "$deb" control
  echo "be99b79299507972abb7314df3251a8bc42b7ca969f8f4834afc2e7474802744  $tools/../policy.sh" | sha256sum -c -
  sed 's/tuturuuu-nightly/tuturuuu-desktop/g' "$tools/../policy.sh" > control/postinst
  install -m755 control/postinst control/prerm
  tar --owner=0 --group=0 -C control -czf control.tar.gz .
  data=$(ar t "$deb" | grep -E '^data\.tar\.(xz|gz|zst)$')
  ar p "$deb" debian-binary > debian-binary
  ar p "$deb" "$data" > "$data"
  ar rc old.deb debian-binary control.tar.gz "$data"
  cmp <(ar p "$deb" "$data") <(ar p old.deb "$data")
)

counter_check() {
  old_installer
  restriction 0
  sudo dpkg -i "$sandbox/old.deb"
  restriction 1
  no_profile
  cmp "$staged/release/linux-unpacked/tuturuuu" "$app"
  local helper=/opt/tuturuuu-desktop/chrome-sandbox
  [[ -x $helper && ! -u $helper && ! -L $helper ]]
  local home="$sandbox/control-home" status=0
  mkdir -m700 "$home" "$home/runtime"
  sudo unshare --net -- bash -ec '
    ip link set lo up
    ulimit -c 0
    exec runuser -u "$1" -- env -i PATH=/usr/bin:/bin HOME="$2" LANG=C.UTF-8 \
      XDG_RUNTIME_DIR="$2/runtime" XDG_CURRENT_DESKTOP=GNOME \
      timeout 25s xvfb-run -a dbus-run-session -- "$3"
  ' proof "$(id -un)" "$home" "$app" > "$home/result" 2>&1 || status=$?
  # Chromium 156, sandbox/linux/suid/client/setuid_sandbox_host.cc.
  local expected='The SUID sandbox helper binary was found, but is not configured correctly.'
  expected+=" Rather than run without sandboxing I'm aborting now. You need to make sure that $helper is owned by root and has mode 4755."
  if [[ $status == 0 || $status == 124 ]] || ! grep -Fq -- "$expected" "$home/result"; then
    echo "Counter-check inconclusive: unexpected Chromium result (exit $status)" >&2
    tail -n 12 "$home/result" | LC_ALL=C tr -cd '\11\12\40-\176' | cut -c1-400 | sed 's/^/Chromium: /' >&2
    return 1
  fi
  echo 'Conditional installer failed at the Chromium sandbox after restrictions were enabled'
  remove_package
}

cancel_removal() {
  sudo /var/lib/dpkg/info/tuturuuu-desktop.prerm remove
  no_profile
  sudo /var/lib/dpkg/info/tuturuuu-desktop.postinst abort-remove
  installed 1
  echo 'Cancelled removal restored the link and loaded profile'
}

foreign_file() {
  local fixture="$sandbox/foreign" log="$sandbox/foreign.log"
  no_profile
  printf '# Unrelated test file %s\n' "$RANDOM" > "$fixture"
  sudo bash -ec 'set -C; cat "$1" > "$2"' proof "$fixture" "$policy"
  if sudo dpkg -i "$deb" > "$log" 2>&1; then
    echo 'Installation unexpectedly accepted a foreign file with restrictions enabled' >&2
    return 1
  fi
  grep -Fx 'Tuturuuu Desktop: The AppArmor profile location is already in use.' "$log"
  [[ -f $policy && ! -L $policy ]]
  sudo cmp "$fixture" "$policy"
  restriction 0
  sudo dpkg --configure tuturuuu-desktop > "$log" 2>&1
  restriction 1
  grep -Fx 'Tuturuuu Desktop warning: The AppArmor profile location is already in use.' "$log"
  [[ -f $policy && ! -L $policy ]]
  sudo cmp "$fixture" "$policy"
  sudo dpkg --remove tuturuuu-desktop
  [[ -f $policy && ! -L $policy ]]
  sudo cmp "$fixture" "$policy"
  sudo unlink "$policy"
  no_profile
  echo 'Both installation paths and removal preserved the foreign file'
}

profile_lifecycle() {
  sudo dpkg -i "$deb" | tee "$sandbox/reinstall.log"
  grep -Fq 'AppArmor profile loaded (-r).' "$sandbox/reinstall.log"
  installed 1
  cancel_removal
  remove_package
  foreign_file
  # Hide ABI support only in the test installation's private mount namespace.
  sudo unshare --mount --propagation private -- bash -ec '
    mount -t tmpfs tmpfs /etc/apparmor.d/abi
    test ! -e /etc/apparmor.d/abi/4.0
    dpkg -i "$1"
  ' proof "$deb"
  [[ -x $app && -f $profile ]]
  no_profile
  echo 'Installation without ABI support succeeded without activating a profile'
  remove_package
  counter_check
  restriction 0
  sudo dpkg -i "$deb"
  [[ $(sysctl -n "$setting") == 0 ]]
  sudo grep '^tuturuuu-desktop ' "$profiles"
  restriction 1
  installed 1
  run_session create transition
  echo 'Fresh desktop launch passed after enabling namespace restrictions'
  remove_package
}
