import 'package:clock/clock.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/utils/timezone_location.dart';
import 'package:mobile/data/models/calendar_event.dart';
import 'package:mobile/features/settings/cubit/timezone_settings_cubit.dart';
import 'package:timezone/timezone.dart' as tz;

/// An immutable date/wall-clock carrier; UTC avoids device DST arithmetic.
DateTime calendarDate(
  int year, [
  int month = 1,
  int day = 1,
  int hour = 0,
  int minute = 0,
  int second = 0,
  int millisecond = 0,
  int microsecond = 0,
]) => DateTime.utc(
  year,
  month,
  day,
  hour,
  minute,
  second,
  millisecond,
  microsecond,
);

/// Native DateTime values here carry wall-clock fields, never stored instants.
DateTime calendarWallDate(DateTime instant, String? zone) {
  final local = zone == null
      ? instant.toLocal()
      : tz.TZDateTime.from(instant, timezoneLocation(zone));
  return DateTime.utc(
    local.year,
    local.month,
    local.day,
    local.hour,
    local.minute,
    local.second,
    local.millisecond,
    local.microsecond,
  );
}

/// Bounds for an all-day event, with an exclusive end date.
({DateTime start, DateTime end})? calendarAllDayBounds(CalendarEvent event) {
  final start = event.startAt;
  if (start == null) return null;
  final day = calendarDate(start.year, start.month, start.day);
  final end = event.endAt;
  return (
    start: day,
    end: end == null
        ? day.add(const Duration(days: 1))
        : calendarDate(end.year, end.month, end.day),
  );
}

bool calendarRangeOverlapsDay(DateTime start, DateTime end, DateTime day) =>
    end.isAfter(start) &&
    start.isBefore(day.add(const Duration(days: 1))) &&
    end.isAfter(day);

bool calendarEventOverlapsDay(CalendarEvent event, DateTime day) {
  if (event.isAllDay) {
    final bounds = calendarAllDayBounds(event);
    return bounds != null &&
        calendarRangeOverlapsDay(bounds.start, bounds.end, day);
  }
  return calendarTimedEventOverlapsDay(event, day);
}

bool calendarTimedEventOverlapsDay(CalendarEvent event, DateTime day) {
  final start = event.startAt;
  if (start == null) return false;
  final end = event.endAt;
  return end == null || end == start
      ? !start.isBefore(day) && start.isBefore(day.add(const Duration(days: 1)))
      : calendarRangeOverlapsDay(start, end, day);
}

/// Today's wall-clock instant in [zone], read from the ambient [clock] so
/// tests can pin it with `withClock`.
DateTime calendarNow(String? zone) => calendarWallDate(clock.now(), zone);

/// The month a one-week strip starting at [weekStart] represents: the month
/// of [selectedDate] when the week contains it, so a week that spans two
/// months keeps the selected day's month in focus; otherwise the month of the
/// week's midpoint.
DateTime calendarWeekDisplayMonth(DateTime weekStart, DateTime selectedDate) {
  final start = calendarDate(weekStart.year, weekStart.month, weekStart.day);
  final day = calendarDate(
    selectedDate.year,
    selectedDate.month,
    selectedDate.day,
  );
  final inWeek =
      !day.isBefore(start) && day.isBefore(start.add(const Duration(days: 7)));
  final anchor = inWeek ? day : start.add(const Duration(days: 3));
  return calendarDate(anchor.year, anchor.month);
}

String? calendarZone(BuildContext context) {
  final state = context.read<TimezoneSettingsCubit?>()?.state;
  return state?.resolved == true ? state!.effective : null;
}

DateTime calendarNowInContext(BuildContext context) =>
    context.dependOnInheritedWidgetOfExactType<CalendarWallClock>()?.now ??
    calendarNow(calendarZone(context));

/// Projected wall-clock shared by visible views; injectable for deterministic
/// event-end and midnight rendering tests.
class CalendarWallClock extends InheritedWidget {
  const CalendarWallClock({required this.now, required super.child, super.key});
  final DateTime now;
  @override
  bool updateShouldNotify(CalendarWallClock oldWidget) => now != oldWidget.now;
}

/// Build each boundary independently; a calendar day may be 23 or 25 hours.
DateTime calendarWallToUtc(DateTime wall, String? zone) {
  final instant = zone == null
      ? DateTime(
          wall.year,
          wall.month,
          wall.day,
          wall.hour,
          wall.minute,
          wall.second,
          wall.millisecond,
          wall.microsecond,
        )
      : tz.TZDateTime(
          timezoneLocation(zone),
          wall.year,
          wall.month,
          wall.day,
          wall.hour,
          wall.minute,
          wall.second,
          wall.millisecond,
          wall.microsecond,
        );
  if (instant.year != wall.year ||
      instant.month != wall.month ||
      instant.day != wall.day ||
      instant.hour != wall.hour ||
      instant.minute != wall.minute ||
      instant.second != wall.second ||
      instant.millisecond != wall.millisecond ||
      instant.microsecond != wall.microsecond) {
    throw const FormatException('Nonexistent calendar local time');
  }
  return instant.toUtc();
}

/// [wall] as ISO 8601 with the UTC offset [zone] has at that wall time, for
/// example `2026-10-26T09:00:00+07:00`, so a reader never takes the visible
/// wall time for UTC. A wall time skipped by a DST change has no instant and
/// is written without an offset.
String calendarWallIso8601(DateTime wall, String? zone) {
  final local = wall.toIso8601String().substring(0, 19);
  final DateTime instant;
  try {
    instant = calendarWallToUtc(wall, zone);
  } on FormatException {
    return local;
  }
  final offset = DateTime.utc(
    wall.year,
    wall.month,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  ).difference(instant).inMinutes;
  final sign = offset < 0 ? '-' : '+';
  String two(int value) => value.toString().padLeft(2, '0');
  return '$local$sign${two(offset.abs() ~/ 60)}:${two(offset.abs() % 60)}';
}

CalendarEvent calendarProjectEvent(CalendarEvent event, String? zone) {
  final start = event.startAt;
  final end = event.endAt;
  if (start == null) return event;
  var wallStart = calendarWallDate(start, zone);
  var wallEnd = end == null ? null : calendarWallDate(end, zone);
  final legacyDateOnly =
      event.isAllDay &&
      start.isUtc &&
      end?.isUtc == true &&
      start.hour == 0 &&
      start.minute == 0 &&
      end!.hour == 0 &&
      end.minute == 0;
  // Retain the existing UTC-date contract of untagged legacy date-only rows.
  // Their original provider date and timezone are not available in the API.
  if (legacyDateOnly) {
    wallStart = DateTime.utc(start.year, start.month, start.day);
    wallEnd = DateTime.utc(end.year, end.month, end.day);
  }
  final zonedMidnights =
      end != null &&
      end.isAfter(start) &&
      wallEnd != null &&
      wallStart.hour == 0 &&
      wallStart.minute == 0 &&
      wallStart.second == 0 &&
      wallEnd.hour == 0 &&
      wallEnd.minute == 0 &&
      wallEnd.second == 0;
  return event.copyWith(
    startAt: wallStart,
    endAt: wallEnd,
    isAllDayOverride: event.isAllDay || zonedMidnights,
  );
}
