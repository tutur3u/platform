# Only source a copy with all launch, signature, process and cleanup hooks
# replaced. The fixture never invokes an OS installer or touches a real app.
set -eu
umask 077
root="$1"
script="$2"
nonce=0123456789abcdef0123456789abcdef
[ -d "$root" ] && [ -f "$script" ] || exit 2
cd "$root"
helper="$root/stubbed.sh"
/usr/bin/sed \
  -e 's|/bin/rmdir |fixture_claim |g' \
  -e 's|^open_cmd=/usr/bin/open$|open_cmd=fixture_open|' \
  -e 's|^codesign_cmd=/usr/bin/codesign$|codesign_cmd=fixture_codesign|' \
  -e 's|^pgrep_cmd=/usr/bin/pgrep$|pgrep_cmd=fixture_pgrep|' \
  -e 's|^stat_cmd=/usr/bin/stat$|stat_cmd=fixture_stat|' \
  -e 's|^move_cmd=/bin/mv$|move_cmd=fixture_move|' \
  -e 's|^parent_alive().*$|parent_alive() { return 1; }|' \
  -e 's|^launch_running().*$|launch_running() { fixture_running; }|' \
  -e 's|^timestamp().*$|timestamp() { echo 2026-01-01T00:00:00Z; }|' \
  -e 's|^pause().*$|pause() { :; }|' \
  -e 's|^remove_staging().*$|remove_staging() { fixture_remove; }|' \
  "$script" > "$helper"
for pattern in open_cmd=fixture_open codesign_cmd=fixture_codesign \
  pgrep_cmd=fixture_pgrep stat_cmd=fixture_stat move_cmd=fixture_move; do
  /usr/bin/grep -Fxq "$pattern" "$helper" || exit 2
done
if /usr/bin/grep -E '(/usr/bin/(open|codesign|pgrep|stat)|/bin/(rm|mv|sleep|date)|kill )' "$helper"; then
  exit 2
fi
fixture_open() {
  [ "$1" = -W ] || return 93
  if [ "${2:-}" = --env ]; then
    [ "$3" = "TUTURUUU_UPDATE_LAUNCH=$nonce" ] || return 92
    shift 2
    [ "$2" = "$target" ] && [ "$(/bin/cat "$2/version")" = new ] || return 94
    printf 'new\n' >> "$log"
    [ "$(/bin/cat "$active/pending")" = "$(printf '%s\n' "$tag" "$attempt" "$nonce")" ] ||
      return 95
    case "$scenario" in
      healthy|rotate|second) : > "$active/healthy-$nonce" ;;
      early|crash-both|crash-restore|relaunch|unknown|timeout|boundary|lost) : ;;
      stale|stale-timeout) : > "$active/healthy-fedcba9876543210fedcba9876543210" ;;
      *) return 1 ;;
    esac
  else
    shift
    [ "$(/bin/cat "$1/version")" = old ] || return 96
    if [ "$1" = "$backup" ]; then
      printf 'fallback\n' >> "$log"
    elif [ "$1" = "$target" ]; then
      printf 'old\n' >> "$log"
    else
      return 97
    fi
    [ "$scenario" != refuse-both ] || return 1
  fi
  return 0
}
fixture_running() {
  # Healthy originals and an unconfirmed replacement simulate a live
  # launcher. Drain the fake without probing or signalling any process.
  if [ "$scenario" != timeout ] && [ "$scenario" != stale-timeout ] &&
     [ "$scenario" != boundary ] && [ "$scenario" != lost ]; then
    [ -n "${old:-}" ] || return 1
    case "$scenario" in refuse-both|crash-both) return 1 ;; esac
  fi
  if [ ! -f "$root/$scenario/drained" ]; then
    wait "$launcher" || exit 98
    : > "$root/$scenario/drained"
  fi
  return 0
}
fixture_codesign() {
  for bundle; do :; done
  if [ "$1" = --verify ]; then
    [ "$*" = "--verify --deep --strict $bundle" ] || return 1
    [ ! -e "$bundle/unsigned" ]
    return
  fi
  [ "$*" = "-d --verbose=4 $bundle" ] || return 1
  /bin/cat "$bundle/details" >&2
}
fixture_pgrep() {
  [ "$*" = '-x Tuturuuu' ] || return 2
  if [ -s "$log" ]; then
    case "$scenario" in relaunch) return 0 ;; unknown) return 2 ;; esac
  fi
  return 1
}
fixture_stat() {
  if [ "$scenario" = volume ] && [ "$3" = "$recovery" ]; then
    printf '2\n'
  else
    printf '1\n'
  fi
}
fixture_move() {
  case "$scenario:$2:$3" in
    "park:$target:$replacement"|"backup:$target:$backup"|\
    "replace:$replacement:$target"|"restore:$backup:$target"|\
    "crash-restore:$backup:$target") return 1 ;;
  esac
  if [ "$3" = "$recovery/last-failure" ]; then
    case "$scenario" in boundary|lost) : > "$active/healthy-$nonce" ;; esac
  fi
  /bin/mv "$@"
}
fixture_claim() {
  /bin/rmdir "$1" || return 1
  if [ "$scenario" = lost ]; then
    # The app won and a second helper has already acquired active.
    /bin/mv "$active" "$staging/probe" || exit 96
    /bin/mkdir "$active" || exit 96
    : > "$active/other-launch"
    return 1
  fi
}
fixture_remove() {
  [ "$staging" = "$apps/.tuturuuu-update-$attempt" ] &&
    /bin/mv "$staging" "$root/$scenario/cleaned"
}
bundle_at() {
  /bin/mkdir "$1"
  printf '%s\n' "$2" > "$1/version"
  printf 'Identifier=com.tuturuuu.app.mobile\nTeamIdentifier=ABCDE12345\n' \
    > "$1/details"
}
version_at() {
  if [ -f "$1/version" ]; then /bin/cat "$1/version"; else printf -- '-'; fi
}
check_case() {
  scenario="$1"
  want="$2"
  apps="$root/$scenario/Mock Apps"
  target="$apps/Tuturuuu.app"
  staging="$apps/.tuturuuu-update-x"
  replacement="$staging/Tuturuuu.app"
  recovery="$apps/.tuturuuu-desktop-recovery"
  backup="$recovery/previous.app"
  support="$root/$scenario/support"
  log="$root/$scenario/opens"
  prior=0
  /bin/mkdir -p "$recovery" "$staging" "$support"
  printf '%s' "$target" > "$recovery/owner"
  : > "$log"
  bundle_at "$target" old
  bundle_at "$replacement" new
  case "$scenario" in
    unsigned) : > "$replacement/unsigned" ;;
    team) printf 'Identifier=com.tuturuuu.app.mobile\nTeamIdentifier=XXXXX12345\n' > "$replacement/details" ;;
    identifier) printf 'Identifier=comXtuturuuuXappXmobile\nTeamIdentifier=ABCDE12345\n' > "$replacement/details" ;;
    occupied) bundle_at "$backup" older ;;
    rotate|rotate-fail) bundle_at "$backup" older; prior=1 ;;
    active) /bin/mkdir "$recovery/active" ;;
    owner) printf 'other' > "$recovery/owner" ;;
  esac
  rc=0
  (
    set +e
    set -- 123 "$target" "$replacement" "$backup" ABCDE12345 "$staging" \
      desktop-v2.0.0 "$prior" "$support" "$nonce"
    . "$helper"
  ) || rc=$?
  opens=$(/usr/bin/tr '\n' ',' < "$log")
  reason=-
  if [ -f "$recovery/last-failure" ]; then
    reason=$(/usr/bin/sed -n '2p' "$recovery/last-failure")
    [ "$(/usr/bin/sed -n '1p' "$recovery/last-failure")" = desktop-v2.0.0 ]
    /usr/bin/grep -Eq '^[0-9-]+T[0-9:]+Z$' "$recovery/last-failure"
    [ -f "$support/Tuturuuu-update-x-$reason.txt" ]
  fi
  lock=clear
  if [ -d "$recovery/active" ]; then lock=held; fi
  actual="$rc $(version_at "$target") $(version_at "$backup") $(version_at "$replacement") $opens $reason $lock"
  if [ "$actual" != "$want" ]; then
    printf 'FAIL %s got [%s] want [%s]\n' "$scenario" "$actual" "$want"
    exit 1
  fi
  if [ "$scenario" = boundary ]; then
    [ -f "$staging/probe/healthy-$nonce" ] || exit 1
  elif [ "$scenario" = lost ]; then
    [ -f "$recovery/active/other-launch" ] || exit 1
  elif [ "$rc" = 0 ]; then
    [ ! -e "$staging" ] && [ -d "$root/$scenario/cleaned" ] || exit 1
  fi
  [ ! -e "$backup/Tuturuuu.app" ]
  printf 'PASS %s [%s]\n' "$scenario" "$actual"
}
if [ "${3:-}" = second ]; then
  scenario=second
  apps="$root/timeout/Mock Apps"
  recovery="$apps/.tuturuuu-desktop-recovery"
  target="$apps/Tuturuuu.app"
  backup="$recovery/previous.app"
  staging="$apps/.tuturuuu-update-y"
  replacement="$staging/Tuturuuu.app"
  support="$root/timeout/support"
  log="$root/timeout/opens"
  [ ! -e "$recovery/active" ] && [ "$(version_at "$backup")" = old ] || exit 1
  [ -f "$apps/.tuturuuu-update-x/probe/healthy-$nonce" ] || exit 1
  nonce=11111111111111111111111111111111
  /bin/mkdir "$staging" "$root/second"
  bundle_at "$replacement" new
  : > "$replacement/second"
  (
    set +e
    set -- 123 "$target" "$replacement" "$backup" ABCDE12345 "$staging" \
      desktop-v2.0.1 1 "$support" "$nonce"
    . "$helper"
  )
  [ -f "$target/second" ] && [ ! -e "$backup/second" ] || exit 1
  [ ! -e "$recovery/active" ] && [ "$(version_at "$backup")" = new ] || exit 1
  [ "$(version_at "$root/second/cleaned/retired.app")" = old ] || exit 1
  printf 'PASS second\n'
  exit 0
fi
# Exit status, target, backup, staged copy, launch order, reason, lock.
check_case healthy       '0 new old - new, - clear'
check_case rotate        '0 new old - new, - clear'
check_case refuse        '1 old - new new,old, open-refused clear'
check_case rotate-fail   '1 old older new new,old, open-refused clear'
check_case refuse-both   '1 old - new new,old, open-refused-original-refused clear'
check_case restore       '1 - old new new,fallback, open-refused-restore-failed held'
check_case park          '1 new old - new,fallback, open-refused-park-failed held'
check_case unsigned      '1 old - new old, identity clear'
check_case team          '1 old - new old, identity clear'
check_case identifier    '1 old - new old, identity clear'
check_case occupied      '1 old older new old, backup-occupied clear'
check_case backup        '1 old - new old, backup-failed clear'
check_case volume        '1 old - new old, backup-failed clear'
check_case replace       '1 old - new old, replace-failed clear'
check_case early         '1 old - new new,old, early-crash clear'
check_case crash-both    '1 old - new new,old, early-crash-original-exited clear'
check_case crash-restore '1 - old new new,fallback, early-crash-restore-failed held'
check_case stale         '1 old - new new,old, early-crash clear'
check_case relaunch      '1 new old - new, early-crash-relaunch-held held'
check_case unknown       '1 new old - new, early-crash-relaunch-held held'
check_case timeout       '1 new old - new, launch-unconfirmed held'
check_case active        '1 old - new  - held'
check_case owner         '1 old - new  - clear'

check_case stale-timeout '1 new old - new, launch-unconfirmed held'
check_case boundary      '0 new old - new, launch-unconfirmed clear'
check_case lost          '1 new old - new, launch-unconfirmed held'
