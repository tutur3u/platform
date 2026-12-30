import { describe, expect, it, vi } from 'vitest';
import { createReadings } from './reading';
import { createReaders, parseFollow, parseLive, parseStatus } from './sources';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('release schedule sources', () => {
  const file = (patch: object = {}, run: object = {}) => ({
    schema: 1,
    writtenAt: '2026-12-29T07:30:00.000Z',
    webTimer: { enabled: true, leftOut: ['admin'] },
    workflows: {
      'npm.yaml': {
        state: 'active',
        patterns: ['^Release'],
        runs: [
          {
            id: 7,
            at: '2026-12-29T07:20:00.000Z',
            created: '2026-12-28T07:20:00.000Z',
            outcome: 'succeeded',
            scheduled: true,
            matches: ['^Release'],
            steps: ['Deliver'],
            holdUntil: null,
            title: 'not asked for',
            ...run,
          },
        ],
      },
      'timer.yaml': { state: 'disabled_manually', patterns: [], runs: null },
      ...patch,
    },
  });

  it('reads the status file and builds the links itself', () => {
    const status = parseStatus(
      file({
        'quiet.yaml': { state: 'disabled_inactivity', patterns: [], runs: [] },
        'fork.yaml': { state: 'disabled_fork', patterns: [], runs: null },
      })
    );
    expect(status?.writtenAt).toBe(Date.parse('2026-12-29T07:30:00Z'));
    expect(status?.webTimer).toEqual({ enabled: true, leftOut: ['admin'] });
    expect([...(status?.states ?? [])]).toEqual([
      ['npm.yaml', 'on'],
      ['timer.yaml', 'by_hand'],
      ['quiet.yaml', 'inactive'],
      ['fork.yaml', 'off'],
    ]);
    expect(status?.runs.get('timer.yaml')).toBeUndefined();
    expect(status?.runs.get('npm.yaml')).toEqual({
      patterns: ['^Release'],
      runs: [
        {
          at: Date.parse('2026-12-29T07:20:00Z'),
          createdAt: Date.parse('2026-12-28T07:20:00Z'),
          outcome: 'succeeded',
          url: 'https://github.com/tutur3u/platform/actions/runs/7',
          matches: ['^Release'],
          scheduled: true,
          steps: ['Deliver'],
          holdUntil: null,
        },
      ],
    });
  });

  it('takes the status file as a whole or not at all', () => {
    for (const value of [
      { ...file(), schema: 2 },
      { ...file(), writtenAt: 'today' },
      { ...file(), webTimer: undefined },
      { ...file(), webTimer: { enabled: true, leftOut: 'admin' } },
      file({ 'x.yaml': { state: 'active', runs: [] } }),
      file({}, { outcome: 'great' }),
      file({}, { steps: 'Deliver' }),
      file({}, { at: null }),
      { message: 'Not Found' },
      null,
    ])
      expect(parseStatus(value)).toBeNull();
  });

  it('keeps no hold note, actor or unknown field from the coordinator', () => {
    const state = parseFollow({
      enabled: true,
      meta: { stopped: false, stopReason: 'private note' },
      apps: [
        {
          app: 'calendar',
          held: true,
          holdReason: 'private note',
          actor: 'someone',
          blockedByEnv: false,
          liveDiverged: true,
          inFlight: null,
          queued: { lastError: 'private note' },
          lastOutcome: {
            outcome: 'failed',
            reason: 'private note',
            runId: 9,
            finishedAt: 5,
          },
        },
      ],
    });
    expect(state?.apps.get('calendar')).toEqual({
      held: true,
      stopped: false,
      differs: true,
      stuck: true,
      attempt: {
        at: 5,
        outcome: 'failed',
        url: 'https://github.com/tutur3u/platform/actions/runs/9',
      },
    });
    expect(JSON.stringify([...(state?.apps ?? [])])).not.toContain('private');
  });

  it('refuses answers of another shape', () => {
    expect(parseFollow({ error: 'MAIN_FOLLOW_UNCONFIGURED' })).toBeNull();
    expect(parseFollow({ enabled: true, meta: {}, apps: [] })).toBeNull();
    expect(
      parseFollow({
        enabled: true,
        meta: { stopped: false },
        apps: [{ app: 'calendar', held: false, blockedByEnv: false }],
      })
    ).toBeNull();
    expect(parseLive({ version: '<script>' })).toBeNull();
  });

  it('reads versions, builds and publish times', () => {
    expect(
      parseLive({ version: '1.0.0', published: '2026-12-25T10:24:00Z' })
    ).toEqual({
      version: '1.0.0',
      sha: null,
      publishedAt: Date.parse('2026-12-25T10:24:00Z'),
    });
    expect(parseLive({ version: '0.27.63', build: 1000045 })?.version).toBe(
      '0.27.63 (1000045)'
    );
  });

  it('reads public addresses only, without a key', async () => {
    const fetcher = vi.fn(async (url: string, _init?: RequestInit) =>
      json(
        url.endsWith('/release-schedules.json')
          ? file()
          : { latest: '0.37.0', version: '1.0.0' }
      )
    );
    const readers = createReaders({ fetcher });
    expect((await readers.status())?.states.get('npm.yaml')).toBe('on');
    expect(await readers.npm('@scope/name')).toBe('0.37.0');
    await readers.live('desktop-stable');
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, init] of fetcher.mock.calls)
      expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });
});

describe('shared readings', () => {
  it('shares reads, waits after a failure and lends the last value', async () => {
    let now = 0;
    const readings = createReadings({
      ttlMs: 100,
      backoffMs: 50,
      now: () => now,
    });
    const load = vi.fn<() => Promise<string | null>>();
    load.mockResolvedValueOnce('first');
    const both = await Promise.all([
      readings.read('key', load),
      readings.read('key', load),
    ]);
    expect(both).toEqual([
      { value: 'first', at: 0, failed: false },
      { value: 'first', at: 0, failed: false },
    ]);
    expect(load).toHaveBeenCalledOnce();

    now = 100;
    load.mockRejectedValueOnce(new Error('down'));
    const lent = { value: 'first', at: 0, failed: true };
    expect(await readings.read('key', load)).toEqual(lent);
    now = 120;
    expect(await readings.read('key', load)).toEqual(lent);
    expect(load).toHaveBeenCalledTimes(2);

    now = 60 * 60_000;
    load.mockResolvedValueOnce(null);
    expect(await readings.read('key', load)).toBeNull();
  });
});
