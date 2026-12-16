// The wiki production artifact is sealed only with the trusted production
// Supabase public values: wiki-cloudflare.yaml's production-public-env job
// refuses unset, foreign or placeholder values before mounted-artifact builds.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflow = readWorkflow('wiki-cloudflare.yaml');
const guard = workflow.jobs['production-public-env'];
const PRODUCTION_URL = 'https://nzamlzqfdwaaxdefwraj.supabase.co';

function runGuard(env) {
  const [step] = guard.steps;
  return spawnSync('bash', ['-e', '-c', step.run], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
}

test('the guard admits only the trusted production public values', () => {
  const trusted = {
    SUPABASE_URL: PRODUCTION_URL,
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_live',
  };
  assert.equal(runGuard(trusted).status, 0);
  for (const env of [
    {},
    { ...trusted, SUPABASE_URL: '' },
    { ...trusted, SUPABASE_URL: 'https://wiki-ci.supabase.invalid' },
    { ...trusted, SUPABASE_URL: 'https://other.supabase.co' },
    { ...trusted, SUPABASE_PUBLISHABLE_KEY: '' },
    {
      ...trusted,
      SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_wiki_ci_placeholder',
    },
  ])
    assert.notEqual(runGuard(env).status, 0, JSON.stringify(env));
});

test('the guard reads the production repository variables on every non-PR run', () => {
  const [step] = guard.steps;
  assert.equal(guard.steps.length, 1);
  assert.deepEqual(step.env, {
    SUPABASE_URL: '${{ vars.PRODUCTION_SUPABASE_URL }}',
    SUPABASE_PUBLISHABLE_KEY: '${{ vars.PRODUCTION_SUPABASE_PUBLISHABLE_KEY }}',
  });
  assert.match(guard.if, /github\.event_name != 'pull_request'/);
  assert.deepEqual(guard.permissions, {});
});

test('the production artifact builds only after the guard succeeds outside PRs', () => {
  const mounted = workflow.jobs['mounted-artifact'];
  assert.ok(mounted.needs.includes('production-public-env'));
  assert.match(
    mounted.if,
    /\(github\.event_name == 'pull_request' \|\| needs\.production-public-env\.result == 'success'\)/
  );
  assert.equal(mounted.with['artifact-suffix'], 'production');
});
