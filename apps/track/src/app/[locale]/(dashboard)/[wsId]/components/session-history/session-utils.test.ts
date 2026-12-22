import { describe, expect, it } from 'vitest';
import type { StackedSession } from './session-types';
import { sortSessionGroups } from './session-utils';

describe('sortSessionGroups', () => {
  const mockSessions: StackedSession[] = [];
  const sortKeys = (keys: string[]) =>
    sortSessionGroups(
      keys.map((key): [string, StackedSession[]] => [key, mockSessions])
    ).map(([key]) => key);

  it('sorts days from newest to oldest', () => {
    expect(sortKeys(['2024-01-01', '2024-01-03', '2024-01-02'])).toEqual([
      '2024-01-03',
      '2024-01-02',
      '2024-01-01',
    ]);
  });

  it('keeps the order across a new year', () => {
    expect(
      sortKeys(['2026-12-28', '2027-01-04', '2026-12-21', '2027-01-11'])
    ).toEqual(['2027-01-11', '2027-01-04', '2026-12-28', '2026-12-21']);
  });

  it('does not change the entries it is given', () => {
    const entries: [string, StackedSession[]][] = [
      ['2024-01-01', mockSessions],
      ['2024-01-02', mockSessions],
    ];

    sortSessionGroups(entries);

    expect(entries.map(([key]) => key)).toEqual(['2024-01-01', '2024-01-02']);
  });

  it('handles empty entries', () => {
    expect(sortSessionGroups([])).toEqual([]);
  });

  it('keeps both entries for identical days', () => {
    expect(sortKeys(['2024-01-01', '2024-01-01'])).toEqual([
      '2024-01-01',
      '2024-01-01',
    ]);
  });
});
