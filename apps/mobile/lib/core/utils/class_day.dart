import 'package:mobile/core/utils/timezone_location.dart';
import 'package:timezone/timezone.dart' as tz;

final _zoneName = RegExp(r'^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+)+)$');

/// The calendar day of a class's saved start or end date.
///
/// The web form saves local midnight, which in Vietnam is the day before in
/// UTC. This app and Teach save the day itself at 00:00 UTC. [timezone] is the
/// workspace's own time zone. Vietnam time applies when none is chosen.
DateTime? parseClassDay(String? value, [String? timezone]) {
  final instant = DateTime.tryParse(value ?? '');
  if (instant == null) return null;
  final day = needsClassTimezone(value)
      ? tz.TZDateTime.from(instant, _classLocation(timezone))
      : instant;
  return DateTime(day.year, day.month, day.day);
}

/// Whether reading a saved class date depends on the workspace's time zone.
bool needsClassTimezone(String? value) {
  final instant = DateTime.tryParse(value ?? '');
  return instant != null &&
      instant.isUtc &&
      instant != DateTime.utc(instant.year, instant.month, instant.day);
}

tz.Location _classLocation(String? timezone) {
  if (timezone != null && _zoneName.hasMatch(timezone)) {
    try {
      return timezoneLocation(timezone);
    } on tz.LocationNotFoundException {
      // An unknown name counts as none chosen.
    }
  }
  return timezoneLocation('Asia/Ho_Chi_Minh');
}
