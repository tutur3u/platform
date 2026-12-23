import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/utils/class_day.dart';

void main() {
  test('reads the day saved by the web form, Teach and this app', () {
    final day = DateTime(2025, 7);
    expect(parseClassDay('2025-06-30T17:00:00+00:00'), day);
    expect(parseClassDay('2025-06-30T17:00:00.000Z'), day);
    expect(parseClassDay('2025-07-01T00:00:00+00:00'), day);
    expect(parseClassDay('2025-07-01'), day);
  });

  test("follows the workspace's own time zone", () {
    final day = DateTime(2025, 7);
    expect(parseClassDay('2025-07-01T04:00:00Z', 'America/New_York'), day);
    expect(parseClassDay('2025-06-30T12:00:00Z', 'Pacific/Auckland'), day);
    expect(parseClassDay('2025-07-01T00:00:00Z', 'America/New_York'), day);
    for (final zone in ['auto', '', 'Not/A_Zone', 'GMT+7']) {
      expect(parseClassDay('2025-06-30T17:00:00Z', zone), day, reason: zone);
    }
  });

  test('asks for the time zone only when a date depends on it', () {
    expect(needsClassTimezone('2025-06-30T17:00:00+00:00'), isTrue);
    expect(needsClassTimezone('2025-07-01T00:00:00+00:00'), isFalse);
    expect(needsClassTimezone('2025-07-01'), isFalse);
    expect(needsClassTimezone(null), isFalse);
  });

  test('returns nothing for a missing or unreadable date', () {
    expect(parseClassDay(null), isNull);
    expect(parseClassDay(''), isNull);
    expect(parseClassDay('soon'), isNull);
  });
}
