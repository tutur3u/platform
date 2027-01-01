import { expect, it } from 'vitest';
import { buildReleaseSchedules, type InventoryRow } from './build';
import inventory from './inventory.json';
import { parseStatus } from './sources';

it('hides the Canary cadence and next check when the schedule is off or unread', () => {
  const entry = (inventory.rows as InventoryRow[]).find(
    ({ id }) => id === 'desktop-canary-macos'
  );
  if (!entry?.workflow || !entry.runs)
    throw new Error('Missing Canary inventory');
  const now = Date.parse('2027-01-01T10:00:00Z');
  const read = <T>(value: T) => ({ value, at: now, failed: false });
  for (const enabled of [false, undefined, true]) {
    const status = parseStatus({
      schema: 1,
      writtenAt: new Date(now).toISOString(),
      webTimer: { enabled: false, leftOut: [] },
      canaryScheduleEnabled: enabled,
      workflows: {
        [entry.workflow]: { state: 'active', patterns: [entry.runs], runs: [] },
      },
    });
    if (!status) throw new Error('Missing parsed schedule');
    const [row] = buildReleaseSchedules(
      { rows: [entry], packages: [] },
      {
        states: read(status.states),
        webTimer: null,
        canarySchedule:
          enabled === undefined
            ? undefined
            : read(status.canaryScheduleEnabled === true),
        runs: new Map(
          [...status.runs].map(([file, value]) => [file, read(value)])
        ),
        follow: null,
        lanes: null,
        live: new Map(),
        npm: new Map(),
      },
      now
    ).rows;
    if (enabled) {
      expect(row?.nextAt).toBe(Date.parse('2027-01-01T10:13:00Z'));
      expect(row?.reasons).toContain('canary_check_cadence');
    } else {
      expect(row).toMatchObject({
        status: enabled === false ? 'off' : 'unknown',
        nextAt: null,
        cron: null,
      });
      expect(row?.reasons).not.toContain('canary_check_cadence');
      expect(row?.reasons).toContain(
        enabled === false ? 'timer_off' : 'github_unread'
      );
    }
  }
});
