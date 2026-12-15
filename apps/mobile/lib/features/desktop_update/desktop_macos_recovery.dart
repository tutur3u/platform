import 'dart:io';

import 'package:mobile/features/desktop_update/desktop_release.dart';

const macosRecoveryDirectory = '.tuturuuu-desktop-recovery';

bool isRegularFile(String path) =>
    FileSystemEntity.typeSync(path, followLinks: false) ==
    FileSystemEntityType.file;

bool isRealDirectory(String path) =>
    FileSystemEntity.typeSync(path, followLinks: false) ==
    FileSystemEntityType.directory;

/// Only the installed app can acknowledge a replacement. A fallback running
/// as previous.app may report a failure but must never update in place.
class MacosRecovery {
  MacosRecovery(this.app, {this.launch});

  factory MacosRecovery.current() => MacosRecovery(
    File(Platform.resolvedExecutable).parent.parent.parent,
    launch: Platform.environment['TUTURUUU_UPDATE_LAUNCH'],
  );

  final Directory app;
  final String? launch;

  bool get fallback => app.parent.path.endsWith('/$macosRecoveryDirectory');

  Directory get directory => fallback
      ? app.parent
      : Directory('${app.parent.path}/$macosRecoveryDirectory');

  bool get installable =>
      app.path.endsWith('.app') &&
      !app.path.startsWith('/Volumes/') &&
      !fallback &&
      !app.parent.path.split('/').last.startsWith('.tuturuuu-update-');

  bool get owned {
    if (!isRealDirectory(directory.path)) return false;
    final owner = File('${directory.path}/owner');
    if (!isRegularFile(owner.path) || owner.lengthSync() > 4096) return false;
    final path = owner.readAsStringSync();
    if (!fallback) return path == app.path;
    return app.path == '${directory.path}/previous.app' &&
        path.endsWith('.app') &&
        Directory(path).parent.path == directory.parent.path;
  }

  void acknowledge(String version, String run) {
    final token = launch;
    if (token == null || !RegExp(r'^[0-9a-f]{32}$').hasMatch(token)) return;
    final active = Directory('${directory.path}/active');
    final pending = File('${active.path}/pending');
    final backup = '${directory.path}/previous.app';
    bool valid() =>
        installable &&
        owned &&
        isRealDirectory(app.path) &&
        isRealDirectory(backup) &&
        isRealDirectory(active.path) &&
        isRegularFile(pending.path) &&
        pending.lengthSync() <= 256;

    if (!valid()) return;
    final lines = pending.readAsLinesSync();
    if (lines.length != 3 || lines.last != token) return;
    final tag = desktopReleaseTag.firstMatch(lines.first);
    final attempt = lines[1];
    if (tag == null ||
        tag[1] != version ||
        (tag[2] != null && tag[2] != run) ||
        !RegExp(r'^[a-zA-Z0-9_-]{1,100}$').hasMatch(attempt)) {
      return;
    }
    final staging = '${app.parent.path}/.tuturuuu-update-$attempt';
    final probe = '$staging/probe';
    final receipt = File('${active.path}/healthy-$token');
    final released = Directory('${active.path}/released-$token');
    bool matches() =>
        valid() &&
        isRealDirectory(staging) &&
        pending.readAsStringSync() == '${lines.first}\n$attempt\n$token\n' &&
        FileSystemEntity.typeSync(probe, followLinks: false) ==
            FileSystemEntityType.notFound;

    if (!matches()) return;
    // Publish before checking for handoff. If the helper is still managing
    // the swap it will observe this receipt itself. Never act on a prior
    // process's receipt or infer a handoff from a timeout diagnostic.
    receipt.createSync(exclusive: true);
    if (!isRealDirectory(released.path) || !matches()) return;
    // Only one participant can remove this empty, launch-specific directory.
    // A lost race or I/O failure stops here. Startup catches those failures.
    released.deleteSync();
    if (!matches() ||
        !isRegularFile(receipt.path) ||
        receipt.lengthSync() != 0) {
      return;
    }
    // Park only our lock. Leave previous.app and all diagnostic copies alone.
    active.renameSync(probe);
  }

  bool takeFailure() {
    try {
      if (!owned) return false;
      final file = File('${directory.path}/last-failure');
      if (!isRegularFile(file.path) || file.lengthSync() > 512) return false;
      final lines = file.readAsLinesSync();
      if (lines.length != 3 ||
          !desktopReleaseTag.hasMatch(lines.first) ||
          !RegExp(r'^[a-z-]{1,100}$').hasMatch(lines[1]) ||
          DateTime.tryParse(lines.last) == null) {
        return false;
      }
      file.deleteSync();
      return true;
    } on FileSystemException {
      return false;
    } on FormatException {
      return false;
    }
  }
}
