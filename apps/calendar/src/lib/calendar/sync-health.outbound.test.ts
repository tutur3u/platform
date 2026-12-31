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
const health = (
  recentRuns: ReturnType<typeof run>[],
  importSwitchedOff = false
) =>
  classifyCalendarSyncHealth({
    accounts: [{ expires_at: null, provider: 'google' }],
    importSwitchedOff,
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

it.each([
  ['no import yet', []],
  ['an old import', [run('inbound', '10:00:00')]],
  ['a failed import', [run('inbound', '11:59:00', 'failed')]],
])('does not warn a person who switched off importing after %s', (_, runs) => {
  expect(health(runs).state).toBe('degraded');
  expect(health(runs, true)).toMatchObject({
    reason: 'import_switched_off',
    state: 'paused',
  });
});

it('warns about a failed send until a later one works, also with imports off', () => {
  const failed = run('outbound', '11:50:00', 'failed');

  expect(health([failed], true)).toMatchObject({
    reason: 'last_run_failed',
    state: 'degraded',
  });
  expect(health([failed, run('outbound', '11:59:00')], true)).toMatchObject({
    reason: 'import_switched_off',
    state: 'paused',
  });
});

it('still shows what others import and accounts that need reconnecting', () => {
  expect(health([run('inbound', '11:59:00')], true).state).toBe('healthy');
  expect(health([run('inbound', '11:59:00', 'running')], true).state).toBe(
    'syncing'
  );
  expect(
    classifyCalendarSyncHealth({
      accounts: [{ expires_at: null, provider: 'google' }],
      hasOrphanedConnections: true,
      importSwitchedOff: true,
      now,
      recentRuns: [],
    }).reason
  ).toBe('reconnect_required');
});
