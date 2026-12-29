import type { TimelineLane } from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  buildReleaseSchedules,
  type InventoryRow,
  type Readings,
  STALE_AFTER_MS,
} from './build';
import inventoryJson from './inventory.json';
import type { WorkflowRun } from './sources';

// 14:35 in Vietnam.
const NOW = Date.parse('2026-12-29T07:35:00Z');
const at = (iso: string) => Date.parse(iso);
const read = <T>(value: T, age = 0) => ({
  value,
  at: NOW - age,
  failed: false,
});

const row = (patch: Partial<InventoryRow>): InventoryRow => ({
  id: 'npm',
  app: 'npm packages',
  channel: 'npm',
  platform: null,
  start: 'timer',
  cron: '15 * * * *',
  timer: 'npm.yaml',
  workflow: 'npm.yaml',
  evidence: 'npm.yaml',
  runs: null,
  lane: null,
  follow: null,
  live: null,
  note: null,
  ...patch,
});
const run = (time: string, patch: Partial<WorkflowRun> = {}): WorkflowRun => ({
  at: at(time),
  outcome: 'succeeded',
  url: 'https://github.com/tutur3u/platform/actions/runs/1',
  title: 'Release',
  scheduled: true,
  ...patch,
});
const readings = (patch: Partial<Readings> = {}): Readings => ({
  states: read(new Map([['npm.yaml', true]])),
  runs: new Map([['npm.yaml', read([run('2026-12-29T07:20:00Z')])]]),
  follow: read({ enabled: true, stopped: false, apps: new Map() }),
  lanes: { ...read(new Map()), full: true },
  live: new Map(),
  npm: new Map(),
  ...patch,
});
const build = (entry: InventoryRow, data = readings()) => {
  const [built] = buildReleaseSchedules(
    { rows: [entry], packages: [] },
    data,
    NOW
  ).rows;
  if (!built) throw new Error('no row');
  return built;
};

const webRow = row({
  id: 'web-calendar',
  app: 'Calendar',
  channel: 'web',
  cron: '0 * * * *',
  timer: 'driver.yaml',
  workflow: 'calendar.yaml',
  lane: 'calendar',
  follow: 'calendar',
});
const webStates = (timer: boolean) =>
  read(
    new Map([
      ['driver.yaml', timer],
      ['calendar.yaml', true],
    ])
  );

describe('release schedule rows', () => {
  it('plans the next start and reports the last job', () => {
    expect(build(row({}))).toMatchObject({
      status: 'on_schedule',
      nextAt: at('2026-12-29T08:15:00Z'),
      last: { at: at('2026-12-29T07:20:00Z'), outcome: 'succeeded' },
      live: null,
      reasons: [],
      stale: false,
    });
  });

  it('shows a timer that is off as off, without a next start', () => {
    expect(
      build(row({}), readings({ states: read(new Map([['npm.yaml', false]])) }))
    ).toMatchObject({ status: 'off', nextAt: null, reasons: ['timer_off'] });
  });

  it('never reads a timer it cannot see as on or off', () => {
    for (const states of [null, read(new Map<string, boolean>())])
      expect(build(row({}), readings({ states }))).toMatchObject({
        status: 'unknown',
        nextAt: null,
      });
  });

  it('calls a start missed only after the grace time', () => {
    const runs = (time: string) => new Map([['npm.yaml', read([run(time)])]]);
    // The 07:15 slot is 20 minutes old, so a late start is still possible.
    expect(
      build(row({}), readings({ runs: runs('2026-12-29T06:20:00Z') })).status
    ).toBe('on_schedule');
    expect(
      build(
        row({ cron: '30 6 * * *' }),
        readings({ runs: runs('2026-12-28T06:31:00Z') })
      )
    ).toMatchObject({ status: 'missed', reasons: ['start_missed'] });
  });

  it('sees an hourly timer that has been quiet for hours', () => {
    // 07:15 is within its grace time; 06:15 is not.
    const runs = new Map([['npm.yaml', read([run('2026-12-29T04:00:57Z')])]]);
    expect(build(row({}), readings({ runs })).status).toBe('missed');
  });

  it('does not take a skipped job for an attempt', () => {
    const runs = new Map([
      [
        'npm.yaml',
        read([
          run('2026-12-29T07:20:00Z', { outcome: 'skipped' }),
          run('2026-12-29T06:20:00Z', { outcome: 'failed' }),
        ]),
      ],
    ]);
    expect(build(row({}), readings({ runs }))).toMatchObject({
      status: 'skipped',
      last: { at: at('2026-12-29T06:20:00Z'), outcome: 'failed' },
    });
  });

  it('gives each channel only its own runs', () => {
    const runs = new Map([
      [
        'npm.yaml',
        read([
          run('2026-12-29T07:20:00Z', { title: 'Private Canary from 1' }),
          run('2026-12-26T19:36:00Z', { title: 'Release Tuturuuu from 1' }),
        ]),
      ],
    ]);
    expect(
      build(
        row({ start: 'hand', cron: null, runs: '^Release Tuturuuu from ' }),
        readings({ runs })
      ).last?.at
    ).toBe(at('2026-12-26T19:36:00Z'));
  });

  it('keeps the release clock unknown even when a job succeeded', () => {
    expect(build(row({ start: 'clock' }))).toMatchObject({
      status: 'unknown',
      nextAt: null,
      reasons: ['own_clock'],
    });
  });

  it('separates a job that succeeded from what people can get', () => {
    const live = new Map([
      [
        'desktop-stable' as const,
        read({
          version: '1.0.0',
          sha: null,
          publishedAt: at('2026-12-25T10:24:00Z'),
        }),
      ],
    ]);
    const built = build(
      row({ start: 'hand', cron: null, timer: null, live: 'desktop-stable' }),
      readings({ live })
    );
    expect(built).toMatchObject({
      status: 'by_hand',
      last: { outcome: 'succeeded' },
      live: { version: '1.0.0', checkedAt: NOW },
      reasons: ['not_live_yet'],
    });
  });

  it('blocks a held web app and keeps its live commit', () => {
    const lane = {
      app: 'calendar',
      live: {
        sha: 'a'.repeat(40),
        status: {
          state: 'live',
          triggeredAt: at('2026-12-27T03:56:00Z'),
          startedAt: null,
          liveAt: at('2026-12-27T04:10:00Z'),
          logsUrl: 'https://private.example/run',
        },
      },
      inFlight: null,
      waiting: null,
      failed: null,
    } as unknown as TimelineLane;
    const data = readings({
      states: webStates(true),
      lanes: { ...read(new Map([['calendar', lane]])), full: true },
      follow: read({
        enabled: true,
        stopped: false,
        apps: new Map([
          ['calendar', { held: true, stopped: false, differs: false }],
        ]),
      }),
    });
    expect(build(webRow, data)).toMatchObject({
      status: 'blocked',
      nextAt: null,
      reasons: ['app_held'],
      last: { outcome: 'succeeded', url: null },
      live: { sha: 'a'.repeat(40) },
    });
    expect(build(webRow, { ...data, states: webStates(false) })).toMatchObject({
      status: 'off',
      reasons: ['app_held', 'timer_off'],
    });
  });

  it('says so when the release coordinator cannot be read', () => {
    expect(
      build(webRow, readings({ states: webStates(true), follow: null }))
    ).toMatchObject({ status: 'unknown', reasons: ['source_unavailable'] });
  });

  it('marks old readings as stale', () => {
    const data = readings({
      runs: new Map([
        [
          'npm.yaml',
          read([run('2026-12-29T07:20:00Z')], STALE_AFTER_MS + 1000),
        ],
      ]),
    });
    expect(build(row({}), data).stale).toBe(true);
    expect(
      buildReleaseSchedules({ rows: [], packages: [] }, data, NOW).sources
        .github.state
    ).toBe('stale');
  });

  it('sorts by next start and keeps a row for the whole inventory', () => {
    const inventory = {
      ...inventoryJson,
      rows: inventoryJson.rows as InventoryRow[],
    };
    const empty: Readings = {
      states: null,
      runs: new Map(),
      follow: null,
      lanes: null,
      live: new Map(),
      npm: new Map(),
    };
    const { rows, sources } = buildReleaseSchedules(inventory, empty, NOW);
    expect(rows.map(({ id }) => id).sort()).toEqual(
      inventory.rows.map(({ id }) => id).sort()
    );
    // Nothing can be read, so nothing may look healthy or planned.
    for (const built of rows) {
      expect(['on_schedule', 'running']).not.toContain(built.status);
      expect(built.nextAt).toBeNull();
      expect(built.live).toBeNull();
    }
    expect(sources).toMatchObject({
      github: { state: 'unavailable' },
      coordinator: { state: 'unavailable' },
      deployments: { state: 'unavailable' },
      versions: { state: 'unavailable' },
      clock: { state: 'unreadable' },
    });
    const sorted = buildReleaseSchedules(
      {
        rows: [
          row({ id: 'late', cron: '0 20 * * *' }),
          row({ id: 'bare', start: 'unknown', cron: null }),
          row({ id: 'hand', start: 'hand', cron: null }),
          row({ id: 'clock', start: 'clock' }),
          row({ id: 'soon' }),
        ],
        packages: [],
      },
      readings({
        runs: new Map([['npm.yaml', read([run('2026-12-29T07:20:00Z')])]]),
      }),
      NOW
    );
    expect(sorted.rows.map(({ id }) => id)).toEqual([
      'soon',
      'late',
      'clock',
      'hand',
      'bare',
    ]);
  });
});
