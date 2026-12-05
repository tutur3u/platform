import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as commitRunListing from './standalone-commit-run-listing.mjs';
import * as branchWatcher from './watch_branch_runs.mjs';
import {
  evaluateRunState,
  failedRuns,
  parseArgs as parseBranchArgs,
  summarizeRuns,
} from './watch_branch_runs.mjs';
import {
  DEFAULT_QUIET_MINUTES,
  evaluatePrState,
  failedChecks,
  latestCommentTime,
  parseArgs as parsePrArgs,
  summarizeChecks,
} from './watch_pr_ready.mjs';

test('PR watcher defaults to a five-minute quiet window', () => {
  assert.equal(DEFAULT_QUIET_MINUTES, 5);
  assert.equal(
    parsePrArgs(['--repo', 'tutur3u/platform', '--pr', '123']).quietMinutes,
    5
  );
});

test('PR watcher finds latest review or comment activity', () => {
  const latest = latestCommentTime({
    comments: [
      { createdAt: '2026-06-16T22:00:00Z' },
      {
        createdAt: '2026-06-16T22:10:00Z',
        updatedAt: '2026-06-16T22:30:00Z',
      },
    ],
    reviews: [{ submittedAt: '2026-06-16T22:45:00Z' }],
  });

  assert.equal(latest.toISOString(), '2026-06-16T22:45:00.000Z');
});

test('PR watcher requires clean checks, no threads, and quiet window', () => {
  const state = evaluatePrState(
    {
      headRefOid: '8571a470fe61fb8af54c53595358cbff2f35addc',
      mergeable: 'MERGEABLE',
      reviewDecision: 'APPROVED',
      reviews: [{ submittedAt: '2026-06-16T22:00:00Z' }],
      statusCheckRollup: [
        { conclusion: 'SUCCESS', name: 'Test', status: 'COMPLETED' },
        { conclusion: 'SKIPPED', name: 'Docs', status: 'COMPLETED' },
      ],
    },
    { active_unresolved: 0 },
    Date.parse('2026-06-16T22:31:00Z'),
    30 * 60 * 1000
  );

  assert.equal(state.ready, true);
  assert.match(state.summary, /quietMinutes=31/);
});

test('PR watcher rejects active threads and failed checks', () => {
  const checks = [
    { conclusion: 'FAILURE', name: 'E2E', status: 'COMPLETED' },
    { conclusion: '', name: 'Type Check', status: 'IN_PROGRESS' },
  ];

  assert.equal(failedChecks(checks).length, 1);
  assert.equal(summarizeChecks(checks), 'COMPLETED:FAILURE=1, IN_PROGRESS:=1');

  const state = evaluatePrState(
    { statusCheckRollup: checks },
    { active_unresolved: 2 },
    Date.now(),
    1
  );
  assert.equal(state.ready, false);
  assert.equal(state.activeThreads, 2);
});

test('branch watcher accepts success, skipped, and neutral conclusions', () => {
  const runs = [
    { conclusion: 'success', status: 'completed', workflowName: 'Test' },
    { conclusion: 'skipped', status: 'completed', workflowName: 'Docs' },
    { conclusion: 'neutral', status: 'completed', workflowName: 'CodeQL' },
  ];

  const state = evaluateRunState(runs, {
    branch: 'main',
    commit: '8571a470fe61fb8af54c53595358cbff2f35addc',
  });

  assert.equal(state.ready, true);
  assert.equal(state.failures.length, 0);
  assert.equal(
    summarizeRuns(runs),
    'completed:neutral=1, completed:skipped=1, completed:success=1'
  );
});

test('branch watcher blocks sync when main has pending or failed runs', () => {
  const runs = [
    { conclusion: 'success', status: 'completed', workflowName: 'Type Check' },
    {
      conclusion: 'failure',
      status: 'completed',
      url: 'https://github.com/tutur3u/platform/actions/runs/1',
      workflowName: 'E2E',
    },
    { conclusion: '', status: 'in_progress', workflowName: 'CodeQL' },
  ];

  const state = evaluateRunState(runs, {
    branch: 'main',
    commit: '8571a470fe61fb8af54c53595358cbff2f35addc',
  });

  assert.equal(state.ready, false);
  assert.equal(failedRuns(runs).length, 1);
  assert.equal(state.pending.length, 1);
});

test('watcher argument parsers reject incomplete invocations', () => {
  assert.throws(
    () => parsePrArgs(['--repo', 'tutur3u/platform']),
    /Missing --pr/
  );
  assert.throws(
    () => parseBranchArgs(['--repo', 'tutur3u/platform', '--branch', 'main']),
    /Missing --commit/
  );
});

const branchWatcherFile = new URL('./watch_branch_runs.mjs', import.meta.url);
const standaloneListing = new URL(
  './standalone-commit-run-listing.mjs',
  import.meta.url
);
const sha = 'a'.repeat(40);

function scratch(t) {
  const directory = realpathSync(
    mkdtempSync(join(tmpdir(), 'branch-watcher-'))
  );
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function copyBranchWatcher(directory) {
  const watcher = pathToFileURL(join(directory, 'watch_branch_runs.mjs'));
  copyFileSync(branchWatcherFile, watcher);
  copyFileSync(
    standaloneListing,
    new URL('./standalone-commit-run-listing.mjs', watcher)
  );
  return watcher;
}

function invokeBranchWatcher(t, watcher, total, cwd) {
  const bin = scratch(t);
  writeFileSync(
    join(bin, 'gh'),
    ['#!/bin/sh', 'printf \'%s\\n\' "$FIXTURE_RUN_PAGE"', ''].join('\n'),
    { mode: 0o755 }
  );
  const page = {
    total,
    runs: [
      {
        databaseId: '1',
        headSha: sha,
        status: 'completed',
        conclusion: 'success',
      },
    ],
  };
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(watcher),
      '--repo',
      'fixture/repo',
      '--branch',
      'main',
      '--commit',
      sha,
      '--once',
    ],
    {
      cwd: cwd ?? bin,
      env: { PATH: bin, FIXTURE_RUN_PAGE: JSON.stringify(page) },
      encoding: 'utf8',
      timeout: 10_000,
    }
  );
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.stderr, '');
  return {
    status: result.status,
    stdout: result.stdout.replace(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /gmu,
      ''
    ),
  };
}

test('branch watcher refuses an incomplete listing even when every returned run passed', (t) => {
  assert.deepEqual(invokeBranchWatcher(t, branchWatcherFile, 2), {
    status: 1,
    stdout:
      'branch=main | sha=aaaaaaaaaaaa | runs=completed:success=1 | listing=incomplete\n',
  });
});

test('branch watcher re-exports the sibling listing API', () => {
  assert.deepEqual(Object.keys(branchWatcher), [
    'createRunner',
    'evaluateRunState',
    'failedRuns',
    'getRuns',
    'listCommitRuns',
    'parseArgs',
    'parsePositiveNumber',
    'pendingRuns',
    'requireValue',
    'runState',
    'summarizeRuns',
    'watchBranchRuns',
  ]);
  for (const [name, fn] of Object.entries(commitRunListing))
    assert.equal(branchWatcher[name], fn, name);
});

test('the standalone skill ships the same listing code and emits the same CLI output', (t) => {
  assert.deepEqual(
    readFileSync(standaloneListing),
    readFileSync(
      new URL(
        '../../../../../scripts/ci/commit-run-listing.mjs',
        import.meta.url
      )
    )
  );
  const watcher = copyBranchWatcher(scratch(t));
  const checkout = invokeBranchWatcher(t, branchWatcherFile, 1);
  assert.deepEqual(checkout, {
    status: 0,
    stdout:
      'branch=main | sha=aaaaaaaaaaaa | runs=completed:success=1\nmain checks are clean\n',
  });
  assert.deepEqual(invokeBranchWatcher(t, watcher, 1), checkout);
});

test('branch watcher ignores a listing module planted five levels up', (t) => {
  const root = scratch(t);
  const directory = join(
    root,
    'plugins',
    'tuturuuu',
    'skills',
    'tuturuuu-pr-merge-sync',
    'scripts'
  );
  const externalCi = join(root, 'scripts', 'ci');
  mkdirSync(directory, { recursive: true });
  mkdirSync(externalCi, { recursive: true });
  writeFileSync(
    join(externalCi, 'commit-run-listing.mjs'),
    "throw new Error('Planted listing module loaded');\n"
  );

  const watcher = copyBranchWatcher(directory);
  assert.deepEqual(
    invokeBranchWatcher(t, watcher, 1),
    invokeBranchWatcher(t, branchWatcherFile, 1)
  );
});

test('branch watcher ignores a listing module in the working directory', (t) => {
  const directory = scratch(t);
  const cwdCi = join(directory, 'scripts', 'ci');
  mkdirSync(cwdCi, { recursive: true });
  writeFileSync(
    join(cwdCi, 'commit-run-listing.mjs'),
    "throw new Error('Working-directory listing module loaded');\n"
  );
  assert.deepEqual(
    invokeBranchWatcher(t, branchWatcherFile, 1, directory),
    invokeBranchWatcher(t, branchWatcherFile, 1)
  );
});
