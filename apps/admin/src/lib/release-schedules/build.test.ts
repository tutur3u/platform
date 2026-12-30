import type { TimelineLane } from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  buildReleaseSchedules,
  type InventoryRow,
  type Readings,
  STALE_AFTER_MS,
} from './build';
import inventoryJson from './inventory.json';
import type { WorkflowRun, WorkflowSwitch } from './sources';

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
  matches: [],
  scheduled: true,
  createdAt: at(time),
  ...patch,
});
const lanes = (
  entries: [string, unknown][] = [],
  patch: { full?: boolean; runs?: boolean } = {},
  evidence: { age?: number; failed?: boolean } = {}
): NonNullable<Readings['lanes']> => ({
  ...read(
    new Map(
      entries.map(([app, lane]) => [
        app,
        {
          ...read(lane as TimelineLane, evidence.age),
          failed: evidence.failed ?? false,
        },
      ])
    )
  ),
  full: true,
  runs: true,
  ...patch,
});
const readings = (patch: Partial<Readings> = {}): Readings => ({
  states: read(new Map([['npm.yaml', 'on' as const]])),
  runs: new Map([['npm.yaml', read([run('2026-12-29T07:20:00Z')])]]),
  follow: read({ enabled: true, stopped: false, apps: new Map() }),
  lanes: lanes(),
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
const webStates = (timer: WorkflowSwitch) =>
  read(
    new Map<string, WorkflowSwitch>([
      ['driver.yaml', timer],
      ['calendar.yaml', 'on'],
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
      build(
        row({}),
        readings({ states: read(new Map([['npm.yaml', 'by_hand' as const]])) })
      )
    ).toMatchObject({
      status: 'off',
      nextAt: null,
      reasons: ['timer_off_by_hand'],
    });
  });

  it('never reads a timer it cannot see as on or off', () => {
    for (const states of [null, read(new Map<string, WorkflowSwitch>())])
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

  it('tells a timer that runs late from one that went quiet', () => {
    // 07:15 is within its grace time; 06:15 is not.
    const after = (time: string) =>
      build(
        row({}),
        readings({ runs: new Map([['npm.yaml', read([run(time)])]]) })
      );
    expect(after('2026-12-29T04:00:57Z')).toMatchObject({
      status: 'late',
      reasons: ['start_late'],
      last: { at: at('2026-12-29T04:00:57Z') },
    });
    expect(after('2026-12-28T04:00:57Z').status).toBe('missed');
  });

  it('judges a timer by its own starts, not by other runs', () => {
    const byHand = run('2026-12-29T07:20:00Z', { scheduled: false });
    const withRuns = (...runs: WorkflowRun[]) =>
      build(
        row({}),
        readings({ runs: new Map([['npm.yaml', read([byHand, ...runs])]]) })
      );
    expect(withRuns(run('2026-12-28T06:20:00Z'))).toMatchObject({
      status: 'started_otherwise',
      reasons: ['start_missed', 'started_otherwise'],
      last: { at: byHand.at },
      timerStartedAt: at('2026-12-28T06:20:00Z'),
    });
    expect(withRuns(run('2026-12-29T04:39:00Z'))).toMatchObject({
      status: 'started_otherwise',
      reasons: ['start_late', 'started_otherwise'],
    });
    // Too old for this window, or not a success: the timer's state stays.
    const other = (time: string, outcome: WorkflowRun['outcome']) =>
      build(
        row({}),
        readings({
          runs: new Map([
            [
              'npm.yaml',
              read([
                run(time, { scheduled: false, outcome }),
                run('2026-12-29T04:39:00Z'),
              ]),
            ],
          ]),
        })
      ).status;
    expect(other('2026-12-29T05:20:00Z', 'succeeded')).toBe('late');
    expect(other('2026-12-29T07:20:00Z', 'cancelled')).toBe('late');
    expect(other('2026-12-29T07:20:00Z', 'failed')).toBe('failed');
    // Started again a day later: that is not a start of the timer.
    expect(
      build(
        row({}),
        readings({
          runs: new Map([
            [
              'npm.yaml',
              read([
                run('2026-12-29T07:20:00Z', {
                  createdAt: at('2026-12-28T07:20:00Z'),
                }),
              ]),
            ],
          ]),
        })
      ).status
    ).toBe('missed');
    // Every listed run is newer than the last slot and none is the timer's.
    expect(withRuns()).toMatchObject({ status: 'unknown', nextAt: null });
  });

  it('says when another start made the last job, also on time', () => {
    const later = (outcome: WorkflowRun['outcome']) =>
      build(
        row({}),
        readings({
          runs: new Map([
            [
              'npm.yaml',
              read([
                run('2026-12-29T07:30:00Z', { scheduled: false, outcome }),
                run('2026-12-29T07:20:00Z'),
              ]),
            ],
          ]),
        })
      );
    expect(later('succeeded')).toMatchObject({
      status: 'on_schedule',
      reasons: ['started_otherwise'],
      timerStartedAt: at('2026-12-29T07:20:00Z'),
    });
    expect(later('running')).toMatchObject({
      status: 'running',
      reasons: ['started_otherwise'],
    });
  });

  it('gives a web row the age of its own Worker only', () => {
    const lane = lanes([['calendar', { app: 'calendar', live: null }]]);
    const built = build(
      webRow,
      readings({
        states: webStates('on'),
        lanes: { ...lane, at: NOW - STALE_AFTER_MS - 1000 },
      })
    );
    expect(built).toMatchObject({ stale: false, checkedAt: NOW });
  });

  it('calls a start that came long after its slot late', () => {
    expect(
      build(
        row({ cron: '0 */6 * * *' }),
        readings({
          runs: new Map([['npm.yaml', read([run('2026-12-29T07:30:00Z')])]]),
        })
      )
    ).toMatchObject({ status: 'late', reasons: ['start_late'] });
  });

  it('does not confirm a release that an unreadable hold could stop', () => {
    expect(build(row({ note: 'hold_unreadable' }))).toMatchObject({
      status: 'unknown',
      reasons: ['hold_unreadable'],
      nextAt: at('2026-12-29T08:15:00Z'),
    });
  });

  it('shows a failure that only the web driver knows', () => {
    const lane = {
      app: 'calendar',
      live: {
        sha: 'a'.repeat(40),
        status: {
          state: 'live',
          triggeredAt: NOW - 7_200_000,
          startedAt: null,
          liveAt: NOW - 7_000_000,
          logsUrl: null,
        },
      },
    };
    const url = 'https://github.com/tutur3u/platform/actions/runs/9';
    const attempt = { at: NOW - 3_600_000, outcome: 'failed' as const, url };
    expect(
      build(
        webRow,
        readings({
          states: webStates('on'),
          lanes: lanes([['calendar', lane]]),
          follow: read({
            enabled: true,
            stopped: false,
            apps: new Map([
              [
                'calendar',
                { held: false, stopped: false, differs: false, attempt },
              ],
            ]),
          }),
        })
      )
    ).toMatchObject({
      status: 'failed',
      last: attempt,
      live: { sha: 'a'.repeat(40) },
    });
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
          run('2026-12-29T07:20:00Z', { matches: ['canary'] }),
          run('2026-12-26T19:36:00Z', { matches: ['stable'] }),
        ]),
      ],
    ]);
    expect(
      build(
        row({ start: 'hand', cron: null, runs: 'stable' }),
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
      states: webStates('on'),
      lanes: lanes([['calendar', lane]]),
      follow: read({
        enabled: true,
        stopped: false,
        apps: new Map([
          [
            'calendar',
            { held: true, stopped: false, differs: false, attempt: null },
          ],
        ]),
      }),
    });
    expect(build(webRow, data)).toMatchObject({
      status: 'blocked',
      nextAt: null,
      reasons: ['shared_timer', 'app_held'],
      last: { outcome: 'succeeded', url: null },
      live: { sha: 'a'.repeat(40) },
    });
    expect(
      build(webRow, { ...data, states: webStates('inactive') })
    ).toMatchObject({
      status: 'off',
      reasons: ['shared_timer', 'app_held', 'timer_off_inactive'],
    });
  });

  it('plans and confirms nothing for an app with a gap in its data', () => {
    const calendar: [string, unknown] = [
      'calendar',
      { app: 'calendar', live: null },
    ];
    const complete = readings({
      states: webStates('on'),
      lanes: lanes([calendar]),
      follow: read({
        enabled: true,
        stopped: false,
        apps: new Map([
          [
            'calendar',
            { held: false, stopped: false, differs: false, attempt: null },
          ],
        ]),
      }),
    });
    expect(build(webRow, complete)).toMatchObject({
      status: 'on_schedule',
      nextAt: at('2026-12-29T08:00:00Z'),
    });
    const gaps: Partial<Readings>[] = [
      { follow: null },
      { follow: read({ enabled: true, stopped: false, apps: new Map() }) },
      { states: read(new Map([['driver.yaml', 'on' as const]])) },
      { lanes: null },
      { lanes: lanes([], { full: false }) },
      { lanes: lanes() },
      { lanes: lanes([calendar], { runs: false }) },
      { lanes: lanes([calendar], {}, { age: 60_000, failed: true }) },
    ];
    for (const gap of gaps) {
      const built = build(webRow, { ...complete, ...gap });
      expect(built).toMatchObject({ status: 'unknown', nextAt: null });
      expect(built.reasons).toContain('source_unavailable');
    }
  });

  it('plans nothing from a value it could not refresh', () => {
    const failed = <T>(value: T) => ({ ...read(value, 180_000), failed: true });
    for (const patch of [
      { states: failed(new Map([['npm.yaml', 'on' as const]])) },
      {
        runs: new Map([['npm.yaml', failed([run('2026-12-29T07:20:00Z')])]]),
      },
    ])
      expect(build(row({}), readings(patch))).toMatchObject({
        status: 'unknown',
        nextAt: null,
        stale: true,
      });
  });

  it('builds a run link from its number only', () => {
    const lane = (logsUrl: string) =>
      readings({
        lanes: lanes([
          [
            'calendar',
            {
              app: 'calendar',
              live: null,
              failed: {
                sha: null,
                status: {
                  state: 'failed',
                  triggeredAt: NOW,
                  startedAt: null,
                  liveAt: null,
                  logsUrl,
                },
              },
            },
          ],
        ]),
      });
    const runs = 'https://github.com/tutur3u/platform/actions/runs';
    expect(build(webRow, lane(`${runs}/12/job/3?x=y`)).last?.url).toBe(
      `${runs}/12`
    );
    for (const url of [
      `${runs}/12evil`,
      'https://github.com/other/private/actions/runs/12',
    ])
      expect(build(webRow, lane(url)).last?.url).toBeNull();
  });

  it('shows no release state of another repository', () => {
    const rows = (inventoryJson.rows as InventoryRow[]).filter(
      (entry) => entry.note === 'other_repository'
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const entry of rows) {
      const name = entry.id.replace('web-', '');
      const lane = {
        app: name,
        live: {
          sha: 'b'.repeat(40),
          status: { state: 'live', triggeredAt: NOW, liveAt: NOW },
        },
      };
      expect(
        build(entry, readings({ lanes: lanes([[name, lane]]) }))
      ).toMatchObject({ status: 'unknown', last: null, live: null });
    }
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
