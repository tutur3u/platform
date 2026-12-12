import 'package:mobile/features/calendar/utils/calendar_date_time.dart';

/// Toolbar creation uses the next half hour on the day being viewed. Grid
/// taps already carry an explicit wall time and bypass this default.
DateTime calendarToolbarStart(DateTime viewedDay, DateTime wallNow) {
  final minutes = (wallNow.hour * 60 + wallNow.minute) ~/ 30 * 30 + 30;
  return calendarDate(
    viewedDay.year,
    viewedDay.month,
    viewedDay.day,
    0,
    minutes.clamp(0, 23 * 60 + 30),
  );
}

/// End dates are inclusive in the all-day editor. Timed edits keep a valid
/// end, otherwise they get a new hour even when that crosses midnight.
DateTime calendarDraftEnd(
  DateTime start,
  DateTime end, {
  required bool allDay,
}) {
  if (allDay) {
    final first = calendarDate(start.year, start.month, start.day);
    final last = calendarDate(end.year, end.month, end.day);
    return last.isBefore(first) ? first : last;
  }
  return end.isAfter(start) ? end : start.add(const Duration(hours: 1));
}
