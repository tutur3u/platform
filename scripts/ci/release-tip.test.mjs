import assert from 'node:assert/strict';
import test from 'node:test';
import { requireAppReleaseCi } from './independent-release-ci.mjs';
import {
  affectedApps,
  gateVerdicts,
  main,
  memoizeGh,
  publisherAdmits,
  RELEASE_GATE_WORKFLOWS,
  selectReleaseTips,
} from './release-tip.mjs';

const repository = { full_name: 'tutur3u/platform' };
const sha = (c) => c.repeat(40);
const [TIP, MID, OLD] = [sha('c'), sha('b'), sha('a')];
let nextId = 100;

const run = (head, overrides = {}) => ({
  id: (nextId += 1),
  run_number: 10,
  run_attempt: 1,
  head_branch: 'main',
  event: 'push',
  head_sha: head,
  repository,
  head_repository: repository,
  status: 'completed',
  conclusion: 'success',
  ...overrides,
});

const job = (name) => ({ name, status: 'completed', conclusion: 'success' });
const executedJobs = [
  { ...job('Type Check'), steps: [job('Run type check')] },
  ...[0, 1, 2, 3].map((n) => ({
    ...job(`Root script shard (${n})`),
    steps: [job('Run root script shard')],
  })),
  ...[
    'Root script tests (24)',
    'Run tests and collect coverage',
    ...[0, 1, 2, 3, 4, 5].map((n) => `Unit test shard (${n})`),
    'Oxlint Lint Check',
    'Oxfmt Format Check',
  ].map(job),
];

/**
 * A GitHub read fixture: `runs[workflow][sha]` lists runs, and `jobsFor(id)`
 * returns that run's jobs (fully executed by default).
 */
function github(runs, jobsFor = () => executedJobs) {
  return ([, path]) => {
    const jobs = /\/runs\/(\d+)\/attempts\/\d+\/jobs/u.exec(path);
    if (jobs) return { jobs: jobsFor(Number(jobs[1])) };
    const list = /\/workflows\/([^/]+)\/runs\?head_sha=([0-9a-f]{40})/u.exec(
      path
    );
    if (list) return { workflow_runs: runs[list[1]]?.[list[2]] ?? [] };
    if (path.includes('/workflows/') && path.includes('status=success')) {
      return { workflow_runs: [] };
    }
    throw new Error(`Unexpected read: ${path}`);
  };
}

const allGreen = (head) =>
  Object.fromEntries(RELEASE_GATE_WORKFLOWS.map((wf) => [wf, [run(head)]]));

function fixture(perSha) {
  const runs = Object.fromEntries(RELEASE_GATE_WORKFLOWS.map((wf) => [wf, {}]));
  for (const [head, byWorkflow] of Object.entries(perSha)) {
    for (const [wf, list] of Object.entries(byWorkflow)) runs[wf][head] = list;
  }
  return runs;
}

const withTest = (head, list) => ({
  ...allGreen(head),
  'turbo-unit-tests.yaml': list,
});
const testGreen = (runs, head) =>
  gateVerdicts(head, github(fixture({ [head]: withTest(head, runs) })))[
    'turbo-unit-tests.yaml'
  ].green;

test('a cancelled first attempt rerun to success is green', () => {
  assert.equal(
    testGreen([run(TIP, { run_attempt: 2, conclusion: 'success' })], TIP),
    true
  );
});

test('a cancelled current attempt is not green', () => {
  assert.equal(
    testGreen([run(TIP, { run_attempt: 2, conclusion: 'cancelled' })], TIP),
    false
  );
  assert.equal(testGreen([run(TIP, { conclusion: 'cancelled' })], TIP), false);
});

test('a newer failed run overrides an older success', () => {
  assert.equal(
    testGreen(
      [
        run(TIP, { run_number: 10, conclusion: 'success' }),
        run(TIP, { run_number: 11, conclusion: 'failure' }),
      ],
      TIP
    ),
    false
  );
});

test('pending, missing and foreign runs are not green', () => {
  assert.equal(
    testGreen([run(TIP, { status: 'pending', conclusion: null })], TIP),
    false
  );
  assert.equal(testGreen([], TIP), false);
  assert.equal(
    testGreen([run(TIP, { event: 'workflow_dispatch' })], TIP),
    false
  );
  assert.equal(testGreen([run(TIP, { head_branch: 'feature' })], TIP), false);
});

test('gates left unread after a red one are reported not green', () => {
  // Test is read first; reading stops there, and the other three gates
  // must not read as green.
  const gh = github(
    fixture({ [TIP]: withTest(TIP, [run(TIP, { conclusion: 'failure' })]) })
  );
  const verdicts = gateVerdicts(TIP, gh, { stopAtRed: true });
  for (const workflow of RELEASE_GATE_WORKFLOWS) {
    assert.equal(verdicts[workflow].green, false, workflow);
  }
  assert.equal(verdicts['security-checks.yaml'].state, 'unread');
});

test('the selector skips the tip whose Test is pending and picks the newest green SHA', () => {
  const gh = github(
    fixture({
      [TIP]: withTest(TIP, [run(TIP, { status: 'pending', conclusion: null })]),
      [MID]: allGreen(MID),
      [OLD]: allGreen(OLD),
    })
  );
  const tips = selectReleaseTips({
    candidates: [TIP, MID, OLD],
    apps: ['chat', 'rewise'],
    gh,
    admits: publisherAdmits(gh),
  });
  assert.equal(tips.chat.sha, MID);
  assert.equal(tips.rewise.sha, MID);
});

test('every one of the four gates must be green at the exact SHA', () => {
  for (const workflow of RELEASE_GATE_WORKFLOWS) {
    const red = {
      ...allGreen(TIP),
      [workflow]: [run(TIP, { conclusion: 'cancelled' })],
    };
    const gh = github(fixture({ [TIP]: red, [MID]: allGreen(MID) }));
    // Admission that accepts anything isolates the four-gate rule, which is
    // stricter than admission's equivalent-ancestor evidence.
    const tips = selectReleaseTips({
      candidates: [TIP, MID],
      apps: ['chat'],
      gh,
      admits: () => {},
    });
    assert.equal(tips.chat.sha, MID, workflow);
  }
});

test('a selected SHA is exactly one the publisher plan admits', () => {
  const skippedTypeCheck = new Set();
  const runs = fixture({
    [TIP]: withTest(TIP, [run(TIP, { conclusion: 'failure' })]),
    [MID]: allGreen(MID),
    [OLD]: allGreen(OLD),
  });
  // MID's Type Check run succeeded without running the type check, so the
  // publisher has no executed evidence for it.
  for (const r of runs['type-check.yaml'][MID]) skippedTypeCheck.add(r.id);
  const gh = github(runs, (id) =>
    skippedTypeCheck.has(id)
      ? executedJobs.map((j) =>
          j.name === 'Type Check'
            ? {
                ...j,
                steps: [{ ...job('Run type check'), conclusion: 'skipped' }],
              }
            : j
        )
      : executedJobs
  );
  const git = () => {
    throw new Error('no equivalent ancestor in this fixture');
  };
  const admits = publisherAdmits(gh, git);
  const tips = selectReleaseTips({
    candidates: [TIP, MID, OLD],
    apps: ['chat'],
    gh,
    admits,
  });
  assert.equal(tips.chat.sha, OLD);
  // Equivalence over every candidate: selected iff all four gates are green
  // at the exact SHA and the publisher's own admission accepts it.
  for (const candidate of [TIP, MID, OLD]) {
    const gates = gateVerdicts(candidate, gh);
    let planAdmits = true;
    try {
      requireAppReleaseCi({ appDir: 'apps/chat', source: candidate, gh, git });
    } catch {
      planAdmits = false;
    }
    const eligible =
      RELEASE_GATE_WORKFLOWS.every((wf) => gates[wf].green) && planAdmits;
    const only = selectReleaseTips({
      candidates: [candidate],
      apps: ['chat'],
      gh,
      admits,
    });
    assert.equal(only.chat.sha === candidate, eligible, candidate.slice(0, 4));
  }
});

test('an app with no admitted candidate reports why', () => {
  const gh = github(fixture({}));
  const tips = selectReleaseTips({
    candidates: [TIP],
    apps: ['chat'],
    gh,
    admits: publisherAdmits(gh),
  });
  assert.equal(tips.chat.sha, null);
  assert.match(tips.chat.reason, /no green candidate/u);
});

test('the selector reads no further than maxCandidates', () => {
  const reads = [];
  const base = github(fixture({ [OLD]: allGreen(OLD) }));
  const gh = (args) => {
    reads.push(args[1]);
    return base(args);
  };
  const tips = selectReleaseTips({
    candidates: [TIP, MID, OLD],
    apps: ['chat'],
    gh,
    admits: () => {},
    maxCandidates: 2,
  });
  assert.equal(tips.chat.sha, null);
  assert.ok(reads.every((path) => !path.includes(OLD)));
});

test('affected apps fail open when the classifier throws or misbehaves', () => {
  const apps = ['chat', 'mail', 'tasks'];
  for (const affectedPlan of [
    () => {
      throw new Error('git diff failed');
    },
    () => 'not a list',
  ]) {
    assert.deepEqual(
      affectedApps({ apps, headSha: TIP, appStates: [], affectedPlan }),
      apps
    );
  }
});

test('affected apps follow the plan for classified apps only', () => {
  const due = affectedApps({
    apps: ['chat', 'mail', 'tasks', 'storefront'],
    headSha: TIP,
    appStates: [
      { app: 'tasks', liveSha: TIP, dirty: false },
      { app: 'storefront', liveSha: OLD, dirty: false },
    ],
    affectedPlan: () => ['mail'],
    classified: ['chat', 'mail'],
  });
  // chat is classified and not in the plan; tasks is live at the head;
  // storefront is unclassified and behind, so it stays due.
  assert.deepEqual(due, ['mail', 'storefront']);
});

test('an unclassified app at the head SHA stays due while dirty', () => {
  const due = affectedApps({
    apps: ['storefront'],
    headSha: TIP,
    appStates: [{ app: 'storefront', liveSha: TIP, dirty: true }],
    affectedPlan: () => [],
    classified: [],
  });
  assert.deepEqual(due, ['storefront']);
});

test('the selector never picks the live SHA or anything older', () => {
  // TIP is red, so the walk would otherwise reach MID (live) and OLD.
  const runs = fixture({
    [TIP]: withTest(TIP, [run(TIP, { conclusion: 'cancelled' })]),
    [MID]: allGreen(MID),
    [OLD]: allGreen(OLD),
  });
  const tips = selectReleaseTips({
    candidates: [TIP, MID, OLD],
    apps: ['chat', 'mail'],
    gh: github(runs),
    admits: () => {},
    liveShas: { chat: MID },
  });
  assert.equal(tips.chat.sha, null);
  assert.match(tips.chat.reason, /live SHA reached/u);
  assert.equal(tips.mail.sha, MID);
});

test('a refused app reports the newest refusal and keeps it at the live SHA', () => {
  const runs = fixture({ [TIP]: allGreen(TIP), [MID]: allGreen(MID) });
  const admits = (_app, head) => {
    throw new Error(head === TIP ? 'newest-reason' : 'older-reason');
  };
  for (const liveShas of [{}, { chat: OLD }]) {
    const tips = selectReleaseTips({
      candidates: [TIP, MID, OLD],
      apps: ['chat'],
      gh: github(runs),
      admits,
      liveShas,
    });
    assert.equal(tips.chat.reason, `${TIP.slice(0, 12)}: newest-reason`);
  }
});

test('maxCandidates must be a non-negative integer', () => {
  for (const maxCandidates of [-1, 1.5, Number.NaN]) {
    assert.throws(() =>
      selectReleaseTips({
        candidates: [TIP],
        apps: ['chat'],
        gh: github(fixture({ [TIP]: allGreen(TIP) })),
        admits: () => {},
        maxCandidates,
      })
    );
  }
});

test('repeated GitHub reads are served once', () => {
  let reads = 0;
  const gh = memoizeGh((args) => {
    reads += 1;
    return { args };
  });
  assert.equal(gh(['api', 'a']), gh(['api', 'a']));
  gh(['api', 'b']);
  assert.equal(reads, 2);
});

test('the CLI stops each app at its --live SHA and reads each URL once', () => {
  const runs = fixture({
    [TIP]: withTest(TIP, [run(TIP, { conclusion: 'cancelled' })]),
    [MID]: allGreen(MID),
    [OLD]: allGreen(OLD),
  });
  const read = github(runs);
  const seen = [];
  const gh = (args) => {
    seen.push(JSON.stringify(args));
    if (args[1].includes('/commits?sha=main')) {
      return [{ sha: TIP }, { sha: MID }, { sha: OLD }];
    }
    return read(args);
  };
  const write = process.stdout.write;
  process.stdout.write = () => true;
  let result;
  try {
    result = main(['--app', 'roadmap', '--live', `roadmap=${MID}`], gh);
  } finally {
    process.stdout.write = write;
  }
  assert.deepEqual(result.notDue, []);
  assert.equal(result.tips.roadmap.sha, null);
  assert.match(result.tips.roadmap.reason, /live SHA reached/u);
  assert.equal(new Set(seen).size, seen.length);
});

test('the CLI reads each GitHub URL once across apps', () => {
  const read = github(fixture({ [TIP]: allGreen(TIP) }));
  const seen = [];
  const gh = (args) => {
    seen.push(JSON.stringify(args));
    if (args[1].includes('/commits?sha=main')) return [{ sha: TIP }];
    return read(args);
  };
  const write = process.stdout.write;
  process.stdout.write = () => true;
  let result;
  try {
    result = main(['--app', 'roadmap,lms'], gh);
  } finally {
    process.stdout.write = write;
  }
  assert.equal(result.tips.roadmap.sha, TIP);
  assert.equal(result.tips.lms.sha, TIP);
  assert.equal(new Set(seen).size, seen.length);
});
