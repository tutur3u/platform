#!/bin/sh
set -eu

# Only Ubuntu hosts enforcing the user namespace restriction need this profile.
profile=/usr/share/tuturuuu-nightly/apparmor.profile
link=/etc/apparmor.d/tuturuuu-nightly
parser=/sbin/apparmor_parser
case "$1" in
  configure)
    [ -f /etc/apparmor.d/abi/4.0 ] && [ -x "$parser" ] &&
      [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] &&
      [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" = 1 ] ||
      exit 0
    "$parser" -Q -T "$profile" || exit 0
    if [ ! -e "$link" ] && [ ! -L "$link" ]; then
      ln -s "$profile" "$link"
    fi
    [ "$(readlink "$link")" = "$profile" ] || exit 0
    "$parser" -r -T "$profile"
    ;;
  remove|deconfigure)
    # Leave the policy in place during upgrades and preserve local replacements.
    [ "$(readlink "$link")" = "$profile" ] || exit 0
    if [ -x "$parser" ] && [ -r /sys/kernel/security/apparmor/profiles ] &&
      grep -q '^tuturuuu-nightly ' /sys/kernel/security/apparmor/profiles; then
      "$parser" -R "$profile"
    fi
    unlink "$link"
    ;;
esac
