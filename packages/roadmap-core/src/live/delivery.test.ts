/**
 * Merged work turns Live once the app's live version contains it. Each rule
 * has the variant that must not: a version that is newer by date but lacks
 * the commit, one nobody checked, and an app still limited to some workspaces.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tracks } from '../content/tracks.ts';
import {
  EXPECTED_WEB_FAMILIES,
  type StackAppLive,
  type StackObservation,
} from '../tech-stack.ts';
import {
  type Delivery,
  parseDelivery,
  servedCommits,
  servingIndex,
  walkDelivery,
} from './delivery.ts';
import type { LiveData } from './model.ts';
import {
  type Deliverable,
  deriveDeliverable,
  indexLiveData,
  noteKind,
} from './status.ts';

const sha = (char: string) => char.repeat(40);
const [CITED, LIVE, OTHER, HEAD] = ['a', 'b', 'c', 'd'].map(sha) as [
  string,
  string,
  string,
  string,
];
const AT = '2026-12-16T06:00:00.000Z';

const data: LiveData = {
  schema: 1,
  generatedAt: '2026-12-17T06:00:00.000Z',
  source: 'build',
  main: null,
  prs: [],
  hosts: [],
};

const app = (overrides: Partial<StackAppLive> = {}): StackAppLive => ({
  id: 'sheets',
  platform: 'workers',
  commit: LIVE,
  commitAt: '2026-12-17T04:00:00.000Z',
  builtAt: null,
  behindBy: null,
  endpoint: 'target',
  ...overrides,
});

const stack = (
  apps: StackAppLive[],
  checkedAt = '2026-12-17T05:00:00.000Z'
): StackObservation => ({
  schema: 1,
  checkedAt,
  mode: 'probed',
  source: 'build',
  main: null,
  apps,
});

const item = (overrides: Partial<Deliverable> = {}): Deliverable => ({
  id: 'x',
  title: 'X',
  prs: [],
  commits: [CITED],
  app: 'sheets',
  fallback: 'in_progress',
  ...overrides,
});

const index = (
  stacks: StackObservation[],
  behind: Delivery['behind'] = { [LIVE]: [] }
) =>
  indexLiveData(data, [{ sha: CITED, at: AT }], {
    stacks,
    deliveries: [{ head: HEAD, behind }],
  });

const merged = (number: number) => ({
  number,
  title: 'T',
  state: 'merged' as const,
  draft: false,
  approved: false,
  mergedAt: AT,
});

describe('delivery: status', () => {
  it('turns a merged commit Live once the live version contains it', () => {
    const state = deriveDeliverable(item(), index([stack([app()])]));
    assert.equal(state.status, 'live');
    assert.equal(state.shippedAt, AT);
    assert.equal(noteKind(item(), state), 'live');
  });

  it('waits while the live version lacks it, whatever its date', () => {
    // LIVE is dated after the cited commit and still does not contain it.
    const state = deriveDeliverable(
      item(),
      index([stack([app()])], { [LIVE]: [CITED] })
    );
    assert.equal(state.status, 'waiting_for_prod_sync');
    assert.equal(state.unverifiedDeploy, false);
    assert.equal(noteKind(item(), state), 'awaitingDeploy');
  });

  it('never claims a version nobody checked, or an app nobody read', () => {
    for (const live of [
      index([stack([app()])], {}),
      index([stack([app({ commit: null, platform: 'unreachable' })])]),
      index([]),
    ]) {
      const state = deriveDeliverable(item(), live);
      assert.equal(state.status, 'waiting_for_prod_sync');
      assert.equal(state.unverifiedDeploy, true);
      assert.equal(noteKind(item(), state), 'unverified');
    }
  });

  it('keeps work open to selected workspaces in progress, and says so', () => {
    const limited = item({ access: 'selected' });
    const state = deriveDeliverable(limited, index([stack([app()])]));
    assert.equal(state.status, 'in_progress');
    assert.equal(state.shippedAt, null);
    assert.equal(state.openedAt, AT);
    assert.equal(noteKind(limited, state), 'selected');
    // Not before it is deployed.
    const waiting = deriveDeliverable(
      limited,
      index([stack([app()])], { [LIVE]: [CITED] })
    );
    assert.equal(waiting.status, 'waiting_for_prod_sync');
  });

  it('needs every app of a shared item to contain it', () => {
    const shared = item({ app: 'sheets', alsoIn: ['slides'] });
    const slides = app({ id: 'slides', commit: OTHER });
    const live = (behind: Delivery['behind']) =>
      deriveDeliverable(shared, index([stack([app(), slides])], behind)).status;
    assert.equal(live({ [LIVE]: [], [OTHER]: [] }), 'live');
    assert.equal(
      live({ [LIVE]: [], [OTHER]: [CITED] }),
      'waiting_for_prod_sync'
    );
  });

  it('takes a tuturuuu.com path from the app answering there', () => {
    const path = item({ requires: 'path' });
    const at = (endpoint: StackAppLive['endpoint']) =>
      deriveDeliverable(path, index([stack([app({ endpoint })])], {})).status;
    assert.equal(at('target'), 'live');
    assert.equal(at('origin'), 'waiting_for_prod_sync');
  });

  it('needs every cited pull request merged, beside its commits', () => {
    const both = item({ prs: [1, 2] });
    const status = (prs: LiveData['prs']) =>
      deriveDeliverable(
        both,
        indexLiveData({ ...data, prs }, [{ sha: CITED, at: AT }], {
          stacks: [stack([app()])],
          deliveries: [{ head: HEAD, behind: { [LIVE]: [] } }],
        })
      ).status;
    const closed = { ...merged(2), state: 'closed' as const, mergedAt: null };
    assert.equal(status([merged(1), merged(2)]), 'live');
    assert.equal(status([]), 'in_progress');
    assert.equal(status([merged(1)]), 'in_progress');
    assert.equal(status([merged(1), closed]), 'in_progress');
  });

  it('dates a pull request against the version the probes read', () => {
    const facts = { ...data, prs: [merged(1)] };
    const pr = item({ prs: [1], commits: undefined });
    assert.equal(
      deriveDeliverable(pr, indexLiveData(facts)).status,
      'waiting_for_prod_sync'
    );
    const at = (commitAt: string) =>
      deriveDeliverable(
        pr,
        indexLiveData(facts, [], { stacks: [stack([app({ commitAt })])] })
      ).status;
    assert.equal(at('2026-12-17T04:00:00.000Z'), 'live');
    assert.equal(at('2026-12-15T04:00:00.000Z'), 'waiting_for_prod_sync');
  });
});

describe('delivery: what each app serves', () => {
  const LATER = '2026-12-17T06:00:00.000Z';

  it('lets the newest probe decide when it could not read the app', () => {
    const missed = stack(
      [app({ platform: 'unreachable', commit: null, endpoint: 'none' })],
      LATER
    );
    const stacks = [missed, stack([app()])];
    assert.deepEqual(servingIndex(stacks).get('sheets'), {
      platform: 'unknown',
      commits: [],
      commitAt: null,
      atPath: false,
      checkedAt: LATER,
    });
    for (const moved of [item(), item({ requires: 'path' })]) {
      const state = deriveDeliverable(moved, index(stacks));
      assert.equal(state.status, 'waiting_for_prod_sync');
      assert.equal(state.unverifiedDeploy, true);
    }
    // An app the newest observation does not name keeps its last reading.
    assert.deepEqual(
      servingIndex([stack([], LATER), stack([app()])]).get('sheets')?.commits,
      [LIVE]
    );
  });

  it('never lends an unchecked version the answer of the one before it', () => {
    const changed = stack([app({ commit: OTHER, commitAt: null })], LATER);
    const state = (behind: Delivery['behind']) =>
      deriveDeliverable(item(), index([changed, stack([app()])], behind));
    assert.equal(state({ [LIVE]: [] }).status, 'waiting_for_prod_sync');
    assert.equal(state({ [LIVE]: [] }).unverifiedDeploy, true);
    assert.equal(state({ [LIVE]: [], [OTHER]: [] }).status, 'live');
  });

  it('holds a compare read after the probe to the same test', () => {
    const status = (generatedAt: string, behind: Delivery['behind']) =>
      deriveDeliverable(
        item(),
        indexLiveData(
          {
            ...data,
            generatedAt,
            hosts: [
              {
                app: 'sheets',
                platform: 'workers',
                commit: OTHER,
                commitAt: AT,
                behindBy: 1,
              },
            ],
          },
          [{ sha: CITED, at: AT }],
          {
            stacks: [stack([app()])],
            deliveries: [{ head: HEAD, behind }],
          }
        )
      ).status;
    // A rollback the compare saw first, then one nobody checked.
    const rolledBack = { [LIVE]: [], [OTHER]: [CITED] };
    assert.equal(status(LATER, rolledBack), 'waiting_for_prod_sync');
    assert.equal(status(LATER, { [LIVE]: [] }), 'waiting_for_prod_sync');
    assert.equal(status(LATER, { [LIVE]: [], [OTHER]: [] }), 'live');
    // One build stamps both reads with the same time.
    assert.equal(
      status('2026-12-17T05:00:00.000Z', rolledBack),
      'waiting_for_prod_sync'
    );
    // An older compare says nothing about what the probe read later.
    assert.equal(status('2026-12-17T04:00:00.000Z', rolledBack), 'live');
  });

  it('takes Mira at its path from Web, which serves /mira and /rewise', () => {
    const mira = tracks
      .flatMap((track) => track.milestones)
      .flatMap((milestone) => milestone.deliverables)
      .find(({ id }) => id === 'mira-apex');
    assert.ok(mira?.commits);
    const [cited] = mira.commits as [string];
    const status = (behind: Delivery['behind']) =>
      deriveDeliverable(
        mira,
        indexLiveData(data, [{ sha: cited, at: AT }], {
          stacks: [
            stack([
              // The old app's own version decides nothing here.
              app({ id: 'rewise', commit: sha('e') }),
              app({
                id: 'web',
                commit: null,
                families: EXPECTED_WEB_FAMILIES.map((family, position) => ({
                  family,
                  commit: position ? LIVE : OTHER,
                  commitAt: null,
                  builtAt: null,
                  behindBy: null,
                })),
              }),
            ]),
          ],
          deliveries: [{ head: HEAD, behind }],
        })
      ).status;
    assert.equal(status({ [LIVE]: [], [OTHER]: [] }), 'live');
    assert.equal(
      status({ [LIVE]: [], [OTHER]: [cited] }),
      'waiting_for_prod_sync'
    );
  });

  it('needs every Web family on Workers before the move is done', () => {
    const move = item({ app: 'web', requires: 'workers' });
    const status = (count: number) =>
      deriveDeliverable(
        move,
        index([
          stack([
            app({
              id: 'web',
              commit: null,
              families: EXPECTED_WEB_FAMILIES.map((family, position) => ({
                family,
                commit: position < count ? LIVE : null,
                commitAt: null,
                builtAt: null,
                behindBy: null,
              })),
            }),
          ]),
        ])
      ).status;
    assert.equal(status(EXPECTED_WEB_FAMILIES.length), 'live');
    assert.equal(
      status(EXPECTED_WEB_FAMILIES.length - 1),
      'waiting_for_prod_sync'
    );
  });

  it('never dates one version with the time of another', () => {
    const facts: LiveData = {
      ...data,
      prs: [merged(1)],
      hosts: [
        {
          app: 'sheets',
          platform: 'workers',
          commit: LIVE,
          commitAt: LATER,
          behindBy: 0,
        },
      ],
    };
    const status = (commit: string) =>
      deriveDeliverable(
        item({ prs: [1], commits: undefined }),
        indexLiveData(facts, [], {
          stacks: [stack([app({ commit, commitAt: null })], LATER)],
        })
      ).status;
    assert.equal(status(LIVE), 'live');
    assert.equal(status(OTHER), 'waiting_for_prod_sync');
  });

  it('counts Web only when every gateway family was read', () => {
    const families = EXPECTED_WEB_FAMILIES.map((family, position) => ({
      family,
      commit: position ? LIVE : OTHER,
      commitAt: position ? '2026-12-17T04:00:00.000Z' : AT,
      builtAt: null,
      behindBy: null,
    }));
    const web = (list: typeof families) =>
      servingIndex([
        stack([app({ id: 'web', commit: OTHER, families: list })]),
      ]).get('web');
    assert.deepEqual(web(families)?.commits, [OTHER, LIVE]);
    assert.equal(web(families)?.commitAt, AT);
    assert.deepEqual(web(families.slice(1))?.commits, []);
    assert.deepEqual(
      servedCommits(stack([app({ id: 'web', commit: OTHER, families })])),
      [OTHER, LIVE]
    );
  });
});

describe('delivery: walking the ledger', () => {
  const build: Delivery = { head: HEAD, behind: { [OTHER]: [CITED] } };
  const links = (...pairs: [string, string[]][]) => new Map(pairs);

  it('finds a commit below a version released after the build', () => {
    const walk = (parents: string[]) =>
      walkDelivery([LIVE], [CITED], links([LIVE, parents]), build).behind[LIVE];
    assert.deepEqual(walk([CITED]), []);
    // The build's own commit has every cited commit on its history.
    assert.deepEqual(walk([HEAD]), []);
    // A merge counts through either parent.
    assert.deepEqual(walk([OTHER, CITED]), []);
    assert.deepEqual(walk([OTHER]), [CITED]);
    // The history runs past the ledger, so nothing is known.
    assert.equal(walk([sha('e')]), undefined);
    // It ends at the first commit without the cited one.
    assert.deepEqual(walk([]), [CITED]);
  });

  it('leaves out versions the ledger lacks or the build answered', () => {
    assert.deepEqual(
      walkDelivery([LIVE, OTHER], [CITED], links(), build).behind,
      {}
    );
  });

  it('reads only this build’s answer', () => {
    const value = { head: HEAD, behind: { [LIVE]: [CITED] } };
    const cited = new Set([CITED]);
    assert.deepEqual(parseDelivery(value, HEAD, cited), value);
    for (const [broken, head] of [
      [null, HEAD],
      [value, OTHER],
      [value, null],
      [{ ...value, note: 'x' }, HEAD],
      [{ head: HEAD, behind: { short: [] } }, HEAD],
      [{ head: HEAD, behind: { [LIVE]: [OTHER] } }, HEAD],
    ] as const)
      assert.equal(parseDelivery(broken, head, cited), null);
  });
});

describe('delivery: work that is still landing', () => {
  it('waits while part of the work is not on main yet', () => {
    const released = index([stack([app()])]);
    assert.equal(deriveDeliverable(item(), released).status, 'live');
    const state = deriveDeliverable(item({ partial: true }), released);
    assert.equal(state.status, 'waiting_for_prod_sync');
    assert.equal(noteKind(item(), state), 'awaitingDeploy');
  });
});

describe('delivery: work one Web family serves', () => {
  // public-auth runs LIVE; the other families run OTHER, which lacks the work.
  const status = (
    overrides: Partial<Deliverable>,
    publicAuth: string | null = LIVE,
    behind: Delivery['behind'] = { [LIVE]: [], [OTHER]: [CITED] }
  ) =>
    deriveDeliverable(
      item({ app: 'web', webFamily: 'public-auth', ...overrides }),
      index(
        [
          stack([
            app(),
            app({
              id: 'web',
              commit: OTHER,
              families: EXPECTED_WEB_FAMILIES.map((family) => ({
                family,
                commit: family === 'public-auth' ? publicAuth : OTHER,
                commitAt: null,
                builtAt: null,
                behindBy: null,
              })),
            }),
          ]),
        ],
        behind
      )
    );

  it('is Live once that family contains it, whatever the others serve', () => {
    assert.equal(status({}).status, 'live');
    assert.equal(status({ app: 'sheets', alsoIn: ['web'] }).status, 'live');
    // Without the name, the oldest family decides.
    assert.equal(
      status({ webFamily: undefined }).status,
      'waiting_for_prod_sync'
    );
  });

  it('waits while that family lacks it, even when the others have it', () => {
    const state = status({}, LIVE, { [LIVE]: [CITED], [OTHER]: [] });
    assert.equal(state.status, 'waiting_for_prod_sync');
    assert.equal(state.unverifiedDeploy, false);
  });

  it('never claims a family nobody read or a version nobody checked', () => {
    for (const state of [
      status({}, null, { [OTHER]: [] }),
      status({}, LIVE, { [OTHER]: [] }),
    ]) {
      assert.equal(state.status, 'waiting_for_prod_sync');
      assert.equal(state.unverifiedDeploy, true);
    }
  });

  it('takes nothing from the build’s own read of api-core', () => {
    const facts: LiveData = {
      ...data,
      hosts: [
        {
          app: 'web',
          platform: 'workers',
          commit: LIVE,
          commitAt: data.generatedAt,
          behindBy: 0,
        },
      ],
    };
    const state = (stacks: StackObservation[], behind: Delivery['behind']) =>
      deriveDeliverable(
        item({ app: 'web', webFamily: 'public-auth' }),
        indexLiveData(facts, [{ sha: CITED, at: AT }], {
          stacks,
          deliveries: [{ head: HEAD, behind }],
        })
      );
    // api-core contains the work, but nobody read public-auth.
    assert.equal(state([], { [LIVE]: [] }).unverifiedDeploy, true);
    // A later read of api-core does not hide what public-auth serves.
    const probed = stack([
      app({
        id: 'web',
        commit: OTHER,
        families: EXPECTED_WEB_FAMILIES.map((family) => ({
          family,
          commit: OTHER,
          commitAt: null,
          builtAt: null,
          behindBy: null,
        })),
      }),
    ]);
    assert.equal(
      state([probed], { [LIVE]: [CITED], [OTHER]: [] }).status,
      'live'
    );
  });

  it('changes nothing for the other apps an item names', () => {
    assert.equal(
      status({ app: 'sheets', alsoIn: ['web'] }, OTHER, {
        [LIVE]: [CITED],
        [OTHER]: [],
      }).status,
      'waiting_for_prod_sync'
    );
  });
});
