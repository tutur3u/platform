part of 'guest_sync.dart';

// Match z.email() in users-core's workspace contact create schema.
final _contactEmail = RegExp(
  r"^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@"
  r'(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$',
);

extension GuestCopyValidation on GuestRecord {
  String habitDescription(AppLocalizations l) {
    final days = (data['days'] as List<dynamic>? ?? []).cast<String>();
    return [
      if (body.isNotEmpty) body,
      if (days.isNotEmpty) '${l.guestHabitDays}: ${days.join(', ')}',
    ].join('\n').trim();
  }

  String driveFilename(String operation) {
    final name = title.replaceAll(RegExp(r'[/\\\x00-\x1f]'), '_');
    return '$name-$operation.txt';
  }

  /// Dart String.length and the destination schemas count UTF-16 code units.
  String? blockReason(AppLocalizations l) {
    switch (product) {
      case LibraryKind.cms:
        if (title.isEmpty || title.length > 160) return l.guestSyncCmsTitle;
        if (group.length > 120) return l.guestSyncCmsSlug;
        if (body.length > 1000) return l.guestSyncCmsSummary;
      case GuestProduct.habits:
        if (habitDescription(l).length > 400) return l.guestSyncHabitLimit;
      case GuestProduct.contacts:
        if (body.length > 1000) return l.guestSyncContactNote;
        if (extra.contains('@')) {
          if (!_contactEmail.hasMatch(extra)) return l.guestSyncContactEmail;
        } else if (extra.length > 10000) {
          return l.guestSyncContactPhone;
        }
        if (title.length > 10000) return l.guestSyncContactName;
      case LibraryKind.drive:
        const uuid = '00000000-0000-0000-0000-000000000000';
        if (driveFilename(uuid).length > 255) return l.guestSyncDriveName;
        if (group.length > 1024 ||
            group.isNotEmpty &&
                group
                    .split('/')
                    .any(
                      (part) =>
                          part.isEmpty ||
                          part == '.' ||
                          part == '..' ||
                          part.contains(r'\'),
                    )) {
          return l.guestSyncDriveFolder;
        }
      case GuestProduct.timer:
        if (data['end'] == null) return l.guestSyncRunning;
        final end = DateTime.tryParse(data['end'] as String);
        final start = DateTime.tryParse(data['date'] as String? ?? '');
        if (end == null ||
            start == null ||
            end.difference(start) < const Duration(minutes: 1)) {
          return l.guestSyncTimerLimit;
        }
    }
    return null;
  }
}
