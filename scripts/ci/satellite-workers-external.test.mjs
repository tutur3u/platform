import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  committedMountBases,
  readCommittedConfig,
} from '../active-app-mounts.mjs';
import { findMainFollowTarget } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import {
  publishableSatellites,
  satelliteConfig,
} from './satellite-workers-production.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const script = fileURLToPath(
  new URL('./satellite-workers-production.mjs', import.meta.url)
);
const sha = 'b'.repeat(40);

test('external publishes its sealed production artifact behind /external', () => {
  const mounted = satelliteConfig('external', { mountedBases: ['/external'] });
  assert.equal(mounted.worker, 'tuturuuu-external');
  assert.equal(mounted.archive, 'native.tar.gz');
  assert.equal(mounted.artifact(sha), `external-native-${sha}-production`);
  assert.deepEqual(mounted.origins, ['https://tuturuuu.com/external']);
  assert.deepEqual(mounted.probes, ['']);
  assert.equal(mounted.restore.profile, false);
  assert.equal(mounted.restore.env(sha).EXTERNAL_SOURCE_SHA, sha);
  assert.equal(
    mounted.restore.env(sha).VITE_EXTERNAL_NATIVE_PROFILE,
    'production'
  );
  assert.deepEqual(mounted.handUploadedBaseline, {
    commit: 'a5d68f0eb60c5b0a068bd0e6aeb3fee58ac37e3c',
    versionId: 'cf550fbc-addf-4e6a-b90d-b848a4c9dac2',
    reason: mounted.handUploadedBaseline.reason,
  });
  assert.ok(mounted.handUploadedBaseline.reason.trim());
});

test('external has no verification origin until the gateway mounts /external', () => {
  assert.deepEqual(
    satelliteConfig('external', { mountedBases: [], env: {} }).origins,
    []
  );
});

test('a single-app plan refuses a satellite without a verification origin; an all round leaves it out', () => {
  const options = { mountedBases: ['/docs', '/sheets', '/slides'], env: {} };
  assert.throws(
    () => publishableSatellites(['external'], 'external', options),
    /No verification origin configured for unmounted external/
  );
  const all = publishableSatellites(
    ['docs-app', 'external', 'workspace'],
    'all',
    options
  );
  assert.deepEqual(all, ['docs-app', 'workspace']);
  assert.deepEqual(
    publishableSatellites(['external'], 'external', {
      ...options,
      mountedBases: ['/external'],
    }),
    ['external']
  );
});

function runUnmounted(t, mode) {
  if (committedMountBases(readCommittedConfig()).includes('/external')) {
    t.skip('the gateway mounts /external; the publisher has an origin');
    return null;
  }
  const runnerTemp = mkdtempSync(join(tmpdir(), 'satellite-external-'));
  t.after(() => rmSync(runnerTemp, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [script, mode], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      APP: 'external',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_SHA: sha,
      SOURCE_SHA: sha,
      INDEPENDENT_RELEASE: 'true',
      RUNNER_TEMP: runnerTemp,
      GITHUB_OUTPUT: join(runnerTemp, 'output'),
      CLOUDFLARE_ACCOUNT_ID: 'c'.repeat(32),
      CLOUDFLARE_API_TOKEN: 'synthetic-test-token',
      // Fails the run if anything reaches the network.
      HTTPS_PROXY: 'http://127.0.0.1:9',
      HTTP_PROXY: 'http://127.0.0.1:9',
    },
  });
  return { result, runnerTemp };
}

for (const mode of ['plan', 'publish']) {
  test(`an external ${mode} before /external is mounted refuses with no side effect`, (t) => {
    const run = runUnmounted(t, mode);
    if (!run) return;
    assert.notEqual(run.result.status, 0);
    assert.match(
      run.result.stderr,
      /No verification origin configured for unmounted external/
    );
    // Plan refuses before any build job, coordinator claim or output; publish
    // before the artifact read, the receipt and any upload.
    assert.deepEqual(readdirSync(run.runnerTemp), []);
  });
}

test('the driver releases external only through the satellite publisher', () => {
  const target = findMainFollowTarget('external');
  assert.equal(target?.autoDispatch, true);
  assert.equal(target?.workflow, 'satellite-workers-production.yaml');
  const read = (file) =>
    readFileSync(join(repoRoot, '.github/workflows', file), 'utf8');
  const publisher = read('satellite-workers-production.yaml');
  assert.match(publisher, /^ {2}build-external:$/m);
  assert.match(
    publisher,
    /uses: \.\/\.github\/workflows\/external-cloudflare\.yaml/
  );
  assert.doesNotMatch(publisher, /^ {2}(push|schedule|workflow_run):/m);
  // Without this ref a release tag builds no production artifact to publish.
  assert.ok(
    read('external-cloudflare.yaml').includes(
      "startsWith(github.ref, 'refs/tags/release/external/')"
    )
  );
});
