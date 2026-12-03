import assert from 'node:assert/strict';
import test from 'node:test';
import { requireAppReleaseCi } from './independent-release-ci.mjs';

const source = 'a'.repeat(40);
const repository = { full_name: 'tutur3u/platform' };
const run = {
  id: 1,
  run_number: 10,
  run_attempt: 1,
  head_branch: 'main',
  event: 'push',
  head_sha: source,
  repository,
  head_repository: repository,
  status: 'completed',
  conclusion: 'success',
};

const job = (name) => ({ name, conclusion: 'success' });
const jobs = [
  {
    ...job('Type Check'),
    steps: [job('Run type check')],
  },
  ...[
    'Root script tests (24)',
    ...[0, 1, 2, 3].map((n) => `Unit test shard (${n})`),
    'Oxlint Lint Check',
    'Oxfmt Format Check',
  ].map(job),
];

test('app release uses source security and executed CI evidence', () => {
  const result = requireAppReleaseCi({
    appDir: 'apps/web',
    source,
    gh: ([, path]) =>
      path.endsWith('/jobs?per_page=100') ? { jobs } : { workflow_runs: [run] },
  });
  assert.deepEqual(Object.keys(result).sort(), [
    'oxc-check.yaml',
    'security-checks.yaml',
    'turbo-unit-tests.yaml',
    'type-check.yaml',
  ]);
});

test('a newer red security check defeats an older, successful run', () => {
  assert.throws(
    () =>
      requireAppReleaseCi({
        appDir: 'apps/web',
        source,
        gh: () => ({
          workflow_runs: [
            run,
            { ...run, run_number: 11, conclusion: 'failure' },
          ],
        }),
      }),
    /Security Checks must pass/
  );
});

test('a workflow that skipped qualification cannot provide evidence', () => {
  assert.throws(
    () =>
      requireAppReleaseCi({
        appDir: 'apps/web',
        source,
        gh: ([, path]) =>
          path.includes('/jobs?') ? { jobs: [] } : { workflow_runs: [run] },
        git: () => {
          throw new Error('Fixture has no equivalent ancestors');
        },
      }),
    /Fixture has no equivalent ancestors/
  );
});
