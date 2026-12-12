import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/calendar/utils/calendar_event_draft.dart';

void main() {
  test(
    'toolbar uses the viewed day and strictly next half hour, capped at 23:30',
    () {
      final day = DateTime.utc(2027, 2, 6);
      expect(
        calendarToolbarStart(day, DateTime.utc(2026, 1, 1, 8, 30)),
        DateTime.utc(2027, 2, 6, 9),
      );
      expect(
        calendarToolbarStart(day, DateTime.utc(2026, 1, 1, 23, 58)),
        DateTime.utc(2027, 2, 6, 23, 30),
      );
    },
  );

  test('start past end crosses midnight or keeps an inclusive all-day end', () {
    final start = DateTime.utc(2026, 12, 31, 23, 30);
    final end = DateTime.utc(2026, 12, 31, 14);
    expect(
      calendarDraftEnd(start, end, allDay: false),
      DateTime.utc(2027, 1, 1, 0, 30),
    );
    expect(
      calendarDraftEnd(start, end, allDay: true),
      DateTime.utc(2026, 12, 31),
    );
    expect(calendarDraftEnd(end, start, allDay: false), start);
  });
}
