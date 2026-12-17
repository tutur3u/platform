/**
 * A manual check makes merged work Live only for an app that reports no
 * version, only for the release that was checked, and only while that release
 * can be assumed to be the running one. Each rule has the variant that must
 * not count.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { manualChecks } from '../content/manual-checks.ts';
import { tracks } from '../content/tracks.ts';
import type { StackObservation } from '../tech-stack.ts';
import { parseEvidence } from './evidence.ts';
import {
  type ManualCheck,
  manualCheckProblems,
  type PublicCheck,
  publicChecks,
} from './manual-checks.ts';
import type { LiveData } from './model.ts';
import {
  type Deliverable,
  deriveDeliverable,
  indexLiveData,
} from './status.ts';

const sha = (char: string) => char.repeat(40);
const CITED = sha('a');
const RELEASE = sha('b');
const NEXT = sha('c');
const HEAD = sha('d');
const MERGED = '2026-12-15T06:00:00.000Z';
const CHECKED = '2026-12-16T06:00:00.000Z';
const NOW = '2026-12-17T06:00:00.000Z';
const DAY = 86_400_000;

const item = (overrides: Partial<Deliverable> = {}): Deliverable => ({
  id: 'x',
  title: 'X',
  prs: [],
  commits: [CITED],
  app: 'mastermind',
  fallback: 'in_progress',
  ...overrides,
});

const record = (overrides: Partial<ManualCheck> = {}): ManualCheck => ({
  app: 'mastermind',
  release: RELEASE,
  checkedAt: CHECKED,
  by: 'octocat',
  evidence: 'https://github.com/tutur3u/platform/actions/runs/1',
  items: ['x'],
  ...overrides,
});

const data: LiveData = {
  schema: 1,
  generatedAt: NOW,
  source: 'build',
  main: null,
  prs: [],
  hosts: [],
};

const stack = (commit: string | null): StackObservation => ({
  schema: 1,
  checkedAt: NOW,
  mode: 'probed',
  source: 'build',
  main: null,
  apps: [
    {
      id: 'mastermind',
      platform: 'workers',
      commit,
      commitAt: commit ? MERGED : null,
      builtAt: null,
      behindBy: null,
      endpoint: 'target',
    },
  ],
});

const status = (
  checks: PublicCheck[],
  {
    commit = null as string | null,
    behind = { [RELEASE]: [] } as Record<string, string[]>,
    now = Date.parse(NOW),
    deliverable = item(),
    live = data,
  } = {}
) =>
  deriveDeliverable(
    deliverable,
    indexLiveData(live, [{ sha: CITED, at: MERGED }], {
      stacks: [stack(commit)],
      deliveries: [{ head: HEAD, behind }],
      checks,
      now,
    })
  ).status;

const WAITING = 'waiting_for_prod_sync';

describe('manual checks: status', () => {
  const checks = publicChecks([record()]);

  it('makes checked work live while the page cannot read its version', () => {
    assert.equal(status([]), WAITING);
    assert.equal(status(checks), 'live');
  });

  it('broken variant: a check says nothing about another item', () => {
    assert.equal(status(publicChecks([record({ items: ['y'] })])), WAITING);
  });

  it('broken variant: the checked release must contain the work', () => {
    assert.equal(status(checks, { behind: { [RELEASE]: [CITED] } }), WAITING);
    // Nor one this build could not find.
    assert.equal(status(checks, { behind: {} }), WAITING);
  });

  it('goes stale once a newer release is recorded', () => {
    const newer = record({
      release: NEXT,
      checkedAt: '2026-12-16T09:00:00.000Z',
      items: [],
    });
    assert.equal(status(publicChecks([record(), newer])), WAITING);
    assert.equal(status(publicChecks([newer, record()])), WAITING);
    // An older release says nothing about the newer check.
    const older = { ...newer, checkedAt: '2026-12-15T09:00:00.000Z' };
    assert.equal(status(publicChecks([record(), older])), 'live');
  });

  it('goes stale once the app reports another version', () => {
    assert.equal(status(checks, { commit: NEXT }), WAITING);
    assert.equal(status(checks, { commit: RELEASE }), 'live');
  });

  it('goes stale after 14 days, when a release could have passed unseen', () => {
    const at = Date.parse(CHECKED);
    assert.equal(status(checks, { now: at + 14 * DAY }), 'live');
    assert.equal(status(checks, { now: at + 14 * DAY + 1 }), WAITING);
    // Nor does one from the future count.
    assert.equal(status(checks, { now: at - DAY }), WAITING);
  });

  it('broken variant: without a clock no check counts', () => {
    const index = indexLiveData(data, [{ sha: CITED, at: MERGED }], {
      stacks: [stack(null)],
      deliveries: [{ head: HEAD, behind: { [RELEASE]: [] } }],
      checks,
    });
    assert.equal(deriveDeliverable(item(), index).status, WAITING);
  });

  it('goes stale when any observation names another version', () => {
    const host = (commit: string) => ({
      live: {
        ...data,
        hosts: [
          {
            app: 'mastermind',
            platform: 'workers' as const,
            commit,
            commitAt: null,
            behindBy: null,
          },
        ],
      },
    });
    // The stack probe could not read a version; the host compare could.
    assert.equal(status(checks, host(NEXT)), WAITING);
    assert.equal(status(checks, host(RELEASE)), 'live');
  });

  it('broken variant: a pull request cannot be tied to the release', () => {
    const live = {
      ...data,
      prs: [
        {
          number: 1,
          title: 'T',
          state: 'merged' as const,
          draft: false,
          approved: true,
          mergedAt: MERGED,
        },
      ],
    };
    for (const commits of [undefined, [CITED]])
      assert.equal(
        status(checks, { live, deliverable: item({ prs: [1], commits }) }),
        WAITING
      );
  });

  it('broken variant: going back to a release needs a new check', () => {
    const shipped = (release: string, checkedAt: string, items: string[]) =>
      record({ release, checkedAt, items });
    const history = [
      shipped(RELEASE, '2026-12-16T06:00:00.000Z', ['x']),
      shipped(NEXT, '2026-12-16T07:00:00.000Z', []),
      shipped(RELEASE, '2026-12-16T08:00:00.000Z', []),
    ];
    assert.equal(status(publicChecks(history)), WAITING);
    // Two releases at one time leave the order unknown, in either order.
    const tie = [
      shipped(RELEASE, '2026-12-16T08:00:00.000Z', ['x']),
      shipped(NEXT, '2026-12-16T08:00:00.000Z', []),
    ];
    assert.deepEqual(publicChecks(tie), []);
    assert.deepEqual(publicChecks([...tie].reverse()), []);
    history.push(shipped(RELEASE, '2026-12-16T09:00:00.000Z', ['x']));
    assert.equal(status(publicChecks(history)), 'live');
  });

  it('broken variant: an app whose version is readable takes no check', () => {
    for (const app of ['web', 'mobile', 'colab', 'sheets']) {
      const web = publicChecks([record({ app })]);
      assert.equal(status(web, { deliverable: item({ app }) }), WAITING, app);
    }
  });

  it('never opens limited work, or proves a move the probe did not see', () => {
    assert.equal(
      status(checks, { deliverable: item({ access: 'selected' }) }),
      'in_progress'
    );
    assert.equal(
      status(checks, {
        deliverable: item({ app: 'pay', requires: 'path' }),
      }),
      WAITING
    );
    // Work in two apps needs both of them.
    assert.equal(
      status(checks, { deliverable: item({ alsoIn: ['meet'] }) }),
      WAITING
    );
  });
});

describe('manual checks: records', () => {
  const known = new Map([['x', ['mastermind']]]);

  it('keeps who checked and the evidence link out of the page data', () => {
    const published = publicChecks([record()]);
    assert.deepEqual(published, [
      { item: 'x', app: 'mastermind', release: RELEASE, at: CHECKED },
    ]);
    // Only the build script reads the records themselves.
    const src = new URL('../', import.meta.url);
    for (const name of readdirSync(src, { recursive: true }) as string[])
      if (/\.tsx?$/.test(name) && !name.endsWith('manual-checks.test.ts'))
        assert.doesNotMatch(
          readFileSync(new URL(name, src), 'utf8'),
          /from ['"][^'"]*content\/manual-checks/,
          name
        );
  });

  it('accepts complete records only', () => {
    assert.deepEqual(manualCheckProblems([record()], known), []);
    for (const [overrides, problem] of [
      [{ app: 'web' }, /can read/],
      [{ release: 'b1c2d3e' }, /release/],
      [{ checkedAt: '2026-12-16' }, /checkedAt/],
      [{ by: '' }, /by/],
      [{ by: 'someone@example.com' }, /by/],
      [{ evidence: 'http://example.com' }, /evidence/],
      [{ items: ['nope'] }, /nope/],
      [{ app: 'meet' }, /x/],
    ] as const)
      assert.match(
        manualCheckProblems(
          [record(overrides as Partial<ManualCheck>)],
          known
        ).join('\n'),
        problem
      );
  });

  it('every recorded check is complete and names real items', () => {
    const items = tracks
      .flatMap((track) => track.milestones)
      .flatMap((milestone) => milestone.deliverables)
      .filter((entry) => !entry.prs.length && entry.commits?.length);
    const apps = new Map(
      items.map((entry) => [
        entry.id,
        [...(entry.app ? [entry.app] : []), ...(entry.alsoIn ?? [])],
      ])
    );
    assert.deepEqual(manualCheckProblems(manualChecks, apps), []);
  });

  it('the build snapshot takes only well-formed checks', () => {
    const snapshot = {
      schema: 1,
      checkedAt: NOW,
      head: HEAD,
      commits: [{ sha: CITED, at: MERGED }],
      delivery: { head: HEAD, behind: { [RELEASE]: [] } },
      checks: publicChecks([record()]),
    };
    assert.deepEqual(parseEvidence(snapshot)?.checks, snapshot.checks);
    const [check] = snapshot.checks;
    for (const broken of [
      { ...check, by: 'octocat' },
      { ...check, release: 'b1c2d3e' },
      { ...check, at: '2026-12-18T06:00:00.000Z' },
    ])
      assert.equal(parseEvidence({ ...snapshot, checks: [broken] }), null);
    assert.equal(parseEvidence({ ...snapshot, checks: undefined }), null);
  });
});
