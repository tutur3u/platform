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

  test('returns nothing for a missing or unreadable date', () {
    expect(parseClassDay(null), isNull);
    expect(parseClassDay(''), isNull);
    expect(parseClassDay('soon'), isNull);
  });
}
