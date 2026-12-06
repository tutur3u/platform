import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import {
  newId,
  oldId,
  setup,
  sha,
} from './wave1-native-production-test-helper.mjs';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper');
const workflow = readWorkflow('wave1-native-production.yaml');
const projection = workflow.jobs.publish.steps.find(
  (step) => step.id === 'publication_receipt'
);
const artifact = workflow.jobs.publish.steps.filter((step) =>
  step.with?.path?.endsWith('-production-publication.json')
);

const rollbackDeployment = '7c3e2af1-5b9a-45b7-8c66-ffd549542389';
const resourceId = 'd100ca2318d74ad18ecb450cf166c1bb';
const opaqueField = 'opaque_provider_readback';
const opaqueValue = 'untrusted-provider-fixture';

/** Reads the receipt through one descriptor after checking its mode on it. */
function readPrivateFile(path) {
  const fd = openSync(path, 'r');
  try {
    assert.equal(fstatSync(fd).mode & 0o777, 0o600);
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

function project(p) {
  const output = join(p.env.RUNNER_TEMP, 'projection-output');
  writeFileSync(output, '');
  const command = spawnSync('bash', ['-c', projection.run], {
    env: {
      PATH: process.env.PATH,
      APP: 'calendar',
      SOURCE_SHA: sha,
      RUNNER_TEMP: p.env.RUNNER_TEMP,
      GITHUB_RUN_ID: p.env.GITHUB_RUN_ID,
      GITHUB_RUN_ATTEMPT: p.env.GITHUB_RUN_ATTEMPT,
      GITHUB_OUTPUT: output,
    },
    encoding: 'utf8',
  });
  return { command, output: readFileSync(output, 'utf8') };
}

test('the workflow uploads only the projected receipt after a successful export, even after an earlier failure', () => {
  assert.equal(projection.if, 'always()');
  assert.equal(projection.env, undefined);
  assert.equal(artifact.length, 1);
  const [upload] = artifact;
  assert.ok(
    workflow.jobs.publish.steps.indexOf(projection) <
      workflow.jobs.publish.steps.indexOf(upload)
  );
  assert.match(
    upload.if,
    /^always\(\).*publication_receipt\.outputs\.available == 'true'.*publication_receipt\.outcome == 'success'$/u
  );
  assert.equal(
    upload.with.path,
    '${{ runner.temp }}/wave1-publication-evidence/${{ inputs.app }}-production-publication.json'
  );
  assert.equal(
    upload.with.name,
    'wave1-${{ inputs.app }}-production-publication-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}'
  );
});

for (const lateFailure of [true, false]) {
  const outcome = lateFailure
    ? 'late preflight failure'
    : 'accepted publication';
  test(`the uploaded receipt excludes rollback IDs, provider resource IDs and raw fields after a ${outcome}`, async (t) => {
    const p = setup(t);
    p.state.deploymentId = rollbackDeployment;
    const readEnv = { ...p.env };
    delete readEnv.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
    const uploadEnv = { ...p.env };
    delete uploadEnv.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN;
    delete uploadEnv.GITHUB_TOKEN;
    let subdomainReads = 0;
    const fetcher = async (url, options) => {
      const response = await p.fetcher(url, options);
      if (!url.endsWith('/subdomain')) return response;
      const { result } = await response.json();
      subdomainReads++;
      return Response.json({
        success: true,
        result: {
          ...result,
          resource_id: resourceId,
          [opaqueField]:
            lateFailure && subdomainReads === 2 ? 'drift' : opaqueValue,
        },
      });
    };
    const preflight = p.run({
      argv: ['calendar', sha, 'preflight'],
      env: readEnv,
      fetcher,
    });
    if (lateFailure) {
      t.mock.method(console, 'error', () => {});
      await assert.rejects(
        preflight,
        /Serving topology changed before upload/u
      );
      assert.equal(p.state.writes, 0);
      assert.equal(subdomainReads, 2);
    } else {
      await preflight;
      await p.run({
        argv: ['calendar', sha, 'upload'],
        env: uploadEnv,
        fetcher,
      });
      const result = await p.run({
        argv: ['calendar', sha, 'verify'],
        env: readEnv,
        fetcher,
      });
      assert.equal(result.state, 'accepted-private');
      assert.equal(p.state.writes, 1);
    }

    const local = JSON.parse(
      readFileSync(
        join(p.env.RUNNER_TEMP, 'calendar-production-publication.json'),
        'utf8'
      )
    );
    assert.equal(local.rollback.id, rollbackDeployment);
    assert.equal(local.rollback.versions[0].version_id, oldId);
    assert.equal(local.topology.serving.resource_id, resourceId);
    assert.equal(local.topology.serving[opaqueField], opaqueValue);
    if (!lateFailure) assert.equal(local.versionId, newId);

    const { command, output } = project(p);
    assert.equal(command.status, 0, command.stderr);
    assert.equal(output, 'available=true\n');
    const path = artifact[0].with.path
      .replace('${{ runner.temp }}', p.env.RUNNER_TEMP)
      .replace('${{ inputs.app }}', 'calendar');
    const bytes = readPrivateFile(path);
    for (const raw of [
      oldId,
      newId,
      rollbackDeployment,
      resourceId,
      opaqueField,
      opaqueValue,
    ])
      assert.ok(
        !bytes.includes(raw),
        `uploaded receipt retained fixture field or value: ${raw}`
      );
    const projected = JSON.parse(bytes);
    assert.deepEqual(projected, {
      schema: 2,
      state: lateFailure ? 'preflight' : 'accepted-private',
      app: 'calendar',
      worker: 'tuturuuu-calendar',
      sha,
      runId: p.env.GITHUB_RUN_ID,
      runAttempt: p.env.GITHUB_RUN_ATTEMPT,
      ...(lateFailure
        ? {}
        : {
            digest: p.digest,
            versionFingerprint: projected.versionFingerprint,
          }),
    });
    if (!lateFailure)
      assert.match(projected.versionFingerprint, /^[a-f0-9]{64}$/u);
  });
}

test('the exporter skips a missing local receipt and fails closed on a malformed one without logging its content', (t) => {
  const p = setup(t);
  const absent = project(p);
  assert.equal(absent.command.status, 0, absent.command.stderr);
  assert.equal(absent.output, '');

  writeFileSync(
    join(p.env.RUNNER_TEMP, 'calendar-production-publication.json'),
    opaqueValue
  );
  const malformed = project(p);
  assert.equal(malformed.command.status, 1);
  assert.equal(
    malformed.command.stderr.trim(),
    'Failed to prepare minimized Wave-1 publication receipt'
  );
  assert.equal(malformed.output, '');
  assert.equal(
    existsSync(join(p.env.RUNNER_TEMP, 'wave1-publication-evidence')),
    false
  );
});
