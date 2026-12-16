// The satellite restore re-derives sealed vars from the public Supabase
// inputs the build read, so the publish job must supply the same production
// variables the app build seals, and nothing secret.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const { readWorkflow } = createRequire(import.meta.url)(
  './workflow-yaml-test-helper.js'
);
const INPUTS = {
  NEXT_PUBLIC_SUPABASE_URL: '${{ vars.PRODUCTION_SUPABASE_URL }}',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    '${{ vars.PRODUCTION_SUPABASE_PUBLISHABLE_KEY }}',
};

test('the satellite restore reads the production public Supabase variables', () => {
  const { publish } = readWorkflow('satellite-workers-production.yaml').jobs;
  const steps = publish.steps ?? [];
  const restore = steps.find(
    (step) => step.name === 'Verify and restore the sealed artifact'
  );
  assert.deepEqual(restore.env, INPUTS);
  assert.doesNotMatch(JSON.stringify(restore), /secrets\./u);
  for (const step of steps)
    if (step !== restore)
      for (const name of Object.keys(INPUTS))
        assert.ok(!Object.hasOwn(step.env ?? {}, name), `${step.name} ${name}`);
});

test('Pay seals its production build from the same variables', () => {
  const build = readWorkflow('pay-cloudflare.yaml').jobs[
    'pay-cutover-artifact'
  ];
  assert.match(
    build.env.NEXT_PUBLIC_SUPABASE_URL,
    /vars\.PRODUCTION_SUPABASE_URL\b/u
  );
  assert.match(
    build.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    /vars\.PRODUCTION_SUPABASE_PUBLISHABLE_KEY\b/u
  );
});
