import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertBuildHost,
  readReleaseArgs,
  readRollbackArgs,
  selectReleaseSource,
} from './local-release.mjs';

const source = 'a'.repeat(40);
const other = 'b'.repeat(40);
const gib = 1024n ** 3n;

test('local release requires an approved build host and disk budget', () => {
  assert.doesNotThrow(() => assertBuildHost('Macbook1.local', 50n * gib));
  assert.throws(() => assertBuildHost('M4', 100n * gib), /outside the trusted/);
  assert.throws(() => assertBuildHost('skr-studio', 49n * gib), /50 GiB/);
});

test('the override records caller dirt but never admits unpinned source bytes', () => {
  const clean = { head: source, main: source, dirty: false };
  assert.equal(selectReleaseSource(clean), source);
  assert.throws(
    () => selectReleaseSource({ ...clean, dirty: true }),
    /clean checkout/
  );
  assert.throws(
    () => selectReleaseSource({ ...clean, head: other, sha: source }),
    /clean checkout/
  );
  assert.equal(
    selectReleaseSource({
      ...clean,
      head: other,
      dirty: true,
      sha: source,
      override: 'Unrelated local notes',
    }),
    source
  );
  assert.throws(
    () => selectReleaseSource({ ...clean, sha: other, override: 'Emergency' }),
    /current origin\/main/
  );
});

test('app and rollback arguments are limited to reviewed workflow inputs', () => {
  assert.equal(
    readReleaseArgs(['web/api-core', '--sha', source]).target.family,
    'api-core'
  );
  assert.equal(
    readReleaseArgs(['forms']).target.workflow,
    'satellite-workers-production.yaml'
  );
  assert.equal(
    readReleaseArgs(['teach']).target.workflow,
    'serving-workers-production.yaml'
  );
  assert.equal(
    readReleaseArgs(['cron-control']).target.workflow,
    'cron-control-cloudflare.yaml'
  );
  const calendar = readReleaseArgs(['calendar']).target;
  assert.equal(calendar.workflow, 'wave1-native-production.yaml');
  assert.deepEqual(calendar.inputs, { app: 'calendar' });
  for (const args of [
    ['web/../gateway'],
    ['meet', '--sha', 'main'],
    ['meet', '--override', 'multi\nline'],
    ['meet', '--sha', source, '--sha', other],
  ])
    assert.throws(() => readReleaseArgs(args));
  assert.equal(
    readRollbackArgs(['web/api-core', '--run', '1234']).runId,
    '1234'
  );
  assert.throws(() =>
    readRollbackArgs(['web/api-core', '--run', 'file:receipt'])
  );
  assert.throws(() => readRollbackArgs(['teach', '--run', '1234']));
});
