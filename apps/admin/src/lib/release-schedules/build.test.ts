import type { TimelineLane } from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  buildReleaseSchedules,
  type InventoryRow,
  type Readings,
  STALE_AFTER_MS,
} from './build';
import inventoryJson from './inventory.json';
import type { Reading } from './reading';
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
  step: null,
  clockStep: null,
  hold: false,
  offBetween: false,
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
  steps: null,
  holdUntil: null,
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
const PATTERNS = ['^', 'canary', 'stable', 'ios', '^sign ', '^publish '];
type Patch = Omit<Partial<Readings>, 'runs'> & {
  runs?: Map<string, Reading<WorkflowRun[]> | null>;
};
/** The web timer runs well unless a test puts its own runs in its place. */
const withWebTimer = (runs: NonNullable<Patch['runs']>) =>
  new Map<string, Reading<WorkflowRun[]> | null>([
    ['driver.yaml', read([run('2026-12-29T07:05:00Z', { matches: ['^'] })])],
    ...runs,
  ]);
const readings = ({ runs, ...patch }: Patch = {}): Readings => ({
  states: read(new Map([['npm.yaml', 'on' as const]])),
  webTimer: read({ enabled: true, leftOut: [] }),
  runs: new Map(
    [
      ...withWebTimer(
        runs ?? new Map([['npm.yaml', read([run('2026-12-29T07:20:00Z')])]])
      ),
    ].flatMap(([file, reading]) =>
      reading
        ? [
            [
              file,
              {
                ...reading,
                value: { patterns: PATTERNS, runs: reading.value },
              },
            ] as const,
          ]
        : []
    )
  ),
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
  step: 'job:go',
});
const webStates = (timer: WorkflowSwitch) =>
  read(
    new Map<string, WorkflowSwitch>([
      ['driver.yaml', timer],
      ['calendar.yaml', 'on'],
    ])
  );

const liveLane = {
  app: 'calendar',
  live: {
    sha: 'a'.repeat(40),
    status: {
      state: 'live',
      triggeredAt: at('2026-12-28T07:00:00Z'),
      startedAt: null,
      liveAt: at('2026-12-28T07:10:00Z'),
      logsUrl: null,
    },
  },
};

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

  it('does not call a start missed that came after the reading', () => {
    // 80 minutes old, so read at 06:15; the 06:20 start cannot be in it.
    const runs = new Map([
      ['npm.yaml', read([run('2026-12-29T05:20:00Z')], 80 * 60_000)],
    ]);
    expect(build(row({}), readings({ runs })).status).toBe('on_schedule');
    const fresh = new Map([['npm.yaml', read([run('2026-12-29T05:20:00Z')])]]);
    expect(build(row({}), readings({ runs: fresh })).status).toBe('late');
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
      status: 'on_schedule',
      reasons: ['started_otherwise'],
      last: { at: byHand.at },
      timerStartedAt: at('2026-12-28T06:20:00Z'),
    });
    expect(withRuns(run('2026-12-29T04:39:00Z'))).toMatchObject({
      status: 'on_schedule',
      reasons: ['started_otherwise'],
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

  it('is green only after a job that ended well', () => {
    const show = (outcome: WorkflowRun['outcome'], entry = row({})) =>
      build(
        entry,
        readings({
          runs: new Map([
            [
              'npm.yaml',
              read([
                run('2026-12-29T07:20:00Z', { outcome, steps: ['Reserve'] }),
                run('2026-12-29T06:20:00Z', { steps: ['Reserve'] }),
              ]),
            ],
          ]),
        })
      );
    const clock = row({ start: 'clock', clockStep: 'Reserve' });
    for (const entry of [row({}), clock]) {
      expect(show('succeeded', entry).status).toBe('on_schedule');
      expect(show('cancelled', entry)).toMatchObject({
        status: 'skipped',
        reasons: ['last_attempt_cancelled'],
      });
      expect(show('unknown', entry)).toMatchObject({
        status: 'unknown',
        nextAt: null,
        reasons: ['source_unavailable'],
      });
    }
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

  it('says until when a release is held at least, and plans no start', () => {
    const entry = row({ hold: true, step: 'Deliver' });
    const held = (holdUntil: string) =>
      build(
        entry,
        readings({
          runs: new Map([
            [
              'npm.yaml',
              read([
                run('2026-12-29T07:20:00Z', {
                  steps: [],
                  holdUntil: at(holdUntil),
                }),
              ]),
            ],
          ]),
        })
      );
    expect(held('2026-12-29T13:30:00Z')).toMatchObject({
      status: 'blocked',
      reasons: ['on_hold'],
      holdUntil: at('2026-12-29T13:30:00Z'),
      nextAt: null,
      last: { outcome: 'nothing' },
    });
    // The hold is over, but the next start has not come yet.
    expect(held('2026-12-29T07:30:00Z')).toMatchObject({
      status: 'skipped',
      reasons: ['nothing_released'],
      holdUntil: null,
      nextAt: at('2026-12-29T08:15:00Z'),
    });
  });

  it('counts a run as a release only if its release step ran', () => {
    const entry = row({ start: 'hand', cron: null, step: 'Deliver' });
    const show = (...runs: WorkflowRun[]) =>
      build(entry, readings({ runs: new Map([['npm.yaml', read(runs)]]) }))
        .last;
    const test = run('2026-12-29T07:20:00Z', { steps: [] });
    const real = run('2026-12-29T04:25:00Z', { steps: ['Deliver'] });
    const old = run('2026-12-28T04:25:00Z');
    expect(show(test, real)).toMatchObject({
      at: real.at,
      outcome: 'succeeded',
    });
    expect(show(test)).toMatchObject({ at: test.at, outcome: 'nothing' });
    // Nobody looked at the steps of the old run, so it proves nothing.
    expect(show(test, old)).toMatchObject({ at: test.at, outcome: 'nothing' });
    expect(show(old)).toBeNull();
    expect(
      show(run('2026-12-29T07:20:00Z', { outcome: 'failed', steps: [] }))
    ).toMatchObject({ outcome: 'failed' });
  });

  it('keeps a workflow that is off between two releases', () => {
    const states = read(new Map([['npm.yaml', 'by_hand' as const]]));
    const hand = { start: 'hand' as const, cron: null, timer: null };
    expect(build(row(hand), readings({ states })).status).toBe('off');
    expect(
      build(row({ ...hand, offBetween: true }), readings({ states })).status
    ).toBe('by_hand');
  });

  it('asks for a newer file when nobody looked for these runs', () => {
    expect(build(row({ runs: 'brand new' }))).toMatchObject({
      status: 'unknown',
      nextAt: null,
      reasons: ['github_unread', 'source_unavailable'],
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
                {
                  held: false,
                  stopped: false,
                  differs: false,
                  stuck: false,
                  attempt,
                },
              ],
            ]),
          }),
        })
      )
    ).toMatchObject({
      status: 'failed',
      // The web timer may not try this app again by itself.
      nextAt: null,
      reasons: expect.arrayContaining(['waits_after_failure']),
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

  it('calls the release clock on only by its own recent runs', () => {
    const entry = row({
      start: 'clock',
      cron: '45 3,7,11,15,19,23 * * *',
      clockStep: 'Reserve',
      step: 'Deliver',
    });
    const show = (...runs: WorkflowRun[]) =>
      build(entry, readings({ runs: new Map([['npm.yaml', read(runs)]]) }));
    const byHand = run('2026-12-29T06:34:00Z', {
      scheduled: false,
      steps: ['Deliver'],
    });
    const clock = (time: string, patch: Partial<WorkflowRun> = {}) =>
      run(time, { scheduled: false, steps: ['Reserve', 'Deliver'], ...patch });
    expect(show(byHand)).toMatchObject({
      status: 'off',
      nextAt: null,
      last: { outcome: 'succeeded' },
      reasons: ['clock_quiet'],
    });
    expect(show(clock('2026-12-29T03:50:00Z'))).toMatchObject({
      status: 'on_schedule',
      nextAt: at('2026-12-29T07:45:00Z'),
      reasons: [],
    });
    expect(show(clock('2026-12-28T23:50:00Z'))).toMatchObject({
      status: 'late',
      reasons: ['start_missed'],
    });
    expect(show(clock('2026-12-28T03:50:00Z'))).toMatchObject({
      status: 'off',
      nextAt: null,
      reasons: ['clock_quiet'],
    });
    expect(
      show(clock('2026-12-29T03:50:00Z', { steps: ['Reserve'] }))
    ).toMatchObject({ status: 'skipped', reasons: ['nothing_released'] });
    expect(build(entry, readings({ states: null }))).toMatchObject({
      status: 'unknown',
      nextAt: null,
    });
  });

  it('names what nothing here releases without calling it unknown', () => {
    const plain = { cron: null, timer: null, workflow: null, evidence: null };
    expect(
      build(row({ ...plain, start: 'unlisted', note: 'build_only' }))
    ).toMatchObject({ status: 'no_timer', reasons: ['build_only'] });
    expect(
      build(row({ ...plain, start: 'elsewhere', note: 'other_repository' }))
    ).toMatchObject({ status: 'elsewhere', reasons: ['other_repository'] });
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

  it('counts the releases of two workflows, each by its own step', () => {
    const entry = row({
      start: 'hand',
      cron: null,
      timer: null,
      runs: 'ios',
      step: 'Deliver',
      also: [
        { workflow: 'new.yaml', runs: 'ios', publishes: true, step: 'Send' },
      ],
    });
    const show = (newer: string[]) =>
      build(
        entry,
        readings({
          runs: new Map([
            [
              'npm.yaml',
              read([
                run('2026-12-28T08:00:00Z', {
                  matches: ['ios'],
                  steps: ['Deliver'],
                }),
              ]),
            ],
            [
              'new.yaml',
              read([
                run('2026-12-29T03:00:00Z', { matches: ['ios'], steps: newer }),
              ]),
            ],
          ]),
        })
      ).last;
    expect(show(['Send'])?.at).toBe(Date.parse('2026-12-29T03:00:00Z'));
    // The newer run sent nothing, so the older release stays the last one.
    expect(show([])?.at).toBe(Date.parse('2026-12-28T08:00:00Z'));
  });

  describe('a row with several ways to release', () => {
    const entry = row({
      start: 'hand',
      cron: null,
      timer: null,
      live: 'desktop-stable',
      runs: 'stable',
      also: [
        { workflow: 'sign.yaml', runs: '^sign ', publishes: false },
        { workflow: 'publish.yaml', runs: '^publish ', publishes: true },
      ],
    });
    const files = ['npm.yaml', 'sign.yaml', 'publish.yaml'];
    const signed = (outcome: WorkflowRun['outcome'] = 'succeeded') =>
      run('2026-12-28T08:00:00Z', { outcome, matches: ['^sign '] });
    const published = (outcome: WorkflowRun['outcome']) =>
      run('2026-12-29T07:00:00Z', { outcome, matches: ['^publish '] });
    const show = (
      publicSince: string,
      sign: WorkflowRun[],
      publish: WorkflowRun[] | null,
      off: string[] = []
    ) =>
      build(
        entry,
        readings({
          states: read(
            new Map(
              files.map((file): [string, WorkflowSwitch] => [
                file,
                off.includes(file) ? 'by_hand' : 'on',
              ])
            )
          ),
          runs: new Map([
            [
              'npm.yaml',
              read([run('2026-12-25T09:00:00Z', { matches: ['stable'] })]),
            ],
            ['sign.yaml', read(sign)],
            ['publish.yaml', publish && read(publish)],
          ]),
          live: new Map([
            [
              'desktop-stable' as const,
              read({
                version: '1.0.0',
                sha: null,
                publishedAt: at(publicSince),
              }),
            ],
          ]),
        })
      );
    const OLD = '2026-12-25T10:24:00Z';
    // The public file carries the time of the signing, not of the publishing.
    const NEW = '2026-12-28T08:40:00Z';

    it('says that a signed version is not public, and no release', () => {
      expect(show(OLD, [signed()], [])).toMatchObject({
        status: 'by_hand',
        last: null,
        reasons: ['signed_not_public'],
      });
    });

    it('does not doubt a version that was published after its signing', () => {
      expect(show(NEW, [signed()], [published('succeeded')])).toMatchObject({
        last: { at: at('2026-12-29T07:00:00Z'), outcome: 'succeeded' },
        reasons: [],
      });
    });

    it('lets only the public file say what people have', () => {
      // Failed after the file had changed, and before it.
      expect(show(NEW, [signed()], [published('failed')]).reasons).toEqual([
        'last_attempt_failed',
      ]);
      expect(show(OLD, [signed()], [published('failed')]).reasons).toEqual([
        'last_attempt_failed',
        'signed_not_public',
      ]);
      // Gone back: the old file is there again.
      expect(show(OLD, [signed()], [published('succeeded')]).reasons).toEqual([
        'signed_not_public',
      ]);
    });

    it('shows a run that waits for approval as waiting', () => {
      expect(show(OLD, [signed()], [published('waiting')])).toMatchObject({
        status: 'by_hand',
        last: { outcome: 'waiting' },
      });
    });

    it('leaves out other runs of the same workflows', () => {
      const other = run('2026-12-29T07:10:00Z', { outcome: 'failed' });
      expect(show(OLD, [other, signed()], [other])).toMatchObject({
        last: null,
        reasons: ['signed_not_public'],
      });
    });

    it('does not judge the public file by a publishing run alone', () => {
      const other = run('2026-12-25T09:00:00Z', { outcome: 'skipped' });
      expect(show(NEW, [other], [published('succeeded')]).reasons).toEqual([]);
    });

    it('says when one of the ways could not be read', () => {
      expect(show(OLD, [signed('failed')], null).reasons).toContain(
        'github_unread'
      );
    });

    it('is off only when every way is off', () => {
      expect(show(OLD, [], [], files.slice(1)).status).toBe('by_hand');
      expect(show(OLD, [], [], files)).toMatchObject({
        status: 'off',
        reasons: ['publisher_off'],
      });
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
            {
              held: true,
              stopped: false,
              differs: false,
              stuck: false,
              attempt: null,
            },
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

  it('plans nothing while the web timer is off or leaves the app out', () => {
    const free = {
      held: false,
      stopped: false,
      differs: false,
      stuck: false,
      attempt: null,
    };
    const show = (webTimer: Readings['webTimer']) =>
      build(
        webRow,
        readings({
          states: webStates('on'),
          lanes: lanes([['calendar', liveLane]]),
          follow: read({
            enabled: true,
            stopped: false,
            apps: new Map([['calendar', free]]),
          }),
          webTimer,
        })
      );
    expect(show(read({ enabled: true, leftOut: ['chat'] })).status).toBe(
      'on_schedule'
    );
    expect(show(read({ enabled: true, leftOut: ['calendar'] }))).toMatchObject({
      status: 'blocked',
      nextAt: null,
      reasons: ['shared_timer', 'left_out'],
    });
    expect(show(read({ enabled: false, leftOut: [] }))).toMatchObject({
      status: 'blocked',
      nextAt: null,
      reasons: ['shared_timer', 'driver_off'],
    });
    for (const unclear of [null, read({ enabled: true, leftOut: null })])
      expect(show(unclear)).toMatchObject({ status: 'unknown', nextAt: null });
  });

  it('is not green while the web timer may pass the app over', () => {
    const data = readings({
      states: webStates('on'),
      lanes: lanes([['calendar', liveLane]]),
      follow: read({
        enabled: true,
        stopped: false,
        apps: new Map([
          [
            'calendar',
            {
              held: false,
              stopped: false,
              differs: false,
              stuck: true,
              attempt: null,
            },
          ],
        ]),
      }),
    });
    expect(build(webRow, data)).toMatchObject({
      status: 'blocked',
      nextAt: null,
      reasons: ['shared_timer', 'waits_after_failure'],
    });
  });

  it('is not green while the web timer itself does not run well', () => {
    const free = {
      held: false,
      stopped: false,
      differs: false,
      stuck: false,
      attempt: null,
    };
    const show = (...runs: WorkflowRun[]) =>
      build(
        webRow,
        readings({
          states: webStates('on'),
          lanes: lanes([['calendar', liveLane]]),
          follow: read({
            enabled: true,
            stopped: false,
            apps: new Map([['calendar', free]]),
          }),
          runs: new Map([
            [
              'driver.yaml',
              read(runs.map((one) => ({ ...one, matches: ['^'] }))),
            ],
          ]),
        })
      );
    const good = run('2026-12-29T06:05:00Z');
    const byHand = { scheduled: false };
    const planned = {
      status: 'on_schedule',
      nextAt: at('2026-12-29T08:00:00Z'),
    };
    expect(show(run('2026-12-29T07:05:00Z'), good)).toMatchObject(planned);
    expect(
      show(run('2026-12-29T07:05:00Z', { outcome: 'running' }), good)
    ).toMatchObject(planned);
    // Red because one app failed; the timer went on.
    const oneAppFailed = run('2026-12-29T07:05:00Z', {
      outcome: 'failed',
      steps: ['job:go'],
    });
    expect(show(oneAppFailed, good)).toMatchObject(planned);
    // The newest start failed, was skipped, or a run by hand failed after it.
    for (const runs of [
      [run('2026-12-29T07:05:00Z', { outcome: 'failed', steps: [] }), good],
      [run('2026-12-29T07:05:00Z', { outcome: 'skipped' }), good],
      [
        run('2026-12-29T07:05:00Z', {
          ...byHand,
          outcome: 'failed',
          steps: [],
        }),
        good,
      ],
      [
        run('2026-12-29T07:15:00Z', byHand),
        run('2026-12-29T07:05:00Z', { outcome: 'failed', steps: [] }),
      ],
    ])
      expect(show(...runs)).toMatchObject({
        status: 'blocked',
        nextAt: null,
        reasons: ['shared_timer', 'driver_failed'],
      });
    // Nobody looked at the jobs of the failed run, so nothing is claimed.
    expect(
      show(run('2026-12-29T07:05:00Z', { outcome: 'failed' }), good)
    ).toMatchObject({ status: 'unknown', nextAt: null });
    // No start at all, only an old one, or the first one still running.
    for (const runs of [[], [run('2026-12-27T07:05:00Z')]])
      expect(show(...runs)).toMatchObject({
        status: 'missed',
        nextAt: null,
        reasons: ['shared_timer', 'start_missed'],
      });
    expect(
      show(run('2026-12-29T07:05:00Z', { outcome: 'running' }))
    ).toMatchObject({ status: 'unknown', nextAt: null });
  });

  it('plans nothing for an app with a written hold', () => {
    const entry = { ...webRow, note: 'policy_held' as const };
    const free = {
      held: false,
      stopped: false,
      differs: false,
      stuck: false,
      attempt: null,
    };
    const data = readings({
      states: webStates('on'),
      lanes: lanes([['calendar', liveLane]]),
      follow: read({
        enabled: true,
        stopped: false,
        apps: new Map([['calendar', free]]),
      }),
    });
    expect(build(webRow, data).status).toBe('on_schedule');
    expect(build(entry, data)).toMatchObject({
      status: 'blocked',
      nextAt: null,
      reasons: ['policy_held', 'shared_timer'],
    });
  });

  it('plans and confirms nothing for an app with a gap in its data', () => {
    const calendar: [string, unknown] = ['calendar', liveLane];
    const complete = readings({
      states: webStates('on'),
      lanes: lanes([calendar]),
      follow: read({
        enabled: true,
        stopped: false,
        apps: new Map([
          [
            'calendar',
            {
              held: false,
              stopped: false,
              differs: false,
              stuck: false,
              attempt: null,
            },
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
      { runs: new Map() },
      { lanes: lanes([], { full: false }) },
      { lanes: lanes() },
      { lanes: lanes([calendar], {}, { age: 60_000, failed: true }) },
    ];
    for (const gap of gaps) {
      const built = build(webRow, { ...complete, ...gap });
      expect(built).toMatchObject({ status: 'unknown', nextAt: null });
      expect(
        built.reasons.some(
          (reason) =>
            reason.endsWith('_unread') || reason === 'source_unavailable'
        )
      ).toBe(true);
    }
    // Only failed releases by hand would be known from these runs.
    expect(
      build(webRow, {
        ...complete,
        lanes: lanes([calendar], { runs: false }),
      })
    ).toMatchObject({
      status: 'on_schedule',
      reasons: ['runs_unread', 'shared_timer'],
    });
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
      ).toMatchObject({ status: 'elsewhere', last: null, live: null });
    }
  });

  it('marks old readings as stale', () => {
    const age = STALE_AFTER_MS + 1000;
    const old = read(new Map([['npm.yaml', 'on' as const]]), age);
    const data = readings({ states: old });
    expect(build(row({}), data).stale).toBe(true);
    // The status file is written about once an hour.
    const file = readings({ states: { ...old, freshMs: 2 * age } });
    expect(build(row({}), file).stale).toBe(false);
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
      webTimer: null,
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
    });
    const sorted = buildReleaseSchedules(
      {
        rows: [
          row({ id: 'late', cron: '0 20 * * *' }),
          row({ id: 'bare', start: 'unlisted', cron: null }),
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
