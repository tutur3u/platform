import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/calendar/utils/calendar_date_time.dart';

void main() {
  group('calendarWeekDisplayMonth', () {
    // 29 Nov 2026 is a Sunday; a Sunday-first week from it ends on 5 Dec.
    final straddling = calendarDate(2026, 11, 29);

    test('keeps the selected day month for a week spanning two months', () {
      expect(
        calendarWeekDisplayMonth(straddling, calendarDate(2026, 11, 29)),
        calendarDate(2026, 11),
      );
      expect(
        calendarWeekDisplayMonth(straddling, calendarDate(2026, 12, 2)),
        calendarDate(2026, 12),
      );
    });

    test('uses the week midpoint when the selected day is elsewhere', () {
      expect(
        calendarWeekDisplayMonth(straddling, calendarDate(2026, 11, 10)),
        calendarDate(2026, 12),
      );
      expect(
        calendarWeekDisplayMonth(
          calendarDate(2026, 11, 8),
          calendarDate(2026, 12, 20),
        ),
        calendarDate(2026, 11),
      );
    });

    test('treats the week end as exclusive', () {
      expect(
        calendarWeekDisplayMonth(straddling, calendarDate(2026, 12, 6)),
        calendarDate(2026, 12),
      );
      expect(
        calendarWeekDisplayMonth(
          calendarDate(2026, 11, 23),
          calendarDate(2026, 11, 30),
        ),
        calendarDate(2026, 11),
      );
    });
  });
}
