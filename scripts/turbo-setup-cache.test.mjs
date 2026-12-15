import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { access, classify, outputs } from './turbo-setup-cache.mjs';

const enabled = { remoteCache: { enabled: true } };
const env = {
  CI: 'true',
  GITHUB_ACTIONS: 'true',
  GITHUB_SERVER_URL: 'https://github.com',
  GITHUB_ACTOR: 'sample',
  GITHUB_TRIGGERING_ACTOR: 'sample',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_JOB: 'test-shards',
  GITHUB_WORKFLOW_REF:
    'tutur3u/platform/.github/workflows/turbo-unit-tests.yaml@refs/heads/main',
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_SHA: 'a'.repeat(40),
  GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
  TURBO_API: 'https://turbo-cache.tuturuuu.com',
  TURBO_TEAM: 'tuturuuu',
  TURBO_TOKEN: 'a'.repeat(32),
  TURBO_REMOTE_CACHE_SIGNATURE_KEY: 'b'.repeat(32),
  TURBO_CACHE_REQUIRE_SIGNATURE: 'true',
};

test('no opt-in stays local even with signed inputs', () => {
  assert.equal(access([], {}, {}), 'local');
  assert.equal(access([], env, enabled), 'local');
});

test('only two explicit signed roles on a trusted dispatch or push', () => {
  assert.equal(access(['--seed'], env, enabled), 'seed');
  assert.equal(
    access(
      ['--restore'],
      { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' },
      enabled
    ),
    'restore'
  );
  for (const args of [
    ['ci-setup'],
    ['--read-main'],
    ['--seed', '--restore'],
    ['--restore', '--filter=other'],
    ['--restore', '--cache=local:rw'],
    ['--seed', '--'],
  ]) {
    assert.throws(() => access(args, env, enabled));
  }
});

test('the disabled root configuration still allows the signed roles', () => {
  for (const remoteCache of [
    undefined,
    {},
    { enabled: false },
    { enabled: false, signature: true },
  ]) {
    assert.equal(access(['--seed'], env, { remoteCache }), 'seed');
  }
});

test('an unsigned repository fails both remote roles', () => {
  for (const remoteCache of [
    { enabled: true, signature: false },
    { enabled: false, signature: false },
    { enabled: true, signature: 'false' },
  ]) {
    for (const arg of ['--restore', '--seed']) {
      assert.throws(() => access([arg], env, { remoteCache }));
    }
  }
});

for (const [index, [key, value]] of [
  ['CI', 'false'],
  ['GITHUB_ACTIONS', undefined],
  ['GITHUB_SERVER_URL', 'https://example.invalid'],
  ['GITHUB_REPOSITORY', 'other/platform'],
  ['GITHUB_JOB', 'fork'],
  ['GITHUB_EVENT_NAME', 'pull_request'],
  ['GITHUB_EVENT_NAME', 'pull_request_target'],
  ['GITHUB_EVENT_NAME', 'workflow_run'],
  ['GITHUB_ACTOR', 'dependabot[bot]'],
  ['GITHUB_TRIGGERING_ACTOR', 'dependabot[bot]'],
  ['GITHUB_WORKFLOW_REF', env.GITHUB_WORKFLOW_REF.replace('unit', 'other')],
  ['GITHUB_WORKFLOW_SHA', 'c'.repeat(40)],
  ['GITHUB_REF', 'refs/heads/feature'],
  ['GITHUB_HEAD_REF', 'untrusted'],
  ['GITHUB_BASE_REF', 'main'],
  ['TURBO_API', 'https://cache.invalid'],
  ['TURBO_TEAM', 'other'],
  ['TURBO_TOKEN', ''],
  ['TURBO_CACHE_REQUIRE_SIGNATURE', 'false'],
  ['TURBO_REMOTE_CACHE_SIGNATURE_KEY', 'x'.repeat(31)],
  ['TURBO_REMOTE_CACHE_SIGNATURE_KEY', ' '.repeat(32)],
  ['TURBO_FORCE', '1'],
  ['TURBO_NO_CACHE', '1'],
  ['TURBO_CACHE', 'local:rw'],
  ['TURBO_CACHE_DIR', 'other'],
  ['TURBO_REMOTE_CACHE_READ_ONLY', 'true'],
  ['TURBO_TEAMID', 'other'],
  ['TURBO_BINARY_PATH', 'other'],
  ['TURBO_ENV_MODE', 'loose'],
].entries()) {
  test('both roles reject ' + key + ' case ' + index, () => {
    for (const arg of ['--restore', '--seed']) {
      assert.throws(() => access([arg], { ...env, [key]: value }, enabled));
    }
  });
}

const miss = { status: 'MISS', local: false, remote: false };
const hit = { status: 'HIT', local: false, remote: true, source: 'REMOTE' };
const local = { status: 'HIT', local: true, remote: false, source: 'LOCAL' };
function summary(cache) {
  return {
    turboVersion: '2.11.14',
    tasks: [{ taskId: '@tuturuuu/types#build', hash: '0'.repeat(16), cache }],
  };
}

test('report built, local-hit and downloaded separately', () => {
  assert.equal(classify('local', summary(miss)).result, 'built');
  assert.equal(classify('seed', summary(miss)).result, 'built');
  assert.equal(classify('local', summary(local)).result, 'local-hit');
  assert.equal(classify('restore', summary(hit)).result, 'downloaded');
});

test('a rebuild, local hit or ambiguous source cannot satisfy restore', () => {
  for (const cache of [
    miss,
    local,
    { ...hit, source: undefined },
    { ...hit, local: true },
    { ...hit, source: 'LOCAL' },
    { ...hit, remote: false },
  ]) {
    assert.throws(() => classify('restore', summary(cache)));
  }
  assert.throws(() => classify('local', summary(hit)));
  assert.throws(() => classify('seed', summary(local)));
});

test('reject failed, stale, unrelated and multiple task summaries', () => {
  const doc = summary(hit);
  const [item] = doc.tasks;
  for (const bad of [
    { ...doc, execution: { failed: 1 } },
    { ...doc, turboVersion: '2.11.10' },
    { ...doc, tasks: [item, item] },
    { ...doc, tasks: [{ ...item, execution: { exitCode: 1 } }] },
    { ...doc, tasks: [{ ...item, taskId: '@tuturuuu/other#build' }] },
    { ...doc, tasks: [{ ...item, hash: 'short' }] },
  ]) {
    assert.throws(() => classify('restore', bad));
  }
});

test('the real CLI exits nonzero for an ineligible restore with no fallback', () => {
  const cli = fileURLToPath(
    new URL('./turbo-setup-cache.mjs', import.meta.url)
  );
  const result = spawnSync(process.execPath, [cli, '--restore'], {
    env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'pull_request' },
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.deepEqual(JSON.parse(result.stderr), { result: 'restore-error' });
});

function withDist(build) {
  const root = mkdtempSync(join(tmpdir(), 'setup-outputs-'));
  try {
    const dist = join(root, 'dist');
    mkdirSync(join(dist, 'nested'), { recursive: true });
    writeFileSync(join(dist, 'index.js'), 'js');
    writeFileSync(join(dist, 'index.d.ts'), 'dts');
    writeFileSync(join(dist, 'nested', 'a.js'), 'a');
    writeFileSync(join(root, 'outside.js'), 'outside');
    return build(root, dist);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the output digest reads each regular file once by descriptor', () => {
  withDist((_, dist) => {
    const expected = createHash('sha256');
    for (const [name, body] of [
      ['index.d.ts', 'dts'],
      ['index.js', 'js'],
      [join('nested', 'a.js'), 'a'],
    ]) {
      expected.update(JSON.stringify([name, body.length])).update(body);
    }
    assert.equal(outputs(dist), expected.digest('hex'));
  });
});

test('the output digest rejects symlinked files and a symlinked dist', () => {
  withDist((root, dist) => {
    symlinkSync(join(root, 'outside.js'), join(dist, 'nested', 'link.js'));
    assert.throws(() => outputs(dist));
  });
  withDist((root, dist) => {
    const linked = join(root, 'linked');
    symlinkSync(dist, linked);
    assert.throws(() => outputs(linked));
  });
  withDist((_, dist) => {
    rmSync(join(dist, 'index.d.ts'));
    assert.throws(() => outputs(dist));
  });
});
