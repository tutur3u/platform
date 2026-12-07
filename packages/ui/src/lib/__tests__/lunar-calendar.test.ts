import { describe, expect, it } from 'vitest';
import { getLunarDate, getLunarHolidayName } from '../lunar-calendar';

describe('getLunarDate', () => {
  it('converts a solar date to lunar date', () => {
    // Feb 17, 2026 is Lunar New Year (1/1 Bính Ngọ)
    const lunar = getLunarDate(new Date(2026, 1, 17));
    expect(lunar.day).toBe(1);
    expect(lunar.month).toBe(1);
    expect(lunar.year).toBe(2026);
  });
});

describe('getLunarHolidayName', () => {
  it('returns Tết for 1/1 in Vietnamese', () => {
    const holiday = getLunarHolidayName(
      { day: 1, month: 1, year: 2025, isLeapMonth: false },
      'vi'
    );
    expect(holiday).toBe('Tết Nguyên Đán');
  });

  it('returns Lunar New Year for 1/1 in English', () => {
    const holiday = getLunarHolidayName(
      { day: 1, month: 1, year: 2025, isLeapMonth: false },
      'en'
    );
    expect(holiday).toBe('Lunar New Year');
  });

  it('returns null for non-holiday dates', () => {
    const holiday = getLunarHolidayName(
      { day: 7, month: 3, year: 2025, isLeapMonth: false },
      'en'
    );
    expect(holiday).toBeNull();
  });
});
