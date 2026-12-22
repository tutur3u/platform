import { describe, expect, it } from 'vitest';
import { classifyCalendarSyncError } from './sync-errors';

describe('classifyCalendarSyncError', () => {
  it.each(['40001', 'PT409'])('reads database code %s as network', (code) => {
    expect(classifyCalendarSyncError({ code, message: 'Event changed' })).toBe(
      'network'
    );
  });

  it.each(['40001', 'PT409'])(
    'lets the message decide before database code %s',
    (code) => {
      expect(
        classifyCalendarSyncError({ code, message: 'Rate limit exceeded' })
      ).toBe('api_limit');
    }
  );

  it('keeps other database codes unknown', () => {
    expect(
      classifyCalendarSyncError({ code: 'P0001', message: 'Event refused' })
    ).toBe('unknown');
  });
});
