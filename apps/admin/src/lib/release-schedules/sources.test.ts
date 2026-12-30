import { describe, expect, it, vi } from 'vitest';
import { createReadings } from './reading';
import {
  createReaders,
  parseFollow,
  parseLive,
  parseRuns,
  parseWorkflowStates,
} from './sources';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe('release schedule sources', () => {
  it('tells who switched a workflow off', () => {
    const states = [
      'active',
      'disabled_manually',
      'disabled_inactivity',
      'disabled_fork',
    ].map((state, index) => ({
      path: `.github/workflows/w${index}.yaml`,
      state,
    }));
    expect(
      parseWorkflowStates({ total_count: 4, workflows: states })?.states
    ).toEqual([
      ['w0.yaml', 'on'],
      ['w1.yaml', 'by_hand'],
      ['w2.yaml', 'inactive'],
      ['w3.yaml', 'off'],
    ]);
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
    expect(parseRuns({ message: 'Not Found' })).toBeNull();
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

  it('counts only runs of main and builds their links itself', () => {
    const runs = parseRuns(
      {
        workflow_runs: [
          {
            id: 7,
            created_at: '2026-12-28T07:20:00Z',
            run_started_at: '2026-12-29T07:20:00Z',
            head_branch: 'main',
            status: 'completed',
            conclusion: 'success',
            event: 'schedule',
            display_title: 'Release',
            html_url: 'https://elsewhere.example',
          },
          {
            id: 8,
            created_at: '2026-12-29T07:30:00Z',
            head_branch: 'feature',
            status: 'completed',
            conclusion: 'success',
          },
        ],
      },
      ['^Release', '^Other']
    );
    expect(runs).toHaveLength(1);
    expect(runs?.[0]).toMatchObject({
      at: Date.parse('2026-12-29T07:20:00Z'),
      createdAt: Date.parse('2026-12-28T07:20:00Z'),
      matches: ['^Release'],
      outcome: 'succeeded',
      scheduled: true,
      url: 'https://github.com/tutur3u/platform/actions/runs/7',
    });
  });

  it('answers null when part of the workflow list is missing', async () => {
    const fetcher = vi.fn(async (url: string) =>
      url.endsWith('page=1')
        ? json({
            total_count: 101,
            workflows: Array.from({ length: 100 }, (_, index) => ({
              path: `.github/workflows/w${index}.yaml`,
              state: 'active',
            })),
          })
        : json({}, 500)
    );
    const readers = createReaders({ fetcher, token: 'test-token' });
    expect(await readers.workflowStates()).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('sends the GitHub token to GitHub only', async () => {
    const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
      json({ latest: '0.37.0', version: '1.0.0', workflow_runs: [] })
    );
    const readers = createReaders({ fetcher, token: 'test-token' });
    await readers.runs('npm.yaml', []);
    expect(await readers.npm('@scope/name')).toBe('0.37.0');
    await readers.live('desktop-stable');
    const authorized = fetcher.mock.calls
      .filter(([, init]) => new Headers(init?.headers).has('Authorization'))
      .map(([url]) => new URL(url).host);
    expect(authorized).toEqual(['api.github.com']);
    expect(fetcher).toHaveBeenCalledTimes(3);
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
