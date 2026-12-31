import {
  addCalendarDays,
  calendarDayDiff,
  daysInMonth,
  formatDateKey,
  getZonedParts,
  parseDateKey,
  resolveWallTimeToUtcMs,
  zonedDateTimeUtcMs,
  zonedMidnightUtcMs,
} from '../zonedTime';
import { foldSearchText, localIlike } from '../searchText';
import { asNullableDecimalString, normalizeHexColor } from '../json';

describe('zonedTime', () => {
  test('computes 23-hour spring-forward and 25-hour fall-back days in America/New_York', () => {
    // 2026-03-08: US Eastern springs forward from 02:00 EST (-5) to 03:00 EDT (-4)
    const springStart = zonedMidnightUtcMs(2026, 3, 8, 'America/New_York');
    const springEnd = zonedMidnightUtcMs(2026, 3, 9, 'America/New_York');
    expect(springStart).toBe(Date.UTC(2026, 2, 8, 5, 0, 0));
    expect(springEnd).toBe(Date.UTC(2026, 2, 9, 4, 0, 0));
    expect((springEnd - springStart) / 3_600_000).toBe(23);

    // 2026-11-01: US Eastern falls back from 02:00 EDT (-4) to 01:00 EST (-5)
    const fallStart = zonedMidnightUtcMs(2026, 11, 1, 'America/New_York');
    const fallEnd = zonedMidnightUtcMs(2026, 11, 2, 'America/New_York');
    expect(fallStart).toBe(Date.UTC(2026, 10, 1, 4, 0, 0));
    expect(fallEnd).toBe(Date.UTC(2026, 10, 2, 5, 0, 0));
    expect((fallEnd - fallStart) / 3_600_000).toBe(25);
  });

  test('resolves post-DST wall time and spring-forward gap times', () => {
    // 2026-03-08 03:30 EDT = 07:30Z
    expect(zonedDateTimeUtcMs(2026, 3, 8, 3, 30, 0, 'America/New_York')).toBe(
      Date.UTC(2026, 2, 8, 7, 30, 0)
    );
    // 2026-03-08 02:30 does not exist in NY; resolves past gap to 03:30 EDT = 07:30Z
    expect(zonedDateTimeUtcMs(2026, 3, 8, 2, 30, 0, 'America/New_York')).toBe(
      Date.UTC(2026, 2, 8, 7, 30, 0)
    );
  });

  test('resolves DST transitions across all eight reference IANA time zones', () => {
    // 1. America/Los_Angeles (UTC-8 / UTC-7)
    // Spring forward 2026-03-08 02:00 -> 03:00 (10:00Z)
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 8, hour: 3, minute: 30, second: 0 },
        'America/Los_Angeles',
        'throw'
      )
    ).toBe(Date.UTC(2026, 2, 8, 10, 30, 0));
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 },
        'America/Los_Angeles',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');
    expect(
      zonedDateTimeUtcMs(
        2026,
        3,
        8,
        2,
        30,
        0,
        'America/Los_Angeles',
        'next-valid'
      )
    ).toBe(Date.UTC(2026, 2, 8, 10, 30, 0));
    // Fall back 2026-11-01 01:30 occurs twice (08:30Z PDT, then 09:30Z PST) -> take first
    expect(
      zonedDateTimeUtcMs(2026, 11, 1, 1, 30, 0, 'America/Los_Angeles')
    ).toBe(Date.UTC(2026, 10, 1, 8, 30, 0));

    // 2. America/Chicago (UTC-6 / UTC-5)
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 8, hour: 3, minute: 30, second: 0 },
        'America/Chicago',
        'throw'
      )
    ).toBe(Date.UTC(2026, 2, 8, 8, 30, 0));
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 },
        'America/Chicago',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');
    expect(zonedDateTimeUtcMs(2026, 11, 1, 1, 30, 0, 'America/Chicago')).toBe(
      Date.UTC(2026, 10, 1, 6, 30, 0)
    );

    // 3. Australia/Sydney (UTC+10 / UTC+11)
    // Fall back 2026-04-05 02:30 occurs twice (Apr 4 15:30Z AEDT +11, then 16:30Z AEST +10) -> take first
    expect(zonedDateTimeUtcMs(2026, 4, 5, 2, 30, 0, 'Australia/Sydney')).toBe(
      Date.UTC(2026, 3, 4, 15, 30, 0)
    );
    // Spring forward 2026-10-04 02:00 -> 03:00 (Oct 3 16:00Z)
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 10, day: 4, hour: 3, minute: 30, second: 0 },
        'Australia/Sydney',
        'throw'
      )
    ).toBe(Date.UTC(2026, 9, 3, 16, 30, 0));
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 10, day: 4, hour: 2, minute: 30, second: 0 },
        'Australia/Sydney',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');

    // 4. Pacific/Auckland (UTC+12 / UTC+13)
    // Fall back 2026-04-05 02:30 occurs twice (Apr 4 13:30Z NZDT +13, then 14:30Z NZST +12) -> take first
    expect(zonedDateTimeUtcMs(2026, 4, 5, 2, 30, 0, 'Pacific/Auckland')).toBe(
      Date.UTC(2026, 3, 4, 13, 30, 0)
    );
    // Spring forward 2026-09-27 02:00 -> 03:00 (Sep 26 14:00Z)
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 9, day: 27, hour: 3, minute: 30, second: 0 },
        'Pacific/Auckland',
        'throw'
      )
    ).toBe(Date.UTC(2026, 8, 26, 14, 30, 0));
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 9, day: 27, hour: 2, minute: 30, second: 0 },
        'Pacific/Auckland',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');

    // 5. Europe/London (UTC+0 / UTC+1)
    // Spring forward 2026-03-29 01:00 -> 02:00 (01:00Z)
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 29, hour: 2, minute: 30, second: 0 },
        'Europe/London',
        'throw'
      )
    ).toBe(Date.UTC(2026, 2, 29, 1, 30, 0));
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 29, hour: 1, minute: 30, second: 0 },
        'Europe/London',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');
    // Fall back 2026-10-25 01:30 occurs twice (00:30Z BST, then 01:30Z GMT) -> take first
    expect(zonedDateTimeUtcMs(2026, 10, 25, 1, 30, 0, 'Europe/London')).toBe(
      Date.UTC(2026, 9, 25, 0, 30, 0)
    );

    // 6. Europe/Berlin (UTC+1 / UTC+2)
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 29, hour: 3, minute: 30, second: 0 },
        'Europe/Berlin',
        'throw'
      )
    ).toBe(Date.UTC(2026, 2, 29, 1, 30, 0));
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 29, hour: 2, minute: 30, second: 0 },
        'Europe/Berlin',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');
    // Fall back 2026-10-25 02:30 occurs twice (00:30Z CEST, then 01:30Z CET) -> take first
    expect(zonedDateTimeUtcMs(2026, 10, 25, 2, 30, 0, 'Europe/Berlin')).toBe(
      Date.UTC(2026, 9, 25, 0, 30, 0)
    );

    // 7. Asia/Beirut (UTC+2 / UTC+3, midnight spring-forward)
    // 2026-03-29 00:00 does not exist (jumps 00:00 -> 01:00 at Mar 28 22:00Z).
    expect(() =>
      resolveWallTimeToUtcMs(
        { year: 2026, month: 3, day: 29, hour: 0, minute: 0, second: 0 },
        'Asia/Beirut',
        'throw'
      )
    ).toThrow('Nonexistent calendar local time');
    const beirutMidnight = zonedMidnightUtcMs(2026, 3, 29, 'Asia/Beirut');
    expect(beirutMidnight).toBe(Date.UTC(2026, 2, 28, 22, 0, 0));
    const beirutObserved = getZonedParts(
      new Date(beirutMidnight),
      'Asia/Beirut'
    );
    expect(beirutObserved.year).toBe(2026);
    expect(beirutObserved.month).toBe(3);
    expect(beirutObserved.day).toBe(29);
    expect(beirutObserved.hour).toBe(1);
    // Fall back 2026-10-24 23:30 occurs twice (20:30Z EEST +3, then 21:30Z EET +2) -> take first
    expect(zonedDateTimeUtcMs(2026, 10, 24, 23, 30, 0, 'Asia/Beirut')).toBe(
      Date.UTC(2026, 9, 24, 20, 30, 0)
    );

    // 8. Asia/Ho_Chi_Minh (constant UTC+7, no DST)
    expect(zonedMidnightUtcMs(2026, 3, 29, 'Asia/Ho_Chi_Minh')).toBe(
      Date.UTC(2026, 2, 28, 17, 0, 0)
    );
    expect(
      resolveWallTimeToUtcMs(
        { year: 2026, month: 10, day: 25, hour: 1, minute: 30, second: 0 },
        'Asia/Ho_Chi_Minh',
        'throw'
      )
    ).toBe(Date.UTC(2026, 9, 24, 18, 30, 0));
  });

  test('handles negative offsets, Asia/Ho_Chi_Minh, leap day, and year change', () => {
    const utcMoment = new Date('2024-03-01T01:30:00.000Z');
    const honolulu = getZonedParts(utcMoment, 'Pacific/Honolulu'); // UTC-10 -> 2024-02-29 15:30 Thu
    expect(honolulu).toEqual({
      year: 2024,
      month: 2,
      day: 29,
      hour: 15,
      minute: 30,
      second: 0,
      weekday: 4,
    });

    const hcm = getZonedParts(
      new Date('2026-12-31T18:00:00.000Z'),
      'Asia/Ho_Chi_Minh'
    );
    expect(hcm).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 1,
      minute: 0,
      second: 0,
      weekday: 5,
    });

    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(addCalendarDays({ year: 2024, month: 2, day: 28 }, 1)).toEqual({
      year: 2024,
      month: 2,
      day: 29,
    });
    expect(
      calendarDayDiff(
        { year: 2027, month: 1, day: 1 },
        { year: 2026, month: 12, day: 31 }
      )
    ).toBe(1);
    expect(parseDateKey('2024-02-29')).toEqual({
      year: 2024,
      month: 2,
      day: 29,
    });
    expect(parseDateKey('2026-02-29')).toBeNull();
    expect(formatDateKey({ year: 2026, month: 1, day: 5 })).toBe('2026-01-05');
  });
});

describe('searchText & json', () => {
  test('folds precomposed and decomposed Vietnamese text', () => {
    expect(foldSearchText('  Múi giờ Đồng Nai  ')).toBe('mui gio dong nai');
    expect(foldSearchText('Mu\u0301i gio\u031b\u0300')).toBe('mui gio');
    expect(foldSearchText('Đường Phở Bò')).toBe('duong pho bo');
  });

  test('localIlike supports wildcards, escapes, and retains Vietnamese accents', () => {
    expect(localIlike('Cà phê sữa đá', 'phê')).toBe(true);
    expect(localIlike('Cà phê sữa đá', 'phe')).toBe(false);
    expect(localIlike('100% organic', '100\\%')).toBe(true);
    expect(localIlike('1000 organic', '100\\%')).toBe(false);
    expect(localIlike('a_b', 'a\\_b')).toBe(true);
    expect(localIlike('axb', 'a_b')).toBe(true);
    expect(localIlike(null, 'a')).toBe(false);
    expect(localIlike(null, '')).toBe(true);
  });

  test('normalizes decimal strings and hex colors without float drift', () => {
    expect(asNullableDecimalString('999999999999999999.1250')).toBe(
      '999999999999999999.125'
    );
    expect(asNullableDecimalString(-0)).toBe('0');
    expect(asNullableDecimalString('-0.000')).toBe('0');
    expect(asNullableDecimalString(1e-7)).toBe('0.0000001');
    expect(asNullableDecimalString('+007.0500')).toBe('7.05');
    expect(asNullableDecimalString('10.00')).toBe('10');

    // Zeros inside a long fraction stay, and take time in line with its length.
    const read = (length: number) => {
      const long = `0.${'0'.repeat(length)}1`;
      let best = Number.POSITIVE_INFINITY;
      for (let run = 0; run < 3; run += 1) {
        const begin = performance.now();
        expect(asNullableDecimalString(`${long}00`) === long).toBe(true);
        best = Math.min(best, performance.now() - begin);
      }
      return best;
    };
    expect(read(300_000)).toBeLessThan(40 * read(30_000) + 200);
    expect(normalizeHexColor('ff00aa')).toBe('#FF00AA');
    expect(normalizeHexColor('#80112233')).toBe('#112233');
    expect(normalizeHexColor('#123')).toBeNull();
  });
});
