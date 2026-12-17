// Playground publishes through the satellite publisher behind the /playground
// apex mount. Until the gateway mounts it, every Playground publish refuses
// before any build, claim or upload.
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
import {
  admittedSource,
  publishableSatellites,
  satelliteConfig,
} from './satellite-workers-production.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const script = fileURLToPath(
  new URL('./satellite-workers-production.mjs', import.meta.url)
);
const sha = 'b'.repeat(40);

test('playground publishes its qualified production artifact behind /playground', () => {
  const mounted = satelliteConfig('playground', {
    mountedBases: ['/playground'],
  });
  assert.equal(mounted.worker, 'tuturuuu-playground');
  assert.equal(mounted.archive, 'native.tar.gz');
  assert.equal(mounted.artifact(sha), `playground-native-${sha}-production`);
  assert.deepEqual(mounted.origins, ['https://tuturuuu.com/playground']);
  assert.deepEqual(mounted.probes, ['']);
  // The signed-out mount root answers 401, not the serving build's page.
  assert.deepEqual(mounted.expectedProbes, { '': { status: 401 } });
  assert.equal(mounted.restore.profile, false);
  assert.equal(
    mounted.restore.script,
    'scripts/ci/playground-native-artifact.py'
  );
  assert.equal(mounted.restore.env(sha).PLAYGROUND_SOURCE_SHA, sha);
  assert.equal(
    mounted.restore.env(sha).VITE_PLAYGROUND_NATIVE_PROFILE,
    'production'
  );
  // The serving build reports its main commit, so no baseline is pinned.
  assert.equal(mounted.handUploadedBaseline, undefined);
});

test('playground has no verification origin until the gateway mounts /playground', () => {
  assert.deepEqual(
    satelliteConfig('playground', { mountedBases: [], env: {} }).origins,
    []
  );
  const options = { mountedBases: ['/docs'], env: {} };
  assert.throws(
    () => publishableSatellites(['playground'], 'playground', options),
    /No verification origin configured for unmounted playground/
  );
  assert.deepEqual(
    publishableSatellites(['docs-app', 'playground'], 'all', options),
    ['docs-app']
  );
});

function runUnmounted(t, mode) {
  if (committedMountBases(readCommittedConfig()).includes('/playground')) {
    t.skip('the gateway mounts /playground; the publisher has an origin');
    return null;
  }
  const runnerTemp = mkdtempSync(join(tmpdir(), 'satellite-playground-'));
  t.after(() => rmSync(runnerTemp, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [script, mode], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      APP: 'playground',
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
  test(`a playground ${mode} before /playground is mounted refuses with no side effect`, (t) => {
    const run = runUnmounted(t, mode);
    if (!run) return;
    assert.notEqual(run.result.status, 0);
    assert.match(
      run.result.stderr,
      /No verification origin configured for unmounted playground/
    );
    assert.deepEqual(readdirSync(run.runnerTemp), []);
  });
}

test('only a manual satellite dispatch reaches playground', () => {
  const targets = readFileSync(
    join(repoRoot, 'apps/deploy-coordinator/src/main-follow-targets.ts'),
    'utf8'
  );
  assert.doesNotMatch(targets, /'playground'/);
  const workflow = readFileSync(
    join(repoRoot, '.github/workflows/satellite-workers-production.yaml'),
    'utf8'
  );
  assert.match(workflow, /^ {2}build-playground:$/m);
  assert.match(
    workflow,
    /uses: \.\/\.github\/workflows\/playground-cloudflare\.yaml/
  );
  assert.match(workflow, /^ {8}build-playground,$/m);
  assert.doesNotMatch(workflow, /^ {2}(push|schedule|workflow_run):/m);
});

test('Playground refuses preview origins and never joins all even when mounted', () => {
  const env = {
    SATELLITE_PROBE_ORIGIN: 'https://tuturuuu-playground.example.workers.dev',
    SATELLITE_WORKERS_DEV_SUBDOMAIN: 'example',
  };
  for (const origin of [env.SATELLITE_PROBE_ORIGIN, '']) {
    assert.deepEqual(
      satelliteConfig('playground', {
        mountedBases: [],
        env: { ...env, SATELLITE_PROBE_ORIGIN: origin },
      }).origins,
      []
    );
  }
  assert.deepEqual(
    publishableSatellites(['playground', 'docs-app'], 'all', {
      mountedBases: ['/playground', '/docs'],
    }),
    ['docs-app']
  );
});

test('only the Playground publish step receives dedicated QA inputs', () => {
  const workflow = readFileSync(
    join(repoRoot, '.github/workflows/satellite-workers-production.yaml'),
    'utf8'
  );
  const step = workflow
    .split('- name: Publish and verify')[1]
    .split('run: node scripts/ci/satellite-workers-production.mjs publish')[0];
  for (const key of [
    'PLAYGROUND_QA_STAFF_COOKIE',
    'PLAYGROUND_QA_NONSTAFF_COOKIE',
    'PLAYGROUND_GATEWAY_VERSION',
    'PLAYGROUND_BASELINE_VERSION',
    'PLAYGROUND_SOURCE_SHA',
  ]) {
    assert.ok(step.includes(key));
    assert.equal(workflow.split(key).length, 3);
    assert.ok(
      step
        .split('\n')
        .find((line) => line.includes(key))
        .includes("matrix.app == 'playground' &&")
    );
  }
});

test('Playground accepts only the exact main release dispatch', () => {
  const pin = {
    APP: 'playground',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: sha,
    INDEPENDENT_RELEASE: 'true',
    SOURCE_SHA: sha,
  };
  assert.equal(admittedSource(pin), sha);
  assert.throws(
    () =>
      admittedSource({
        ...pin,
        GITHUB_REF: 'refs/tags/release/playground/' + sha.slice(0, 12),
      }),
    /Playground/
  );
  assert.throws(
    () =>
      admittedSource({
        ...pin,
        GITHUB_REF: 'refs/heads/production',
        INDEPENDENT_RELEASE: 'false',
        EXPECTED_SHA: sha,
        SOURCE_SHA: '',
      }),
    /Playground/
  );
});
