const assert = require('node:assert/strict');
const test = require('node:test');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const { jobs } = readWorkflow('turbo-unit-tests.yaml');

test('main and pull requests run unit tests with the same fixed values', () => {
  const env = jobs['test-shards'].env;
  assert.deepEqual(env, jobs['test-shards-pr'].env);
  assert.deepEqual(env, {
    NEXT_PUBLIC_SUPABASE_URL: '',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
    SUPABASE_SECRET_KEY: 'sb_secret_ci_placeholder',
    PROXY_API_KEY: '',
    NEXT_PUBLIC_PROXY_API_KEY: '',
  });
});

test('workflows read the public Supabase values from repository variables', () => {
  const directory = join(__dirname, '../../.github/workflows');
  const readers = readdirSync(directory).filter((file) =>
    /secrets\.(?:PRODUCTION_SUPABASE_(?:URL|PUBLISHABLE_KEY)|NEXT_PUBLIC_SUPABASE_URL)\b/u.test(
      readFileSync(join(directory, file), 'utf8')
    )
  );
  assert.deepEqual(readers, []);
});
