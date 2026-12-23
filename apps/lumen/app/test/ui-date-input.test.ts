import { describe, expect, test } from 'bun:test';
import { readDay, readTime, unfinished, writeDay } from '../src/ui/lib/date-input';

describe('a date as it is typed', () => {
  test('is read day first, or as it is stored', () => {
    for (const text of ['22/12/2026', '22-12-2026', '22.12.2026', '22 12 2026', ' 22 / 12 / 2026 ', '22122026', '2026-12-22', '22/12/26']) expect([text, readDay(text)]).toEqual([text, '2026-12-22']);
    expect(readDay('5/1/2027')).toBe('2027-01-05');
    expect(readDay('29/2/2028')).toBe('2028-02-29');
  });
  test('is nothing when empty, and no date until it is a real one', () => {
    expect([readDay(''), readDay('  ')]).toEqual(['', '']);
    for (const text of ['22', '22/12', '31/2/2026', '29/2/2027', '12/22/2026', '0/1/2026', 'tomorrow', '22/12/202', '2026-13-01']) expect([text, readDay(text)]).toEqual([text, null]);
  });
  test('waits for a year that is still being typed', () => {
    expect(['2', '22/12/20', '2026', '22/12/2026', '2026-12-22', ''].map(unfinished)).toEqual([true, true, true, false, false, false]);
  });
  test('is written back the same way', () => {
    expect([writeDay('2026-12-22'), writeDay(''), writeDay('soon')]).toEqual(['22/12/2026', '', 'soon']);
    expect(readDay(writeDay('2027-01-05'))).toBe('2027-01-05');
  });
});

test('a time is read in the usual ways', () => {
  const times = { '9:30': '09:30', '09:30': '09:30', '0930': '09:30', '930': '09:30', '9.30': '09:30', '9h30': '09:30', '9h': '09:00', '9 giờ': '09:00', '21': '21:00', '9 pm': '21:00', '12:15 am': '00:15', '12 pm': '12:00', '': '' };
  for (const [text, time] of Object.entries(times)) expect([text, readTime(text)]).toEqual([text, time]);
  for (const text of ['24:00', '9:60', '13 pm', '9:3', 'noon']) expect([text, readTime(text)]).toEqual([text, null]);
});
