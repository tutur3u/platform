import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMISSION_JOB,
  dispatchArgs,
  RELEASE_TITLE,
  earlierRelease,
  planStoreRelease,
  releasePending,
  releaseRuns,
  runStoreReleaseTrigger,
} from './store-release-trigger.mjs';

const tip = 'a'.repeat(40);
const older = 'b'.repeat(40);
const GATES = ['security', 'types', 'oxc', 'test'];

// Every dependency fails unless a test supplies it, so a plan that reads more
// than its decision needs is caught.
function deps(overrides = {}) {
  const unexpected = (name) => () => {
    throw new Error(`unexpected ${name}`);
  };
  return {
    eventSha: tip,
    mainHead: () => tip,
    earlierRelease: unexpected('earlierRelease'),
    releasePending: unexpected('releasePending'),
    publishDecision: unexpected('publishDecision'),
    admit: unexpected('admit'),
    ...overrides,
  };
}
const due = {
  earlierRelease: async () => null,
  releasePending: () => false,
  publishDecision: async () => ({ publish: true, reason: 'tree-changed' }),
  admit: () => {},
};

test('a completion behind the main tip never releases', async () => {
  assert.deepEqual(await planStoreRelease(deps({ mainHead: () => older })), {
    dispatch: false,
    reason: 'not-tip',
    sha: tip,
  });
});

test('a covered commit and an unchanged mobile tree stop before admission', async () => {
  const covered = await planStoreRelease(
    deps({ earlierRelease: async () => 'release-open' })
  );
  assert.equal(covered.reason, 'release-open');
  const unchanged = await planStoreRelease(
    deps({
      earlierRelease: async () => null,
      releasePending: () => false,
      publishDecision: async () => ({ publish: false, reason: 'unchanged' }),
    })
  );
  assert.deepEqual(
    [unchanged.dispatch, unchanged.reason],
    [false, 'unchanged']
  );
});

test('a refusal by the release gates is a skip; an unreadable answer fails', async () => {
  const refused = await planStoreRelease(
    deps({
      ...due,
      admit: () => assert.fail('Security Checks must pass on the source SHA'),
    })
  );
  assert.deepEqual(
    [refused.dispatch, refused.reason],
    [false, 'not-admitted: Security Checks must pass on the source SHA']
  );
  const down = () => {
    throw new Error('gh: HTTP 502');
  };
  for (const name of ['mainHead', 'earlierRelease', 'publishDecision', 'admit'])
    await assert.rejects(
      planStoreRelease(deps({ ...due, [name]: down })),
      /502/u,
      name
    );
});

test('the event SHA must be a full commit SHA', async () => {
  for (const eventSha of ['', 'abc', 'A'.repeat(40), undefined])
    await assert.rejects(planStoreRelease(deps({ eventSha })));
});

test('the dispatch is a pinned, unforced release on main', () => {
  assert.deepEqual(dispatchArgs(tip), [
    'api',
    '-X',
    'POST',
    'repos/tutur3u/platform/actions/workflows/mobile-deploy-stores.yaml/dispatches',
    '-f',
    'ref=main',
    '-f',
    'inputs[mode]=release',
    '-f',
    `inputs[source_sha]=${tip}`,
  ]);
});

const run = (id, title, status = 'completed', head_sha = tip) => ({
  id,
  status,
  event: 'workflow_dispatch',
  head_sha,
  display_title: title,
});
const gh =
  (runs, jobs = {}) =>
  (args) => {
    const route = args.at(-1);
    const id = /\/actions\/runs\/(\d+)\/jobs\?filter=latest/u.exec(route)?.[1];
    if (id) return { jobs: jobs[id] ?? [] };
    assert.doesNotMatch(route, /[?&]head_sha=/u);
    assert.match(route, /[?&]event=workflow_dispatch&branch=main&/u);
    const page = Number(
      new URL(route, 'https://example.invalid').searchParams.get('page')
    );
    return {
      total_count: runs.length,
      workflow_runs: runs.slice((page - 1) * 100, page * 100),
    };
  };
const admission = (status, conclusion = null) => ({
  name: ADMISSION_JOB,
  status,
  conclusion,
});
const ended = (id, conclusion = 'failure') => ({
  ...run(id, RELEASE_TITLE),
  conclusion,
});

test('an open or failed release leaves nothing to start; a refused one does', async () => {
  const open = run(1, RELEASE_TITLE, 'waiting');
  for (const [item, jobs, expected] of [
    [open, [], 'release-open'],
    [open, [admission('queued')], 'release-open'],
    [open, [admission('completed', 'success')], 'release-open'],
    [open, [admission('completed', 'failure')], null],
    [ended(1), [admission('completed', 'success')], 'release-failed'],
    // A rejected approval also ends the run without success.
    [
      ended(1, 'cancelled'),
      [admission('completed', 'success')],
      'release-failed',
    ],
    [ended(1), [admission('completed', 'failure')], null],
    [ended(1), [admission('completed', 'skipped')], null],
    // GitHub cancelled it in the queue, before any job existed.
    [ended(1, 'cancelled'), [], null],
    // The uploaded tree decides after a successful run.
    [ended(1, 'success'), [admission('completed', 'success')], null],
  ])
    assert.equal(
      await earlierRelease(tip, gh([item], { 1: jobs })),
      expected,
      JSON.stringify([item.status, item.conclusion, jobs])
    );
});

test('a failed release whose admission is missing is not taken as refused', async () => {
  await assert.rejects(
    earlierRelease(tip, gh([ended(1)], { 1: [{ name: 'Other' }] })),
    /no readable admission/u
  );
});

test('a running admission is awaited, not raced', async () => {
  for (const [outcome, expected] of [
    ['success', 'release-open'],
    ['failure', null],
  ]) {
    const jobs = { 1: [admission('in_progress')] };
    let sleeps = 0;
    const answer = await earlierRelease(
      tip,
      gh([run(1, RELEASE_TITLE, 'in_progress')], jobs),
      {
        sleep: async () => {
          sleeps += 1;
          if (sleeps === 2) jobs[1] = [admission('completed', outcome)];
        },
      }
    );
    assert.deepEqual([answer, sleeps], [expected, 2]);
  }
  await assert.rejects(
    earlierRelease(
      tip,
      gh([run(1, RELEASE_TITLE, 'in_progress')], {
        1: [admission('in_progress')],
      }),
      { attempts: 3, sleep: async () => {} }
    ),
    /did not settle/u
  );
});

test('a running release that shows no outcome of its admission is awaited', async () => {
  // Another job runs before the admission, and the jobs can lag behind the run.
  for (const early of [[], [{ name: 'Other' }], [admission('queued')]])
    for (const [outcome, expected] of [
      ['success', 'release-open'],
      ['failure', null],
    ]) {
      const jobs = { 1: early };
      const answer = await earlierRelease(
        tip,
        gh([run(1, RELEASE_TITLE, 'in_progress')], jobs),
        {
          sleep: async () => {
            jobs[1] = [admission('completed', outcome)];
          },
        }
      );
      assert.equal(answer, expected);
    }
});

test('a running admission is awaited while its run still shows as queued', async () => {
  const jobs = { 1: [admission('in_progress')] };
  const sleep = async () => {
    jobs[1] = [admission('completed', 'failure')];
  };
  const listed = gh([run(1, RELEASE_TITLE, 'queued')], jobs);
  assert.equal(await earlierRelease(tip, listed, { sleep }), null);
});

test('an admitted failure beyond the first page still blocks redispatch', async () => {
  const other = Array.from({ length: 100 }, (_, i) =>
    run(i + 1, RELEASE_TITLE, 'completed', older)
  );
  const prior = {
    ...ended(101),
    head_sha: older,
    display_title: `Mobile Store Deployment ${tip} (release)`,
  };
  const read = gh([...other, prior], {
    101: [admission('completed', 'success')],
  });
  assert.equal(await earlierRelease(tip, read), 'release-failed');
  assert.throws(() =>
    releaseRuns(tip, () => ({ total_count: 101, workflow_runs: other }))
  );
  assert.throws(() =>
    releaseRuns(tip, () => ({ total_count: 1001, workflow_runs: other }))
  );
});

test('only ordinary releases of the commit are read', async () => {
  const others = [
    run(2, 'Mobile Store Deployment (retry_ios_review)', 'waiting'),
    run(3, 'Mobile Store Deployment (release_ios_internal)', 'waiting'),
    run(4, RELEASE_TITLE, 'waiting', older),
  ];
  assert.deepEqual(releaseRuns(tip, gh(others)), []);
  // Any number of refused runs at the commit leaves it releasable.
  const refused = Array.from({ length: 1_000 }, (_, id) => ended(id + 1));
  const jobs = Object.fromEntries(
    refused.map(({ id }) => [id, [admission('completed', 'failure')]])
  );
  assert.equal(await earlierRelease(tip, gh(refused, jobs)), null);
});

// GitHub, the store workflow and the stores, reduced to the rules the trigger
// relies on: a dispatch resolves to the main tip when it is created, store runs
// execute one at a time in order, admission needs every gate green, a run whose
// tree is already uploaded publishes nothing, and every other run uploads.
function world() {
  const state = {
    main: tip,
    green: new Set(),
    trees: { [tip]: 'tree-2', [older]: 'tree-1' },
    uploadedTree: 'tree-0',
    runs: [],
    jobs: {},
    uploads: [],
    down: false,
    onPost: () => {},
    onPendingRead: () => {},
    settle: async () => {},
    sleep: async () => {},
    storeFails: 0,
  };
  const isGreen = (sha) => GATES.every((gate) => state.green.has(sha + gate));
  state.gh = (args) => {
    if (state.down) throw new Error('gh: HTTP 502');
    const route = args.at(-1);
    const id = /\/actions\/runs\/(\d+)\/jobs/u.exec(route)?.[1];
    if (id) return { jobs: state.jobs[id] ?? [] };
    const sha = /[?&]head_sha=([0-9a-f]{40})/u.exec(route)?.[1];
    const status = /[?&]status=([a-z_]+)/u.exec(route)?.[1];
    const runs = state.runs
      .filter((r) => !sha || r.head_sha === sha)
      .filter((r) => !status || r.status === status)
      .sort((a, b) => b.id - a.id);
    const page = Number(
      new URL(route, 'https://example.invalid').searchParams.get('page')
    );
    return {
      total_count: runs.length,
      workflow_runs: runs.slice((page - 1) * 100, page * 100),
    };
  };
  state.completion = async (sha, gate) => {
    if (gate) state.green.add(sha + gate);
    return runStoreReleaseTrigger({
      eventSha: sha,
      gh: state.gh,
      sleep: (ms) => state.sleep(ms),
      mainHead: () => state.main,
      earlierRelease: (commit) =>
        earlierRelease(commit, state.gh, { sleep: state.settle }),
      releasePending: () => {
        const pending = releasePending(state.gh);
        state.onPendingRead();
        return pending;
      },
      publishDecision: async (commit) => ({
        publish: state.trees[commit] !== state.uploadedTree,
        reason:
          state.trees[commit] === state.uploadedTree
            ? 'unchanged'
            : 'tree-changed',
      }),
      admit: (commit) => assert.ok(isGreen(commit), 'gates'),
      execute: (args) => {
        assert.deepEqual(args, dispatchArgs(sha));
        state.onPost();
        state.runs.push(
          run(
            state.runs.length + 1,
            `Mobile Store Deployment ${sha} (release)`,
            'queued',
            state.main
          )
        );
      },
    });
  };
  // Runs every queued store run to its end, in order.
  state.drain = () => {
    for (const item of state.runs.filter((r) => r.status !== 'completed')) {
      const sha =
        / ([a-f0-9]{40}) /u.exec(item.display_title)?.[1] ?? item.head_sha;
      const admitted = isGreen(sha);
      const fails = admitted && state.storeFails > 0;
      if (fails) state.storeFails -= 1;
      item.status = 'completed';
      item.conclusion = admitted && !fails ? 'success' : 'failure';
      state.jobs[item.id] = [
        admission('completed', admitted ? 'success' : 'failure'),
      ];
      if (item.conclusion !== 'success') continue;
      if (state.trees[sha] === state.uploadedTree) continue;
      state.uploads.push(sha);
      state.uploadedTree = state.trees[sha];
    }
  };
  return state;
}

test('the last of four gate completions starts one release, and the upload ends it', async () => {
  const github = world();
  for (const gate of GATES) await github.completion(tip, gate);
  assert.equal(github.runs.length, 1);
  // Two completions at once: the second sees the run the first one started.
  assert.equal((await github.completion(tip)).reason, 'release-open');
  github.drain();
  assert.equal((await github.completion(tip)).dispatch, false);
  assert.deepEqual(github.uploads, [tip]);
});

test('a repeated dispatch uploads nothing more', async () => {
  const github = world();
  for (const gate of GATES) await github.completion(tip, gate);
  github.runs.push(run(99, RELEASE_TITLE, 'queued'));
  github.drain();
  assert.deepEqual(github.uploads, [tip]);
});

test('a tip whose gates finish while an older release is open is still released', async () => {
  const github = world();
  github.main = older;
  for (const gate of GATES) await github.completion(older, gate);
  github.main = tip;
  for (const gate of GATES) await github.completion(tip, gate);
  github.drain();
  assert.deepEqual(github.uploads, [older, tip]);
});

test('a revert behind an undecided release is still released', async () => {
  // The older commit changed the app and its release is open; the tip restores
  // the tree that the stores have now.
  for (const finishesBetweenReads of [false, true]) {
    const github = world();
    github.main = older;
    github.uploadedTree = github.trees[tip];
    for (const gate of GATES) await github.completion(older, gate);
    github.main = tip;
    if (finishesBetweenReads) github.onPendingRead = github.drain;
    for (const gate of GATES) await github.completion(tip, gate);
    github.drain();
    assert.deepEqual(github.uploads, [older, tip]);
  }
});

test('a rerun of an old release is seen behind a hundred newer runs', async () => {
  for (const status of [
    'requested',
    'queued',
    'pending',
    'in_progress',
    'waiting',
  ]) {
    const github = world();
    github.uploadedTree = github.trees[tip];
    for (const gate of GATES) github.green.add(older + gate);
    github.runs.push(run(1, RELEASE_TITLE, status, older));
    for (let id = 2; id <= 120; id++)
      github.runs.push(run(id, 'Mobile Store Deployment (retry_ios_review)'));
    for (const gate of GATES) await github.completion(tip, gate);
    github.drain();
    assert.deepEqual(github.uploads, [older, tip], status);
  }
});

test('an unchanged tree starts nothing when no release is open', async () => {
  const github = world();
  github.uploadedTree = github.trees[tip];
  for (const gate of GATES) await github.completion(tip, gate);
  assert.equal(github.runs.length, 0);
});

test('main moving just before the dispatch does not strand the new tip', async () => {
  for (const drainEarly of [true, false]) {
    const github = world();
    github.main = older;
    for (const gate of GATES.slice(0, 3)) await github.completion(older, gate);
    github.onPost = () => {
      github.main = tip;
    };
    await github.completion(older, GATES[3]);
    assert.equal(github.runs[0].head_sha, tip);
    assert.equal(
      github.runs[0].display_title,
      `Mobile Store Deployment ${older} (release)`
    );
    if (drainEarly) github.drain();
    for (const gate of GATES) await github.completion(tip, gate);
    github.drain();
    assert.deepEqual(github.uploads, [older, tip], `drainEarly ${drainEarly}`);
  }
});

test('a completion during a running admission starts no second release', async () => {
  for (const [outcome, starts] of [
    ['success', 1],
    ['failure', 2],
  ]) {
    const github = world();
    for (const gate of GATES) await github.completion(tip, gate);
    const [first] = github.runs;
    first.status = 'in_progress';
    github.jobs[first.id] = [admission('in_progress')];
    github.settle = async () => {
      github.jobs[first.id] = [admission('completed', outcome)];
      if (outcome === 'failure') Object.assign(first, ended(first.id));
    };
    await github.completion(tip);
    assert.equal(github.runs.length, starts, outcome);
  }
});

test('a refusal is read once more a minute later, so late evidence still releases', async () => {
  const github = world();
  const sleeps = [];
  github.sleep = async (ms) => sleeps.push(ms);
  const refused = await github.completion(tip, GATES[0]);
  assert.match(refused.reason, /^not-admitted: /u);
  assert.deepEqual(sleeps, [60_000]);
  github.sleep = async () => {
    for (const gate of GATES) github.green.add(tip + gate);
  };
  assert.equal((await github.completion(tip)).dispatch, true);
  github.drain();
  assert.deepEqual(github.uploads, [tip]);
});

test('a revert whose replaced upload is listed late is still released', async () => {
  const github = world();
  const { uploadedTree } = github;
  github.trees[older] = uploadedTree;
  github.main = older;
  github.uploadedTree = uploadedTree;
  for (const gate of GATES) github.green.add(older + gate);
  // The upload of another tree just ended and appears during the wait.
  const sleeps = [];
  github.sleep = async (ms) => {
    sleeps.push(ms);
    github.uploadedTree = github.trees[tip];
  };
  assert.equal((await github.completion(older)).dispatch, true);
  assert.deepEqual(sleeps, [60_000]);
  // A skip that does not rest on late evidence is final.
  github.sleep = () => assert.fail('waited');
  assert.equal((await github.completion(older)).reason, 'release-open');
  assert.equal((await github.completion(tip)).reason, 'not-tip');
});

test('a commit that stops being the tip during the wait is not released', async () => {
  const github = world();
  github.sleep = async () => {
    github.main = older;
  };
  assert.equal((await github.completion(tip, GATES[0])).reason, 'not-tip');
});

test('a failed trigger run does not stop the next completion', async () => {
  const github = world();
  for (const gate of GATES.slice(0, 3)) await github.completion(tip, gate);
  github.down = true;
  await assert.rejects(github.completion(tip, GATES[3]), /502/u);
  github.down = false;
  assert.equal((await github.completion(tip)).dispatch, true);
  github.drain();
  assert.deepEqual(github.uploads, [tip]);
});

test('a release that started and failed is never restarted for its commit', async () => {
  const github = world();
  github.storeFails = 1;
  for (const gate of GATES) await github.completion(tip, gate);
  github.drain();
  for (const gate of GATES)
    assert.equal((await github.completion(tip, gate)).reason, 'release-failed');
  assert.equal(github.runs.length, 1);
  assert.deepEqual(github.uploads, []);
});

test('a dispatched run that is unlisted or cancelled fails even when main moved', async () => {
  const start = (mainHead, listed = []) => {
    let posts = 0;
    const result = runStoreReleaseTrigger(
      deps({
        ...due,
        // An earlier refused run is not the dispatched one.
        gh: (args) => gh(posts ? [ended(1), ...listed] : [ended(1)])(args),
        attempts: 3,
        sleep: async () => {},
        mainHead: () => mainHead(posts),
        execute: () => {
          posts += 1;
        },
      })
    );
    return result.then(
      (plan) => ({ plan, posts }),
      (error) => ({ error, posts })
    );
  };
  const unlisted = await start(() => tip);
  assert.match(unlisted.error.message, /not listed/u);
  assert.equal(unlisted.posts, 1);
  const moved = await start((posts) => (posts ? older : tip));
  const cancelled = await start(() => tip, [ended(2, 'cancelled')]);
  assert.match(cancelled.error.message, /was cancelled/u);
  const listed = await start(() => tip, [run(2, RELEASE_TITLE, 'queued')]);
  assert.equal(listed.plan.runId, 2);
  assert.match(moved.error.message, /not listed/u);
  assert.equal(moved.posts, 1);
});
