import 'dart:convert';
import 'dart:io';

import 'package:mobile/features/desktop_update/desktop_release.dart';

/// Device-local policy and one-shot handoff record. Never trust local state
/// for a download URL, package path or expected checksum.
class DesktopUpdateLedger {
  DesktopUpdateLedger(this.directory, {this.legacyPending});

  final Directory directory;
  final String? legacyPending;
  // POSIX file locks are process-wide. A remounted gate can overlap the
  // previous controller while a cancelled request is unwinding.
  static final _writers = <String>{};
  bool downloads = true;
  bool automatic = true;
  String? pending;
  String? digest;
  final skipped = <String>{};

  File get _file => File('${directory.path}/policy.json');

  // Serialize the shared package cache and read fresh policy under the same
  // lock, including when two desktop processes launch together.
  Future<void> exclusive(Future<void> Function() action) async {
    final key = directory.absolute.path;
    if (!_writers.add(key)) throw StateError('Update in progress');
    try {
      await directory.create(recursive: true);
      final lock = await File(
        '${directory.path}/update.lock',
      ).open(mode: FileMode.append);
      try {
        await lock.lock();
        await _read();
        await action();
      } finally {
        await lock.close();
      }
    } finally {
      _writers.remove(key);
    }
  }

  Future<void> _read() async {
    if (!_file.existsSync()) {
      downloads = true;
      automatic = true;
      pending = legacyPending;
      digest = null;
      skipped.clear();
      return;
    }
    final data = jsonDecode(await _file.readAsString()) as Map<String, dynamic>;
    downloads = data['downloads'] as bool;
    automatic = data['automatic'] as bool;
    pending = data['pending'] as String?;
    digest = data['digest'] as String?;
    skipped
      ..clear()
      ..addAll((data['skipped'] as List<dynamic>).cast<String>());
  }

  Future<void> save() async {
    final partial = File('${_file.path}.part');
    try {
      await partial.writeAsString(
        jsonEncode({
          'downloads': downloads,
          'automatic': automatic,
          'pending': pending,
          'digest': digest,
          'skipped': skipped.toList(),
        }),
        flush: true,
      );
      await partial.rename(_file.path);
    } on Object {
      await _read();
      rethrow;
    }
  }

  Future<void> schedule(DesktopRelease? release) async {
    pending = release?.tag;
    digest = release?.digest;
    if (release != null) skipped.remove(release.tag);
    await save();
  }

  Future<void> consume(DesktopRelease release) async {
    skipped.add(release.tag);
    await schedule(null);
  }
}
