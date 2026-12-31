import { expect, it } from 'vitest';
import { classifyCalendarSyncHealth } from './sync-health';

const now = new Date('2026-12-31T12:00:00Z');
const at = (time: string) => `2026-12-31T${time}Z`;
const run = (source: string, time: string, status = 'completed') => ({
  source,
  status,
  start_time: at(time),
  end_time: at(time),
});
const health = (recentRuns: ReturnType<typeof run>[]) =>
  classifyCalendarSyncHealth({
    accounts: [{ expires_at: null, provider: 'google' }],
    now,
    recentRuns,
  });

it('takes the last sync from imports, not from a run that only sent events', () => {
  expect(
    health([run('outbound', '11:59:50'), run('inbound', '10:00:00')])
  ).toMatchObject({
    lastSuccessAt: at('10:00:00'),
    reason: 'sync_stale',
    // The next run still has to wait.
    retryAfterSeconds: 20,
  });
});

it('still counts imports and failed runs', () => {
  expect(health([run('both', '11:59:00')]).state).toBe('healthy');
  expect(health([run('outbound', '11:59:00', 'failed')]).state).toBe(
    'degraded'
  );
});
