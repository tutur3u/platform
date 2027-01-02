import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  evaluateRunState,
  failedRuns,
  getRuns,
  listCommitRuns,
} from './commit-run-listing.mjs';
import {
  ADVISORY_WORKFLOW_PATHS,
  waitReleaseMain,
} from './wait-release-main.mjs';

const sha = 'a'.repeat(40);
const SMOKE = '.github/workflows/e2e-smoke-report-only.yaml';
const passed = { databaseId: '1', status: 'completed', conclusion: 'success' };
const red = { databaseId: '2', status: 'completed', conclusion: 'failure' };
const defaultWorkflows = [
  [
    ['11', SMOKE],
    ['12', '.github/workflows/e2e-framework-report-only.yaml'],
    ['21', '.github/workflows/turbo-unit-tests.yaml'],
    ['22', '.github/workflows/renamed-report-only.yaml'],
    ['23', `${SMOKE}\tsuffix`],
  ],
];
const lines = (rows) => rows.map((row) => JSON.stringify(row)).join('\n');

// Serves REST-shaped pages; without --paginate only the first page returns.
function fixture(
  observations,
  {
    remote = sha,
    workflows = defaultWorkflows,
    pageSize = 100,
    total,
    totals = [],
  } = {}
) {
  const calls = { workflows: 0 };
  let clock = 0;
  let polls = 0;
  const serve = (args, pages) =>
    (args.includes('--paginate') ? pages : pages.slice(0, 1)).join('\n');
  return {
    options: {
      repository: 'tutur3u/platform',
      currentRun: '99',
      log() {},
      now: () => clock,
      timeoutMs: 120_000,
      sleep: async (ms) => {
        clock += ms;
      },
      run: (command, args) => {
        if (command === 'git')
          return args[0] === 'rev-parse' ? sha : `${remote}\trefs/heads/main`;
        assert.equal(args[0], 'api');
        const endpoint = args.find((arg) => arg.startsWith('repos/'));
        if (endpoint.endsWith('/actions/workflows')) {
          calls.workflows += 1;
          if (workflows instanceof Error) throw workflows;
          if (typeof workflows === 'string') return workflows;
          return serve(args, workflows.map(lines));
        }
        assert.match(endpoint, /\/actions\/runs\?branch=main&head_sha=a{40}&/);
        assert.match(
          args.at(-1),
          /workflowDatabaseId: \(\.workflow_id \| tostring\)/
        );
        const runs = observations[
          Math.min(polls++, observations.length - 1)
        ].map((entry) => ({ headSha: sha, ...entry }));
        const pages = [];
        for (let i = 0; i === 0 || i < runs.length; i += pageSize) {
          const slice = runs.slice(i, i + pageSize);
          pages.push(
            JSON.stringify({
              total: totals[pages.length] ?? total ?? runs.length,
              runs: slice,
            })
          );
        }
        return serve(args, pages);
      },
    },
    polls: () => polls,
    calls,
  };
}
const greens = (count) =>
  Array.from({ length: count }, (_, i) => ({
    ...passed,
    databaseId: `${1000 + i}`,
  }));

test('successful conclusions are exactly success, skipped, and neutral', () => {
  const source = readFileSync(
    new URL('./commit-run-listing.mjs', import.meta.url),
    'utf8'
  );
  assert.match(
    source,
    /^const SUCCESSFUL_CONCLUSIONS = new Set\(\['success', 'skipped', 'neutral'\]\);$/mu
  );

  const runs = [
    'success',
    'skipped',
    'neutral',
    'cancelled',
    'action_required',
    'failure',
    'timed_out',
    'stale',
    'startup_failure',
    null,
  ].map((conclusion) => ({ status: 'completed', conclusion }));
  assert.deepEqual(failedRuns(runs), runs.slice(3));
});

test('an empty run listing is never ready', () => {
  const state = evaluateRunState([], { branch: 'main', commit: sha });
  assert.equal(state.ready, false);
});

test('run-listing completeness requires a safe integer total', (t) => {
  const run = { ...passed, headSha: sha };
  const reply = JSON.stringify({ total: 1, runs: [run] });
  const options = { branch: 'main', commit: sha, repo: 'tutur3u/platform' };
  // A strict length comparison already excludes an unsafe JSON count.
  // Force the integer predicate to refuse an otherwise matching listing.
  const safeInteger = t.mock.method(Number, 'isSafeInteger', () => false);
  let listing;
  try {
    listing = listCommitRuns(() => reply, options);
  } finally {
    safeInteger.mock.restore();
  }
  assert.deepEqual(listing, { complete: false, runs: [run] });
  assert.deepEqual(
    safeInteger.mock.calls.map(({ arguments: args }) => args),
    [[1]]
  );
});

test('a runs endpoint error blocks release and propagates to the caller', async () => {
  const f = fixture([[passed]]);
  const error = new Error('Runs endpoint unavailable (HTTP 503)');
  let failedReads = 0;
  await assert.rejects(
    waitReleaseMain({
      ...f.options,
      run: (command, args) => {
        if (
          command === 'gh' &&
          args.some((arg) => arg.includes('/actions/runs?'))
        ) {
          failedReads += 1;
          throw error;
        }
        return f.options.run(command, args);
      },
    }),
    (actual) => actual === error
  );
  assert.equal(failedReads, 1);
  assert.equal(f.calls.workflows, 1);
});

test('waits for all checks and a settled second observation, excluding only itself', async () => {
  const self = { databaseId: '99', status: 'in_progress' };
  const f = fixture([[self], [passed, self], [passed, self]]);
  assert.equal(await waitReleaseMain(f.options), sha);
  assert.equal(f.polls(), 3);
});
test('fails closed for failing CI and when main advances', async () => {
  await assert.rejects(waitReleaseMain(fixture([[red]]).options), /CI failed/);
  await assert.rejects(
    waitReleaseMain(fixture([[passed]], { remote: 'b'.repeat(40) }).options),
    /Main changed/
  );
});
test('does not treat missing or unfinished workflows as success', async () => {
  for (const runs of [[], [{ databaseId: '1', status: 'in_progress' }]]) {
    await assert.rejects(waitReleaseMain(fixture([runs]).options), /Timed out/);
  }
});
test('waits again when another workflow appears after an initially green set', async () => {
  const second = { ...passed, databaseId: '2' };
  const f = fixture([[passed], [passed, second], [passed, second]]);
  assert.equal(await waitReleaseMain(f.options), sha);
  assert.equal(f.polls(), 3);
});
test('reads every run page, so a failure past the first 100 runs blocks', async () => {
  const runs = [...greens(100), { ...red, workflowDatabaseId: '21' }];
  await assert.rejects(waitReleaseMain(fixture([runs]).options), /CI failed/);
  assert.equal(await waitReleaseMain(fixture([greens(150)]).options), sha);
});
test('an incomplete, duplicated or foreign run listing never settles', async () => {
  for (const [runs, opts] of [
    [greens(3), { total: 4 }],
    [greens(3), { total: 2 }],
    [greens(2), { pageSize: 1, totals: [2, 3] }],
    [[passed, passed], {}],
    [[passed, { ...passed, databaseId: '2', headSha: 'c'.repeat(40) }], {}],
  ]) {
    await assert.rejects(
      waitReleaseMain(fixture([runs], opts).options),
      /Timed out/
    );
  }
  assert.throws(
    () =>
      getRuns(fixture([greens(3)], { total: 4 }).options.run, {
        branch: 'main',
        commit: sha,
        repo: 'tutur3u/platform',
      }),
    /incomplete run listing/
  );
});
test('skips only allowlisted advisory workflow paths, even when red', async () => {
  const slow = { databaseId: '3', status: 'in_progress' };
  const f = fixture([
    [passed, { ...red, workflowDatabaseId: '11' }],
    [passed, { ...slow, workflowDatabaseId: '12' }],
  ]);
  assert.equal(await waitReleaseMain(f.options), sha);
  assert.equal(f.calls.workflows, 1);
  for (const workflowDatabaseId of [
    '21',
    '22',
    '23',
    '99',
    11,
    '011',
    null,
    undefined,
  ]) {
    const entry = {
      ...red,
      workflowDatabaseId,
      workflowName: 'Renamed report-only',
    };
    await assert.rejects(
      waitReleaseMain(fixture([[passed, entry]]).options),
      /CI failed/
    );
  }
});
test('reads advisory workflows from every workflow page', async () => {
  const workflows = [
    [['21', '.github/workflows/turbo-unit-tests.yaml']],
    [['11', SMOKE]],
  ];
  const entry = { ...red, workflowDatabaseId: '11' };
  assert.equal(
    await waitReleaseMain(fixture([[passed, entry]], { workflows }).options),
    sha
  );
});
test('malformed, duplicated or conflicting workflow rows stay required', async () => {
  const advisory = '.github/workflows/mail-e2e-report-only.yaml';
  const cases = [
    [[['0', advisory]], '0'],
    [[[0, advisory]], 0],
    [[[null, advisory]], null],
    [[['31']], '31'],
    [[['31', advisory, 'extra']], '31'],
    [[['31', { path: advisory }]], '31'],
    [
      [
        ['31', advisory],
        ['31', '.github/workflows/ci.yaml'],
      ],
      '31',
    ],
    [
      [
        ['31', '.github/workflows/ci.yaml'],
        ['31', advisory],
      ],
      '31',
    ],
    [
      [
        ['31', advisory],
        ['31', advisory],
      ],
      '31',
    ],
    [[['9007199254740993', advisory]], '9007199254740992'],
    [[['41', `${SMOKE}\nmore`]], '41'],
    [[['41', `${SMOKE}\n`]], '41'],
  ];
  for (const [rows, workflowDatabaseId] of cases) {
    const entry = { ...red, workflowDatabaseId };
    await assert.rejects(
      waitReleaseMain(
        fixture([[passed, entry]], { workflows: [rows] }).options
      ),
      /CI failed/,
      JSON.stringify(rows)
    );
  }
});
test('a failed main queue audit does not block a successful release', async () => {
  const workflows = [[['31', '.github/workflows/main-queue-audit.yaml']]];
  const audit = { ...red, workflowDatabaseId: '31' };
  await waitReleaseMain(fixture([[passed, audit]], { workflows }).options);
});
test('a failed or running timer starter does not block a release', async () => {
  const workflows = [[['31', '.github/workflows/timer-starter.yaml']]];
  const starts = [red, { databaseId: '3', status: 'in_progress' }];
  for (const start of starts) {
    const entry = { ...start, workflowDatabaseId: '31' };
    await waitReleaseMain(fixture([[passed, entry]], { workflows }).options);
  }
});
test('a running, waiting or cancelled merge verdict does not block a release', async () => {
  const workflows = [[['31', '.github/workflows/merge-verdict.yaml']]];
  const verdicts = [
    { databaseId: '3', status: 'in_progress' },
    { databaseId: '3', status: 'pending' },
    { ...red, conclusion: 'cancelled' },
  ];
  for (const verdict of verdicts) {
    const entry = { ...verdict, workflowDatabaseId: '31' };
    await waitReleaseMain(fixture([[passed, entry]], { workflows }).options);
  }
});
test('the advisory allowlist covers only the five reports, queue audit, merge verdict and timer starter', () => {
  assert.deepEqual([...ADVISORY_WORKFLOW_PATHS].sort(), [
    '.github/workflows/e2e-fixture-smoke-report-only.yaml',
    '.github/workflows/e2e-framework-report-only.yaml',
    '.github/workflows/e2e-smoke-report-only.yaml',
    '.github/workflows/mail-e2e-report-only.yaml',
    '.github/workflows/main-queue-audit.yaml',
    '.github/workflows/merge-verdict.yaml',
    '.github/workflows/mobile-e2e-framework-report-only.yaml',
    '.github/workflows/release-schedule-status.yaml',
    '.github/workflows/timer-starter.yaml',
  ]);
  for (const path of ADVISORY_WORKFLOW_PATHS) {
    assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path);
  }
});
test('an empty, unreadable or failed workflow map keeps every run required', async () => {
  const entry = { ...red, workflowDatabaseId: '11' };
  await assert.rejects(
    waitReleaseMain(fixture([[passed, entry]], { workflows: '' }).options),
    /CI failed/
  );
  await assert.rejects(
    waitReleaseMain(
      fixture([[passed, entry]], { workflows: `${lines([['11', SMOKE]])}\n{` })
        .options
    ),
    SyntaxError
  );
  await assert.rejects(
    waitReleaseMain(
      fixture([[passed]], { workflows: new Error('HTTP 502') }).options
    ),
    /HTTP 502/
  );
});
