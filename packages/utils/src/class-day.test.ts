import { describe, expect, it } from 'vitest';
import { classDay, resolveClassTimezone } from './class-day';

describe('classDay', () => {
  it.each([
    ['web form, Vietnam', '2025-06-30T17:00:00+00:00', 'auto', '2025-07-01'],
    ['database text form', '2025-06-30 17:00:00+00', null, '2025-07-01'],
    ['Teach and phone app', '2025-07-01T00:00:00+00:00', 'auto', '2025-07-01'],
    ['plain day', '2025-07-01', 'America/New_York', '2025-07-01'],
    [
      'Auckland midnight',
      '2025-06-30T12:00:00Z',
      'Pacific/Auckland',
      '2025-07-01',
    ],
    [
      'New York midnight',
      '2025-07-01T04:00:00Z',
      'America/New_York',
      '2025-07-01',
    ],
    [
      '00:00 UTC in New York',
      '2025-07-01T00:00:00Z',
      'America/New_York',
      '2025-07-01',
    ],
    ['unknown zone', '2025-06-30T17:00:00Z', 'Not/A_Zone', '2025-07-01'],
    ['UTC offset as zone', '2025-06-30T17:00:00Z', 'GMT+7', '2025-07-01'],
  ])('reads the saved day: %s', (_, value, timezone, day) => {
    expect(classDay(value, timezone)).toBe(day);
  });

  it('returns nothing for a missing or unreadable date', () => {
    expect(classDay(null, 'auto')).toBeNull();
    expect(classDay('soon', 'auto')).toBeNull();
  });

  it('keeps a real zone and replaces everything else with Vietnam time', () => {
    expect(resolveClassTimezone('UTC')).toBe('UTC');
    expect(resolveClassTimezone('Europe/London')).toBe('Europe/London');
    for (const zone of ['auto', '', null, undefined, '+07:00', 'Not/A_Zone'])
      expect(resolveClassTimezone(zone)).toBe('Asia/Ho_Chi_Minh');
  });
});
