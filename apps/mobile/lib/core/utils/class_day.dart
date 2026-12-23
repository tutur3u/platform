import 'package:mobile/core/utils/timezone_location.dart';
import 'package:timezone/timezone.dart' as tz;

/// The calendar day of a class's saved start or end date.
///
/// The web form saves local midnight, which in Vietnam is the day before in
/// UTC. This app and Teach save the day itself at 00:00 UTC.
DateTime? parseClassDay(String? value) {
  final instant = DateTime.tryParse(value ?? '');
  if (instant == null) return null;
  final utc = instant.toUtc();
  final day =
      !instant.isUtc || utc == DateTime.utc(utc.year, utc.month, utc.day)
      ? instant
      : tz.TZDateTime.from(instant, timezoneLocation('Asia/Ho_Chi_Minh'));
  return DateTime(day.year, day.month, day.day);
}
