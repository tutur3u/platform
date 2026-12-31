#!/bin/sh
set -eu

profile=/usr/share/tuturuuu-desktop/apparmor.profile
link=/etc/apparmor.d/tuturuuu-desktop
parser=/sbin/apparmor_parser
profiles=/sys/kernel/security/apparmor/profiles
restriction=/proc/sys/kernel/apparmor_restrict_unprivileged_userns

fail() {
  echo "Tuturuuu Desktop: $1" >&2
  exit 1
}

warn() {
  echo "Tuturuuu Desktop warning: $1" >&2
}

running() {
  [ "$(cat /sys/module/apparmor/parameters/enabled 2>/dev/null)" = Y ]
}

ours() {
  [ "$(readlink -n "$link"; printf .)" = "$profile." ]
}

registration_failed() {
  if [ "$(cat "$restriction" 2>/dev/null)" = 1 ]; then
    if [ "$action" = -a ] && ours; then unlink "$link"; fi
    fail "$1"
  fi
  # Retain a new link so AppArmor can load the profile at the next boot.
  warn "$1"
  exit 0
}

case "$1" in
  configure|abort-remove|abort-deconfigure|abort-upgrade)
    # The host can enable namespace restrictions after installation.
    [ -f /etc/apparmor.d/abi/4.0 ] && [ -x "$parser" ] || exit 0
    action=-r
    if [ -e "$link" ] || [ -L "$link" ]; then
      ours || registration_failed 'The AppArmor profile location is already in use.'
    else
      ln -sT "$profile" "$link" 2>/dev/null || registration_failed 'Cannot link the AppArmor profile.'
      action=-a
    fi
    if running; then
      if ! "$parser" "$action" -T "$profile" >/dev/null 2>&1; then
        if [ "$action" = -a ]; then
          registration_failed 'AppArmor refused the profile. If an old copy is still loaded, restart the computer and retry installation.'
        fi
        registration_failed 'AppArmor refused the application profile.'
      fi
      echo "Tuturuuu Desktop: AppArmor profile loaded ($action)."
    fi
    ;;
  remove|deconfigure)
    ours || exit 0
    if [ ! -x "$parser" ]; then
      warn 'The AppArmor parser is missing. Restart the computer to clear any loaded profile.'
    elif running && [ -e "$profiles" ]; then
      if grep -q '^tuturuuu-desktop ' "$profiles" 2>/dev/null; then
        "$parser" -R "$profile" >/dev/null 2>&1 || fail 'Cannot unload the AppArmor profile.'
      else
        [ "$?" = 1 ] || fail 'Cannot check the loaded AppArmor profiles.'
      fi
    fi
    unlink "$link"
    ;;
esac
