import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart' show visibleForTesting;
import 'package:mobile/features/desktop_update/desktop_macos_recovery.dart';

Future<ProcessResult> _run(String command, List<String> arguments) async {
  final result = await Process.run(
    command,
    arguments,
  ).timeout(const Duration(minutes: 2));
  if (result.exitCode != 0) {
    throw const FileSystemException('macOS update failed');
  }
  return result;
}

Future<String> _team(String app) async {
  final result = await _run('/usr/bin/codesign', ['-d', '--verbose=4', app]);
  final match = RegExp(
    r'^TeamIdentifier=([A-Z0-9]{10})$',
    multiLine: true,
  ).firstMatch(result.stderr.toString());
  if (match == null ||
      !result.stderr
          .toString()
          .split('\n')
          .contains('Identifier=com.tuturuuu.app.mobile')) {
    throw const FormatException('Unexpected app signing identity');
  }
  return match[1]!;
}

Future<void> installMacosDesktopUpdate(
  File image, {
  required String tag,
  required void Function() checkHandoff,
}) async {
  final state = MacosRecovery.current();
  final app = state.app;
  if (!state.installable) {
    throw const FileSystemException('Move Tuturuuu into Applications first');
  }
  await _run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app.path]);
  final team = await _team(app.path);
  final mount = await Directory.systemTemp.createTemp('tuturuuu-update-mount-');
  Directory? staging;
  var attached = false;
  var launched = false;
  try {
    await _run('/usr/sbin/spctl', [
      '--assess',
      '--type',
      'open',
      '--context',
      'context:primary-signature',
      image.path,
    ]);
    await _run('/usr/bin/hdiutil', [
      'attach',
      '-readonly',
      '-nobrowse',
      '-mountpoint',
      mount.path,
      image.path,
    ]);
    attached = true;
    final source = '${mount.path}/Tuturuuu.app';
    await _run('/usr/bin/codesign', ['--verify', '--deep', '--strict', source]);
    await _run('/usr/sbin/spctl', ['--assess', '--type', 'execute', source]);
    if (await _team(source) != team) {
      throw const FormatException('Publisher mismatch');
    }
    // Prepare on the destination volume, before quitting. A read-only or
    // unwritable installation fails here without changing the running app.
    staging = await app.parent.createTemp('.tuturuuu-update-');
    final replacement = '${staging.path}/Tuturuuu.app';
    await _run('/usr/bin/ditto', [source, replacement]);
    await _run('/usr/bin/codesign', [
      '--verify',
      '--deep',
      '--strict',
      replacement,
    ]);
    final recovery = state.directory;
    final marker = File('${recovery.path}/owner');
    if (FileSystemEntity.typeSync(recovery.path, followLinks: false) ==
        FileSystemEntityType.notFound) {
      await recovery.create();
      await marker.create(exclusive: true);
      await marker.writeAsString(app.path, flush: true);
    }
    final active = FileSystemEntity.typeSync(
      '${recovery.path}/active',
      followLinks: false,
    );
    if (!state.owned || active != FileSystemEntityType.notFound) {
      throw const FileSystemException('Recovery unavailable or in progress');
    }
    final previous = Directory('${recovery.path}/previous.app');
    final previousType = FileSystemEntity.typeSync(
      previous.path,
      followLinks: false,
    );
    final hasPrevious = previousType == FileSystemEntityType.directory;
    if (!hasPrevious && previousType != FileSystemEntityType.notFound) {
      throw const FileSystemException('Invalid recovery bundle');
    }
    // The helper keeps this copy until the replacement acknowledges.
    if (hasPrevious) {
      await _run('/usr/bin/codesign', [
        '--verify',
        '--deep',
        '--strict',
        previous.path,
      ]);
      if (await _team(previous.path) != team) {
        throw const FormatException('Recovery publisher mismatch');
      }
    }
    final helper = File('${staging.path}/install.sh');
    await helper.writeAsString(_macosScript, flush: true);
    await _run('/usr/bin/hdiutil', ['detach', mount.path]);
    attached = false;
    final random = Random.secure();
    final launch = List.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    checkHandoff();
    await Process.start('/bin/sh', [
      helper.path,
      '$pid',
      app.path,
      replacement,
      previous.path,
      team,
      staging.path,
      tag,
      if (hasPrevious) '1' else '0',
      image.parent.parent.path,
      launch,
    ], mode: ProcessStartMode.detached);
    launched = true;
  } finally {
    if (attached) {
      final detached = await Process.run('/usr/bin/hdiutil', [
        'detach',
        mount.path,
      ]);
      attached = detached.exitCode != 0;
    }
    if (!attached && mount.existsSync()) await mount.delete();
    if (!launched && staging != null && staging.existsSync()) {
      await staging.delete(recursive: true);
    }
  }
}

@visibleForTesting
const String macosInstallScript = _macosScript;

const _macosScript = r'''
set -u
umask 077
parent="$1"; target="$2"; replacement="$3"; backup="$4"; team="$5"
staging="$6"; tag="$7"; prior="$8"; support="$9"; launch="${10}"
recovery="${backup%/*}"
active="$recovery/active"
attempt="${staging##*/.tuturuuu-update-}"
retired="$staging/retired.app"
released="$active/released-$launch"
receipt="$active/healthy-$launch"
open_cmd=/usr/bin/open
codesign_cmd=/usr/bin/codesign
pgrep_cmd=/usr/bin/pgrep
stat_cmd=/usr/bin/stat
move_cmd=/bin/mv
parent_alive() { kill -0 "$parent" 2>/dev/null; }
launch_running() { kill -0 "$launcher" 2>/dev/null; }
pause() { /bin/sleep 1; }
timestamp() { /bin/date -u '+%Y-%m-%dT%H:%M:%SZ'; }
remove_staging() { /bin/rm -rf "$staging"; }
vacant() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
directory() { [ -d "$1" ] && [ ! -L "$1" ]; }
regular() { [ -f "$1" ] && [ ! -L "$1" ]; }
idle() {
  # A manual relaunch or a probe error must not trigger a live bundle move.
  "$pgrep_cmd" -x Tuturuuu >/dev/null 2>&1
  [ "$?" = 1 ]
}
identity_ok() {
  directory "$1" || return 1
  "$codesign_cmd" --verify --deep --strict "$1" || return 1
  details=$("$codesign_cmd" -d --verbose=4 "$1" 2>&1) || return 1
  printf '%s\n' "$details" | /usr/bin/grep -Fqx "TeamIdentifier=$team" || return 1
  printf '%s\n' "$details" | /usr/bin/grep -Fqx 'Identifier=com.tuturuuu.app.mobile'
}
move_bundle() {
  directory "$1" && vacant "$2" || return 1
  from=$("$stat_cmd" -f %d "$1") || return 1
  to=$("$stat_cmd" -f %d "${2%/*}") || return 1
  [ -n "$from" ] && [ "$from" = "$to" ] || return 1
  if [ "$1" = "$target" ]; then idle || return 1; fi
  "$move_cmd" -n "$1" "$2" && vacant "$1" && directory "$2"
}
record() {
  stamp=$(timestamp) || return 1
  note="$staging/failure-$1"
  (set -C; printf '%s\n' "$tag" "$1" "$stamp" > "$note") || return 1
  # Keep a diagnostic even when neither launch succeeds or the UI consumes it.
  if directory "$support"; then
    (set -C; printf '%s\n' "$tag" "$1" "$stamp" "$target" "$backup" "$staging" \
      > "$support/Tuturuuu-update-$attempt-$1.txt") || :
  fi
  last="$recovery/last-failure"
  if vacant "$last" || regular "$last"; then
    "$move_cmd" -f "$note" "$last"
  fi
}
finish() {
  # Close this exact attempt. Never clear an uncertain swap in place.
  move_bundle "$active" "$staging/probe"
}
original() {
  reason="$1"; old="$2"
  if [ "$old" = "$target" ] && directory "$retired"; then
    move_bundle "$retired" "$backup" || reason="$reason-prior-held"
  fi
  record "$reason"
  if [ "$old" = "$target" ]; then finish || :; fi
  if identity_ok "$old" && idle; then
    # The original may predate acknowledgements. Observe an immediate exit,
    # but never try to relaunch a second time.
    "$open_cmd" -W "$old" &
    launcher=$!
    left=25
    while launch_running && [ "$left" -gt 0 ]; do
      pause
      left=$((left - 1))
    done
    if ! launch_running; then
      if wait "$launcher"; then
        record "$reason-original-exited"
      else
        record "$reason-original-refused"
      fi
    fi
  else
    record "$reason-original-held"
  fi
  exit 1
}
restore() {
  if idle && move_bundle "$backup" "$target"; then
    original "$1" "$target"
  fi
  original "$1-restore-failed" "$backup"
}
matches() {
  directory "$recovery" && regular "$recovery/owner" &&
    [ "$(/bin/cat "$recovery/owner")" = "$target" ] &&
    directory "$active" && regular "$active/pending" &&
    [ "$(/bin/cat "$active/pending")" = "$(printf '%s\n' "$tag" "$attempt" "$launch")" ] &&
    directory "$staging" && directory "$target" && directory "$backup"
}
healthy() { regular "$receipt" && [ ! -s "$receipt" ] && matches; }
handoff() {
  # From publication onward only the winner of rmdir may finish. Both
  # participants publish first, then check the other side. This also covers
  # an acknowledgement arriving during the failure write.
  record launch-unconfirmed
  matches && /bin/mkdir "$released" || return 1
  if healthy && /bin/rmdir "$released" 2>/dev/null; then
    healthy && finish
    return
  fi
  return 1
}

while parent_alive; do pause; done
directory "$recovery" && regular "$recovery/owner" &&
  [ "$(/bin/cat "$recovery/owner")" = "$target" ] &&
  directory "$staging" || exit 1
case "$attempt" in ''|*[!a-zA-Z0-9_-]*) exit 1 ;; esac
case "$launch" in ''|*[!a-f0-9]*) exit 1 ;; esac
[ "${#launch}" = 32 ] || exit 1
/bin/mkdir "$active" || exit 1
if ! identity_ok "$target" || ! identity_ok "$replacement"; then
  original identity "$target"
fi
if ! idle; then
  record already-running
  finish
  exit 1
fi
if [ "$prior" = 1 ]; then
  identity_ok "$backup" && move_bundle "$backup" "$retired" ||
    original prior-failed "$target"
elif ! vacant "$backup"; then
  original backup-occupied "$target"
fi
move_bundle "$target" "$backup" || original backup-failed "$target"
move_bundle "$replacement" "$target" || restore replace-failed
failure=''
(set -C; printf '%s\n' "$tag" "$attempt" "$launch" > "$active/pending") ||
  failure=pending-failed
if [ -z "$failure" ]; then
  # -W tracks the launched app until exit. A timeout alone is not a crash.
  "$open_cmd" -W --env "TUTURUUU_UPDATE_LAUNCH=$launch" "$target" &
  launcher=$!
  left=25
  while launch_running && ! healthy && [ "$left" -gt 0 ]; do
    pause
    left=$((left - 1))
  done
  if ! launch_running; then
    if wait "$launcher"; then failure=early-crash; else failure=open-refused; fi
  elif ! healthy; then
    handoff && exit 0
    exit 1
  fi
  if healthy; then
    finish || exit 1
    # Only this transaction's prepared tree. The original stays in recovery.
    remove_staging
    exit 0
  fi
fi
if ! idle; then
  record "$failure-relaunch-held"
  exit 1
fi
if move_bundle "$target" "$replacement"; then
  restore "$failure"
fi
original "$failure-park-failed" "$backup"
''';
