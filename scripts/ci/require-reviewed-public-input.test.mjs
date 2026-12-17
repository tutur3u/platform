import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { unreviewedPublicInputs } from './require-reviewed-public-input.mjs';

const SCRIPT = fileURLToPath(
  new URL('./require-reviewed-public-input.mjs', import.meta.url)
);
const WORKER = 'tuturuuu-storefront';
const KEY = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
const URL_NAME = 'NEXT_PUBLIC_SUPABASE_URL';
const SUPABASE = 'https://nzamlzqfdwaaxdefwraj.supabase.co';
const run = (args, env) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });

test('only the reviewed value of a listed name passes', () => {
  assert.deepEqual(
    unreviewedPublicInputs(WORKER, [URL_NAME], { [URL_NAME]: SUPABASE }),
    []
  );
  assert.deepEqual(
    unreviewedPublicInputs(WORKER, [URL_NAME, KEY, 'NEXT_PUBLIC_OTHER'], {
      [URL_NAME]: 'https://other.supabase.co',
      [KEY]: 'sb_publishable_staging',
      NEXT_PUBLIC_OTHER: 'x',
    }),
    [URL_NAME, KEY, 'NEXT_PUBLIC_OTHER']
  );
  assert.deepEqual(unreviewedPublicInputs(WORKER, [KEY], {}), [KEY]);
});

test('the command fails closed and names the variable, never its value', () => {
  assert.equal(run([WORKER, URL_NAME], { [URL_NAME]: SUPABASE }).status, 0);

  const wrong = run([WORKER, KEY], { [KEY]: 'sb_secret_wrong_variable' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, new RegExp(KEY, 'u'));
  assert.doesNotMatch(wrong.stdout + wrong.stderr, /sb_secret/u);

  assert.equal(run([WORKER], {}).status, 2);
  assert.equal(run([], {}).status, 2);
});

test('a Storefront build gets production inputs only with the check', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/storefront-cloudflare.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const command = `node scripts/ci/require-reviewed-public-input.mjs ${WORKER} ${URL_NAME} ${KEY}`;
  const check = workflow.indexOf(command);
  const step = workflow.lastIndexOf('- name:', check);
  const gate = "github.event_name != 'pull_request'";
  assert.ok(check > 0, 'the cutover job must run the check');
  assert.ok(workflow.slice(step, check).includes(`if: ${gate}\n`));
  assert.ok(check < workflow.indexOf('- name: Build the Start Worker'));

  // The event that skips the check is the one that gets no production value.
  const inputs = workflow
    .split('\n')
    .filter((line) => line.includes('vars.PRODUCTION_'));
  assert.equal(inputs.length, 2);
  for (const line of inputs)
    assert.ok(line.includes(`\${{ ${gate} && vars.PRODUCTION_`), line);
});
