import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cfPrebuiltArgs } from './cf-build-output-publisher.mjs';
import { cfCommand } from './void-cf-publisher.mjs';
import {
  wave1GuardedUpload,
  wave1ReleaseRef,
} from './wave1-independent-publication.mjs';

const sha = 'a'.repeat(40);
const dispatch = {
  WAVE1_INDEPENDENT_RELEASE: 'true',
  WAVE1_REQUESTED_SHA: sha,
  GITHUB_SHA: sha,
  GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_WORKFLOW_REF:
    'tutur3u/platform/.github/workflows/wave1-native-production.yaml@refs/heads/main',
  DEPLOY_COORDINATOR_MODE: 'enforce',
};

test('wave-one independent publication requires its protected exact dispatch', () => {
  assert.equal(wave1ReleaseRef(dispatch, sha), 'refs/heads/main');
  assert.equal(wave1ReleaseRef({}, sha), 'refs/heads/production');
  for (const change of [
    { GITHUB_SHA: 'b'.repeat(40) },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REPOSITORY: 'another/repo' },
    { DEPLOY_COORDINATOR_MODE: 'observe' },
  ])
    assert.throws(() => wave1ReleaseRef({ ...dispatch, ...change }, sha));
});

test('Wave 1 checks the pin at the real cf version POST', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'wave1-upload-pin-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const output = join(cwd, '.cloudflare/output/v1');
  const dir = join(output, 'workers/default');
  const name = 'tuturuuu-calendar';
  mkdirSync(join(dir, 'bundle'), { recursive: true });
  writeFileSync(join(dir, 'bundle/index.js'), 'export default {};');
  writeFileSync(
    join(output, 'config.json'),
    JSON.stringify({
      buildContext: { mode: 'production', isPreview: false },
    })
  );
  writeFileSync(
    join(dir, 'worker.config.json'),
    JSON.stringify({
      name,
      compatibilityDate: '2026-01-01',
      env: {},
      manifest: {
        type: 'complete',
        mainModule: 'index.js',
        modules: { 'index.js': { type: 'esm' } },
      },
    })
  );
  const [command, prefix] = cfCommand({});
  const args = cfPrebuiltArgs({
    traffic: 'version-only',
    sha,
    digest: 'fixture',
    workerName: name,
  }).slice(3);
  let pinChecks = 0;
  let reads = 0;
  const upload = wave1GuardedUpload({
    env: process.env,
    token: 'fixture',
    profile: { accountId: 'a'.repeat(32), name },
    verifyDeployment: async () => {},
    revalidate() {
      pinChecks += 1;
      assert.equal(reads, 0, 'Main advanced after the service read');
    },
    provider: async (url, { method }) => {
      assert.equal(method, 'GET');
      assert.ok(url.pathname.endsWith(`/workers/services/${name}`));
      reads += 1;
      return Response.json({
        success: true,
        result: {
          id: name,
          default_environment: {
            environment: 'production',
            script: { id: name },
          },
        },
      });
    },
  });
  await assert.rejects(
    () => upload(command, [...prefix, ...args], cwd),
    /refused the request/u
  );
  assert.equal(reads, 1);
  assert.equal(pinChecks, 1);
});
