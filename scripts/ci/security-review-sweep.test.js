// Regressions for the scheduled sweep and per-PR writers:
// - one run covers every open pull request: a new one without a check, a new
//   commit, a removed label and a dismissed review, whatever its run number;
// - REV-6456-13: a deterministic partition by run number visits every open pull
//   request within 8 runs, whatever their hours or earlier results, and the
//   bounded pass over the others cannot starve it;
// - REV-6456-17: membership comes from changed paths, never the label;
// - REV-6456-16: a writer re-reads head and reviews right before posting, so
//   a review dismissed while it evaluates revokes, also in the sweep;
// - a pull request by the only configured reviewer gets no check that asks for
//   an approval; a second reviewer or an empty list ends that exception;
// - REV-6456-11: the revocation is posted first; lookups and labels are
//   best-effort.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  checkName,
  label,
  reclassify,
} = require('./security-review-classification.js');
const {
  callsPerPull,
  main,
  otherPulls,
  slots,
  sweep,
} = require('./security-review-sweep.js');
const { routedGitHub } = require('./security-review-test-helper');

const repo = 'example/platform';
const sha = (n) => n.toString(16).padStart(40, '0');
const hour = 60 * 60 * 1000;
const day0 = Date.parse('2026-10-23T00:05:00Z');
const review = (login, state, commit) => ({
  commit_id: commit,
  state,
  user: { login, type: 'User' },
});

function quietEnv(t) {
  // Restored in place: the classifier keeps its reference to process.env.
  const saved = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in saved)) Reflect.deleteProperty(process.env, key);
    }
    Object.assign(process.env, saved);
  });
  Object.assign(process.env, { SECURITY_REVIEWERS: 'alice' });
  Reflect.deleteProperty(process.env, 'GITHUB_STEP_SUMMARY');
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
}

// Unlabeled on purpose: the sweep must not depend on labels.
function pull(number, overrides = {}) {
  return {
    base: { repo: { full_name: repo } },
    head: { sha: sha(number) },
    labels: [],
    number,
    state: 'open',
    updated_at: '2026-10-01T00:00:00Z',
    user: { login: 'mallory' },
    ...overrides,
  };
}

// Every pull request touches CI and was approved then dismissed, and its
// latest check is a stale success: each evaluation posts a revocation.
function world(pulls, { files = () => 1 } = {}) {
  const routes = {
    [`/repos/${repo}/labels/${label}`]: { name: label },
    [`/repos/${repo}/pulls`]: (page) =>
      pulls.slice((page - 1) * 100, page * 100),
  };
  for (const item of pulls) {
    const base = `/repos/${repo}/pulls/${item.number}`;
    const fileCount = files(item);
    routes[base] = item;
    routes[`${base}/files`] =
      typeof fileCount === 'number'
        ? (page) =>
            Array.from(
              {
                length: Math.max(
                  0,
                  Math.min(100, fileCount - (page - 1) * 100)
                ),
              },
              (_, index) => ({ filename: `.github/workflows/x${index}.yaml` })
            )
        : fileCount;
    routes[`${base}/reviews`] = (page) =>
      page === 1
        ? [
            review('alice', 'APPROVED', item.head.sha),
            review('alice', 'DISMISSED', item.head.sha),
          ]
        : [];
    routes[`/repos/${repo}/commits/${item.head.sha}/check-runs`] = {
      check_runs: [
        {
          app: { slug: 'github-actions' },
          conclusion: 'success',
          started_at: '2026-10-23T00:00:00Z',
        },
      ],
    };
  }
  return routes;
}

const checkPosts = (requests) =>
  requests.filter(
    ({ method, route }) => method === 'POST' && route.endsWith('/check-runs')
  );
const visited = (requests) =>
  checkPosts(requests).map(({ body }) => Number.parseInt(body.head_sha, 16));

test('8 runs visit every open pull request, at whatever hour they start', async (t) => {
  quietEnv(t);
  // GitHub may start the timer at the same hour every time.
  t.mock.method(Date, 'now', () => day0);
  // More pull requests than one run can take besides its own slice.
  const pulls = Array.from({ length: 200 }, (_, index) =>
    pull(index + 1, { updated_at: '2026-10-23T00:00:00Z' })
  );
  const seen = new Set();
  for (let run = 4321; run < 4321 + slots; run += 1) {
    const requests = routedGitHub(t, world(pulls));
    const counts = await sweep(repo, { run });
    const inSlice = visited(requests).filter((n) => n % slots === run % slots);
    // The whole slice is evaluated before, and regardless of, the others.
    assert.equal(inSlice.length, counts.slice);
    assert.ok(counts.others <= otherPulls);
    for (const number of visited(requests)) seen.add(number);
  }
  assert.equal(seen.size, 200);
});

test('the oldest unchanged pull request gets its first check within 8 runs', async (t) => {
  quietEnv(t);
  // More others than one run takes, and none is ever updated again.
  const pulls = Array.from({ length: 52 }, (_, index) =>
    pull(index + 1, {
      updated_at: new Date(day0 + index * hour).toISOString(),
    })
  );
  const routes = world(pulls);
  routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] = checkRuns(null);
  const runs = [];
  for (let run = 10; run < 10 + slots; run += 1) {
    const requests = routedGitHub(t, routes);
    const counts = await sweep(repo, { run });
    assert.ok(counts.deferred > 0);
    if (visited(requests).includes(1)) runs.push(run);
  }
  assert.deepEqual(runs, [17]);
});

test('the sweep needs the run number of its workflow', async (t) => {
  quietEnv(t);
  const requests = routedGitHub(t, world([pull(1)]));
  Object.assign(process.env, { GITHUB_REPOSITORY: repo });
  for (const value of [undefined, '', 'x', '1.5', '-1']) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, 'GITHUB_RUN_NUMBER');
    } else {
      process.env.GITHUB_RUN_NUMBER = value;
    }
    await assert.rejects(main(), /bad run number/u);
  }
  assert.deepEqual(requests, []);
  process.env.GITHUB_RUN_NUMBER = '9';
  await main();
  assert.deepEqual(visited(requests), [1]);
});

test('over-budget and failed slices never block later slices', async (t) => {
  quietEnv(t);
  const pulls = Array.from({ length: 96 }, (_, index) => pull(index + 1));
  // Three consecutive runs whose slices contain huge file lists exhaust the
  // slice budget, then ordinary runs follow.
  const huge = (item) => (item.number % slots < 3 ? 2500 : 1);
  for (let run = 0; run < 3; run += 1) {
    routedGitHub(t, world(pulls, { files: huge }));
    await assert.rejects(sweep(repo, { run }), /over-budget pull request/u);
  }
  const seen = new Set();
  for (let run = 3; run < 3 + slots; run += 1) {
    const requests = routedGitHub(t, world(pulls));
    await sweep(repo, { run });
    for (const number of visited(requests)) seen.add(number);
  }
  assert.equal(seen.size, 96, 'every pull request visited within 8 runs');

  // A fault-injected slice: one PR's file listing fails. It still gets a
  // fail-closed revocation, the run fails, and the next slice is unaffected.
  const failing = world(pulls);
  failing[`/repos/${repo}/pulls/5/files`] = 500;
  let requests = routedGitHub(t, failing);
  await assert.rejects(sweep(repo, { run: 5 }), /1 failed/u);
  const revoked = checkPosts(requests).find(
    ({ body }) => body.head_sha === sha(5)
  );
  assert.equal(revoked.body.conclusion, 'action_required');
  assert.match(revoked.body.output.title, /could not be evaluated/u);
  // The rest of the failing slice is still evaluated.
  assert.deepEqual(
    visited(requests)
      .filter((n) => n % slots === 5)
      .sort((a, b) => a - b),
    pulls.map(({ number }) => number).filter((n) => n % slots === 5)
  );
  requests = routedGitHub(t, world(pulls));
  const next = await sweep(repo, { run: 6 });
  assert.equal(next.partition, next.slice);
});

const labelPosts = (requests) =>
  requests
    .filter(
      ({ method, route }) =>
        method === 'POST' && /\/issues\/\d+\/labels$/u.test(route)
    )
    .map(({ route }) => Number(route.split('/').at(-2)));
const checkRuns = (conclusion) => ({
  check_runs: conclusion
    ? [
        {
          app: { slug: 'github-actions' },
          conclusion,
          started_at: '2026-10-23T00:00:00Z',
        },
      ]
    : [],
});
const reviewPages = (reviews) => (page) => (page === 1 ? reviews : []);
const decisions = (requests) =>
  Object.fromEntries(
    checkPosts(requests).map(({ body }) => [body.head_sha, body.conclusion])
  );

test('any single run gives every open pull request a first check', async (t) => {
  quietEnv(t);
  // Old and new, in every slot, without a check, label or earlier sweep.
  const pulls = Array.from({ length: 40 }, (_, index) => pull(index + 1));
  const routes = world(pulls);
  for (const { head } of pulls) {
    routes[`/repos/${repo}/commits/${head.sha}/check-runs`] = checkRuns(null);
  }
  routes[`/repos/${repo}/pulls/7/files`] = (page) =>
    page === 1 ? [{ filename: 'README.md' }] : [];
  for (const run of [8, 13]) {
    const requests = routedGitHub(t, routes);
    const counts = await sweep(repo, { run });
    const result = decisions(requests);
    assert.equal(Object.keys(result).length, 40);
    for (const { number, head } of pulls) {
      assert.equal(
        result[head.sha],
        number === 7 ? 'success' : 'action_required',
        `#${number}`
      );
    }
    assert.equal(counts.deferred, 0);
    for (const { body } of checkPosts(requests)) {
      assert.equal(body.name, checkName);
    }
  }
});

test('an old approval never counts for a newer commit', async (t) => {
  quietEnv(t);
  const pulls = [pull(5), pull(6), pull(7)];
  const routes = world(pulls);
  const approvedOld = review('alice', 'APPROVED', sha(900));
  // #5: approved, then a new commit without any check yet.
  routes[`/repos/${repo}/pulls/5/reviews`] = reviewPages([approvedOld]);
  routes[`/repos/${repo}/commits/${sha(5)}/check-runs`] = checkRuns(null);
  // #6: the same, but its new commit carries a success it must not keep.
  routes[`/repos/${repo}/pulls/6/reviews`] = reviewPages([approvedOld]);
  // #7: the new commit was approved again.
  routes[`/repos/${repo}/pulls/7/reviews`] = reviewPages([
    approvedOld,
    review('alice', 'APPROVED', sha(7)),
  ]);
  routes[`/repos/${repo}/commits/${sha(7)}/check-runs`] = checkRuns(null);
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  assert.deepEqual(decisions(requests), {
    [sha(5)]: 'action_required',
    [sha(6)]: 'action_required',
    [sha(7)]: 'success',
  });
});

test('approval still needs a configured second account', async (t) => {
  quietEnv(t);
  const pulls = [pull(5), pull(6, { user: { login: 'alice' } })];
  const routes = world(pulls);
  routes[`/repos/${repo}/pulls/5/reviews`] = reviewPages([
    review('bob', 'APPROVED', sha(5)),
  ]);
  routes[`/repos/${repo}/pulls/6/reviews`] = reviewPages([
    review('alice', 'APPROVED', sha(6)),
  ]);
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  // #6 is by the only reviewer: its own approval is never a success.
  assert.deepEqual(decisions(requests), {
    [sha(5)]: 'action_required',
    [sha(6)]: 'neutral',
  });
});

test('a pull request by the only reviewer gets no open check', async (t) => {
  quietEnv(t);
  const own = { user: { login: 'Alice' } };
  const pulls = [5, 6, 7, 8].map((number) => pull(number, own));
  pulls.push(pull(9));
  const routes = world(pulls);
  const recorded = { 5: null, 6: 'action_required', 7: 'neutral', 8: null };
  for (const [number, conclusion] of Object.entries(recorded)) {
    routes[`/repos/${repo}/commits/${sha(Number(number))}/check-runs`] =
      checkRuns(conclusion);
  }
  // #8 changes nothing sensitive; #9 has another author.
  routes[`/repos/${repo}/pulls/8/files`] = (page) =>
    page === 1 ? [{ filename: 'README.md' }] : [];
  routes[`/repos/${repo}/commits/${sha(9)}/check-runs`] = checkRuns(null);
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  assert.deepEqual(decisions(requests), {
    [sha(6)]: 'neutral',
    [sha(8)]: 'success',
    [sha(9)]: 'action_required',
  });
  const closed = checkPosts(requests).find(
    ({ body }) => body.head_sha === sha(6)
  );
  assert.match(closed.body.output.summary, /no review and no approval/u);
});

test('a review event never opens a check for the only reviewer', async (t) => {
  quietEnv(t);
  const item = pull(1, { user: { login: 'alice' } });
  const target = { author: 'alice', headSha: sha(1), number: '1' };
  for (const [conclusion, expected] of [
    [null, {}],
    ['action_required', { [sha(1)]: 'neutral' }],
  ]) {
    const routes = world([item]);
    routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] =
      checkRuns(conclusion);
    const requests = routedGitHub(t, routes);
    await reclassify(repo, target);
    assert.deepEqual(decisions(requests), expected);
  }
  // An unreadable file list fails the run without an open check.
  const routes = world([item]);
  routes[`/repos/${repo}/pulls/1/files`] = 500;
  const requests = routedGitHub(t, routes);
  await assert.rejects(reclassify(repo, target));
  assert.deepEqual(decisions(requests), {});
});

test('the exception needs the author to be the only reviewer', async (t) => {
  quietEnv(t);
  // #5 and #6 are by alice, #7 is by an outside author. Bob approved #6.
  const own = { user: { login: 'alice' } };
  const pulls = [pull(5, own), pull(6, own), pull(7)];
  const open = 'action_required';
  for (const [reviewers, expected] of [
    ['alice', ['neutral', 'neutral', open]],
    ['bob', [open, 'success', open]],
    ['alice,bob', [open, 'success', open]],
    ['alice, alice', ['neutral', 'neutral', open]],
    ['', [open, open, open]],
    [undefined, [open, open, open]],
  ]) {
    if (reviewers === undefined) {
      Reflect.deleteProperty(process.env, 'SECURITY_REVIEWERS');
    } else {
      process.env.SECURITY_REVIEWERS = reviewers;
    }
    // Each head carries a different recorded check, so every decision posts.
    const routes = world(pulls);
    for (const { number, head } of pulls) {
      routes[`/repos/${repo}/pulls/${number}/reviews`] = reviewPages(
        number === 6 ? [review('bob', 'APPROVED', head.sha)] : []
      );
      routes[`/repos/${repo}/commits/${head.sha}/check-runs`] =
        checkRuns('failure');
    }
    const requests = routedGitHub(t, routes);
    await sweep(repo, { run: 0 });
    const result = decisions(requests);
    assert.deepEqual(
      pulls.map(({ head }) => result[head.sha]),
      expected,
      String(reviewers)
    );
  }
});

test('a second reviewer reopens the check on an own pull request', async (t) => {
  quietEnv(t);
  process.env.SECURITY_REVIEWERS = 'alice,bob';
  const item = pull(1, { user: { login: 'alice' } });
  const target = { author: 'alice', headSha: sha(1), number: '1' };
  const routes = world([item]);
  routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] = checkRuns('neutral');
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  await reclassify(repo, target);
  assert.deepEqual(
    checkPosts(requests).map(({ body }) => body.conclusion),
    ['action_required', 'action_required']
  );
});

test('a removed label returns and a dismissed review revokes', async (t) => {
  quietEnv(t);
  const labels = [{ name: label }];
  const pulls = [pull(5), pull(6, { labels }), pull(7, { labels })];
  const routes = world(pulls);
  // #5 lost its label; its check is still right.
  routes[`/repos/${repo}/commits/${sha(5)}/check-runs`] =
    checkRuns('action_required');
  // #6: the approval behind the current success was dismissed (world default).
  // #7: approved, labeled and up to date, so nothing is written.
  routes[`/repos/${repo}/pulls/7/reviews`] = reviewPages([
    review('alice', 'APPROVED', sha(7)),
  ]);
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  assert.deepEqual(labelPosts(requests), [5]);
  assert.deepEqual(decisions(requests), { [sha(6)]: 'action_required' });
});

test('the pass over the other pull requests is bounded, newest change first', async (t) => {
  quietEnv(t);
  const pulls = Array.from({ length: 96 }, (_, index) =>
    pull(index + 1, {
      updated_at: new Date(day0 - (index + 1) * hour).toISOString(),
    })
  );
  let requests = routedGitHub(t, world(pulls));
  let counts = await sweep(repo, { run: 0 });
  assert.equal(counts.others, otherPulls);
  assert.equal(counts.deferred, 96 - counts.slice - otherPulls);
  assert.ok(counts.calls <= 1 + (counts.slice + otherPulls) * callsPerPull);
  // The partition posts come first, then the most recently updated ones.
  const order = visited(requests);
  assert.ok(order.slice(0, counts.slice).every((n) => n % slots === 0));
  assert.deepEqual(
    order.slice(counts.slice),
    pulls
      .map(({ number }) => number)
      .filter((n) => n % slots !== 0)
      .slice(0, otherPulls)
  );

  // Huge file lists use up the shared budget: the run stays successful and
  // reports what it left for a later run.
  const large = pulls.filter(({ number }) => number % slots !== 0).slice(0, 20);
  requests = routedGitHub(t, world(large, { files: () => 2500 }));
  counts = await sweep(repo, { run: 0 });
  assert.ok(counts.others > 0);
  assert.equal(counts.others + counts.deferred, 20);
  assert.equal(visited(requests).length, counts.others);
});

test('membership comes from changed paths, not labels', async (t) => {
  quietEnv(t);
  const pulls = [
    pull(24),
    pull(48, { labels: [{ name: 'security-review-required' }] }),
  ];
  // #48 is labeled but changes nothing sensitive: it gets success.
  const routes = world(pulls);
  routes[`/repos/${repo}/pulls/48/files`] = (page) =>
    page === 1 ? [{ filename: 'README.md' }] : [];
  routes[`/repos/${repo}/commits/${sha(48)}/check-runs`] = {
    check_runs: [
      {
        app: { slug: 'github-actions' },
        conclusion: 'action_required',
        started_at: '2026-10-23T00:00:00Z',
      },
    ],
  };
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  const byHead = Object.fromEntries(
    checkPosts(requests).map(({ body }) => [
      Number.parseInt(body.head_sha, 16),
      body.conclusion,
    ])
  );
  assert.deepEqual(byHead, { 24: 'action_required', 48: 'success' });
  // Only the one that needs a review and has no label is labeled.
  assert.deepEqual(labelPosts(requests), [24]);
});

test('a review dismissed during the evaluation revokes', async (t) => {
  quietEnv(t);
  const item = pull(1);
  const target = { author: 'mallory', headSha: sha(1), number: '1' };
  const routes = world([item]);
  // The approval is dismissed while this writer is still evaluating, after it
  // read the file list.
  let dismissed = false;
  routes[`/repos/${repo}/pulls/1/files`] = (page) => {
    dismissed = true;
    return page === 1 ? [{ filename: '.github/workflows/x.yaml' }] : [];
  };
  routes[`/repos/${repo}/pulls/1/reviews`] = (page) =>
    page === 1
      ? [
          review('alice', 'APPROVED', sha(1)),
          ...(dismissed ? [review('alice', 'DISMISSED', sha(1))] : []),
        ]
      : [];
  const requests = routedGitHub(t, routes);
  await reclassify(repo, target);
  const conclusions = checkPosts(requests).map(({ body }) => body.conclusion);
  assert.deepEqual(conclusions, ['action_required']);
  // The reviews read is the last GitHub read before the post.
  const order = requests.map(
    ({ method, route }) => `${method} ${route.split('?')[0]}`
  );
  const post = order.indexOf(`POST /repos/${repo}/check-runs`);
  assert.equal(order[post - 1], `GET /repos/${repo}/pulls/1/reviews`);
  assert.equal(order[post - 2], `GET /repos/${repo}/pulls/1`);

  // A head that moved during evaluation posts nothing: a newer run owns it.
  const moved = world([item]);
  moved[`/repos/${repo}/pulls/1`] = pull(1, { head: { sha: sha(99) } });
  const silent = routedGitHub(t, moved);
  const result = await reclassify(repo, target);
  assert.equal(result.posted, false);
  assert.deepEqual(checkPosts(silent), []);
});

test('a review dismissed during the check lookup revokes in the sweep', async (t) => {
  quietEnv(t);
  // Whatever the lookup returns: no check, a revocation or a success.
  for (const conclusion of [null, 'action_required', 'success']) {
    const routes = world([pull(1)]);
    let dismissed = false;
    routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] = () => {
      dismissed = true;
      return checkRuns(conclusion);
    };
    routes[`/repos/${repo}/pulls/1/reviews`] = (page) =>
      page === 1
        ? [
            review('alice', 'APPROVED', sha(1)),
            ...(dismissed ? [review('alice', 'DISMISSED', sha(1))] : []),
          ]
        : [];
    const requests = routedGitHub(t, routes);
    await sweep(repo, { run: 0 });
    assert.deepEqual(
      decisions(requests),
      conclusion === 'action_required' ? {} : { [sha(1)]: 'action_required' }
    );
  }
});

test('the sweep reads nothing between the reviews and a success', async (t) => {
  quietEnv(t);
  const routes = world([pull(1)]);
  routes[`/repos/${repo}/pulls/1/reviews`] = reviewPages([
    review('alice', 'APPROVED', sha(1)),
  ]);
  routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] = checkRuns(null);
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  assert.deepEqual(decisions(requests), { [sha(1)]: 'success' });
  const order = requests.map(
    ({ method, route }) => `${method} ${route.split('?')[0]}`
  );
  const post = order.indexOf(`POST /repos/${repo}/check-runs`);
  assert.equal(order[post - 1], `GET /repos/${repo}/pulls/1/reviews`);
  assert.equal(order[post - 2], `GET /repos/${repo}/pulls/1`);
});

test('a success posted since the first lookup never hides a revocation', async (t) => {
  quietEnv(t);
  const routes = world([pull(1)]);
  // Another writer records a success after the first lookup. The world's
  // default approval was dismissed, so the sweep must revoke it.
  let lookups = 0;
  routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] = () => {
    lookups += 1;
    return checkRuns(lookups === 1 ? 'action_required' : 'success');
  };
  const requests = routedGitHub(t, routes);
  await sweep(repo, { run: 0 });
  assert.deepEqual(decisions(requests), { [sha(1)]: 'action_required' });
});

const faultTarget = { author: 'mallory', headSha: sha(1), number: '1' };

test('a failed check lookup still posts the revocation', async (t) => {
  quietEnv(t);
  const routes = world([pull(1)]);
  routes[`/repos/${repo}/commits/${sha(1)}/check-runs`] = 500;
  const requests = routedGitHub(t, routes);
  await reclassify(repo, faultTarget, {
    applyLabels: false,
    onlyIfChanged: true,
  });
  const [check] = checkPosts(requests);
  assert.equal(check.body.conclusion, 'action_required');
  assert.equal(check.body.head_sha, sha(1));
});

test('a failed label write never suppresses the revocation', async (t) => {
  quietEnv(t);
  for (const routes of [
    // The label lookup fails.
    {
      ...world([pull(1)]),
      [`/repos/${repo}/labels/${label}`]: 500,
    },
    // The label lookup works but adding it to the pull request fails.
    {
      ...world([pull(1)]),
      [`/repos/${repo}/labels/${label}`]: { name: 'x' },
    },
  ]) {
    const requests = routedGitHub(t, routes, {
      posts: { [`/repos/${repo}/issues/1/labels`]: 500 },
    });
    const { decision } = await reclassify(repo, faultTarget);
    assert.equal(decision.conclusion, 'action_required');
    const posts = requests.filter(({ method }) => method === 'POST');
    // The check is the first write, before any label attempt.
    assert.match(posts[0].route, /\/check-runs$/u);
    assert.equal(posts[0].body.conclusion, 'action_required');
  }
});

test('a rejected check post fails the run instead of passing silently', async (t) => {
  quietEnv(t);
  routedGitHub(t, world([pull(1)]), {
    posts: { [`/repos/${repo}/check-runs`]: 422 },
  });
  await assert.rejects(
    reclassify(repo, faultTarget),
    /check-run post failed with 422/u
  );
});

test('an expensive pull request cannot starve later members of its slot', async (t) => {
  // CodeRabbit 4360337362: the slice shares one budget. #8's huge file list
  // exhausts it, so with a fixed order #24 and #32 would never be visited.
  // The start rotates with each turn, so each member leads at some point.
  quietEnv(t);
  const pulls = Array.from({ length: 32 }, (_, index) => pull(index + 1));
  const files = (item) => (item.number === 8 ? 2500 : 1);
  const seen = new Set();
  for (let turn = 0; turn < 4; turn += 1) {
    const requests = routedGitHub(t, world(pulls, { files }));
    await sweep(repo, { run: turn * slots }).catch(() => {});
    for (const number of visited(requests)) {
      if (number % slots === 0) seen.add(number);
    }
  }
  assert.deepEqual(
    [...seen].sort((a, b) => a - b),
    [8, 16, 24, 32]
  );
});
