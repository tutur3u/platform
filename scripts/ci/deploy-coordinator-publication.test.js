const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const {
  claim,
  file,
  fixture,
  github,
  id,
  previous,
  providerFixture,
  ref,
  serving,
  sha,
  source,
} = require('./deploy-coordinator-publication-fixtures');

const workflow = readWorkflow(file);
const { validate, deploy } = workflow.jobs;
const inputs = { release: true, source_sha: sha };

test('self-publication requires a direct opt-in main dispatch', () => {
  const dispatch = workflow.on.workflow_dispatch.inputs;
  assert.equal(dispatch.release.type, 'boolean');
  assert.equal(dispatch.release.default, false);
  assert.equal(dispatch.source_sha.type, 'string');
  assert.equal(dispatch.source_sha.default, '');
  assert.deepEqual(deploy.needs, ['verify-main-reachability', 'validate']);
  const admits = (event = {}, args = {}, result = 'success', mode) =>
    evaluateExpression(deploy.if, {
      github: { ...github, ...event },
      inputs: { ...inputs, ...args },
      needs: {
        validate: { result },
        'verify-main-reachability': { result: 'success' },
      },
      vars: { DEPLOY_COORDINATOR_MODE: mode },
    });
  for (const mode of ['observe', 'enforce', undefined]) {
    assert.equal(admits({}, {}, 'success', mode), true);
  }
  for (const event_name of ['push', 'pull_request', 'workflow_call'])
    assert.equal(admits({ event_name }), false);
  for (const branch of ['production', 'topic'])
    assert.equal(admits({ ref: 'refs/heads/' + branch }), false);
  assert.equal(admits({ workflow_ref: 'another-caller' }), false);
  assert.equal(admits({}, { release: false }), false);
  for (const source_sha of ['', 'b'.repeat(40)])
    assert.equal(admits({}, { source_sha }), false);
  for (const status of ['cancelled', 'failure', 'skipped'])
    assert.equal(admits({}, {}, status), false);
});

test('release validation binds current main before the build', async () => {
  const { requireMainDispatchPin } =
    await import('./independent-release-ci.mjs');
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: github.event_name,
    GITHUB_REF: ref,
    GITHUB_SHA: sha,
  };
  const main = () => ({ ref, object: { sha } });
  requireMainDispatchPin(env, sha, main);
  for (const source of ['', sha.slice(0, 12), sha.toUpperCase()])
    assert.throws(() => requireMainDispatchPin(env, source, main));
  assert.throws(() =>
    requireMainDispatchPin(env, sha, () => ({
      ref,
      object: { sha: 'b'.repeat(40) },
    }))
  );
  assert.equal(validate.permissions.actions, 'read');
  const commands = validate.steps.map((s) => s.run ?? s.with?.command ?? '');
  const index = commands.indexOf(
    'node scripts/ci/control-worker-release.mjs admit deploy-coordinator'
  );
  const admit = validate.steps[index];
  const install = commands.findIndex((s) => s.includes('bun install'));
  assert.ok(index >= 0 && index < install);
  assert.equal(evaluateExpression(admit.if, { inputs }), true);
  assert.equal(evaluateExpression(admit.if, { inputs: {} }), false);
  assert.equal(admit['continue-on-error'], undefined);
  assert.equal(admit.env.GH_TOKEN, '${{ github.token }}');
  assert.equal(admit.env.REQUESTED_SHA, '${{ inputs.source_sha }}');
  assert.equal(admit.env.INDEPENDENT_RELEASE, '${{ inputs.release || false }}');
  const stage = commands.findIndex((s) =>
    s.includes('cf-build-output-tree.mjs seal apps/deploy-coordinator')
  );
  assert.ok(stage > index);
  const upload = validate.steps[stage + 1];
  assert.match(upload.uses, /^actions\/upload-artifact@/);
  assert.equal(upload.with['include-hidden-files'], true);
  assert.equal(
    upload.with.name,
    'deploy-coordinator-worker-${{ github.event.pull_request.head.sha || github.sha }}'
  );
});

test('self-publication checks rollback and serving source in order', () => {
  assert.equal(deploy.environment, 'deploy-coordinator-production');
  assert.deepEqual(deploy.concurrency, {
    group: 'deploy-coordinator-cloudflare-production-deploy',
    'cancel-in-progress': false,
    queue: 'max',
  });
  assert.equal(deploy.steps[0].with.ref, '${{ github.sha }}');
  const download = deploy.steps.findIndex((s) =>
    s.uses?.startsWith('actions/download-artifact@')
  );
  assert.ok(download > 0);
  const artifact = deploy.steps[download].with;
  assert.equal(artifact.name, 'deploy-coordinator-worker-${{ github.sha }}');
  assert.equal(artifact.path, 'apps/deploy-coordinator/.cloudflare/output');
  let last = download;
  for (const part of [
    'cf-build-output-tree.mjs verify apps/deploy-coordinator',
    'cf-worker-parity.mjs apps/deploy-coordinator',
    'cf-worker-settings.mjs before ',
    'control-worker-release.mjs before deploy-coordinator',
    'cf deploy --prebuilt --mode production --no-provision --message "$GITHUB_SHA"',
    'cf-worker-settings.mjs after ',
    'control-worker-release.mjs verify deploy-coordinator',
    'https://deploy.tuturuuu.com/health',
    'record-deployment-marker.ts',
  ]) {
    const index = deploy.steps.findIndex((s) => s.run?.includes(part));
    assert.ok(index > last, part);
    const step = deploy.steps[index];
    assert.equal(step.if, undefined, part);
    if (part !== 'record-deployment-marker.ts')
      assert.equal(step['continue-on-error'], undefined, part);
    if (part.startsWith('control-worker-release.mjs before')) {
      assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
      assert.equal(step.env.REQUESTED_SHA, '${{ inputs.source_sha }}');
      assert.equal(
        step.env.INDEPENDENT_RELEASE,
        '${{ inputs.release || false }}'
      );
    }
    last = index;
  }
  const evidence = deploy.steps.find(
    (s) => s.name === 'Retain settings and rollback evidence'
  );
  assert.equal(evidence.if, 'always()');
  assert.equal(evidence.with['if-no-files-found'], 'error');
});

const recovery = () =>
  import('../../apps/deploy-coordinator/scripts/publication-recovery.mjs');

test('only failed acceptance of an owned publication permits recovery', () => {
  const step = (id) => deploy.steps.find((s) => s.id === id);
  for (const kind of ['deployment', 'version']) {
    const key = `previous_${kind}_id`;
    assert.equal(workflow.on.workflow_dispatch.inputs[key].default, '');
    assert.equal(deploy.env[key.toUpperCase()], '${{ inputs.' + key + ' }}');
  }
  const ids = deploy.steps.map((s) => s.id).filter(Boolean);
  assert.deepEqual(ids, [
    'publish',
    'claim',
    'settings',
    'verify',
    'health',
    'restore',
    'restored_settings',
  ]);
  const publish = step('publish');
  assert.equal(publish.shell, 'bash');
  assert.match(
    publish.run,
    /--tag "dc-\$GITHUB_RUN_ID-\$GITHUB_RUN_ATTEMPT" 2>&1 \| node scripts\/publication-recovery.mjs receipt/u
  );
  const prepare = deploy.steps[deploy.steps.indexOf(publish) - 1];
  assert.match(prepare.run, /publication-recovery\.mjs prepare\s*$/u);
  assert.match(step('claim').run, /publication-recovery\.mjs claim$/u);
  assert.match(step('verify').run, /publication-recovery\.mjs verify\s*$/u);
  assert.match(step('restore').run, /publication-recovery\.mjs restore$/u);
  assert.equal(step('restore')['continue-on-error'], undefined);
  const predicate = step('restore').if;
  const allow = (changes, failed = true, cancelled = false) =>
    evaluateExpression(
      predicate
        .replaceAll('failure()', String(failed))
        .replaceAll('cancelled()', String(cancelled)),
      {
        steps: Object.fromEntries(
          ids.map((id) => [id, { outcome: changes[id] ?? 'success' }])
        ),
      }
    );
  assert.equal(allow({}), false);
  for (const id of ['settings', 'verify', 'health']) {
    const fault = { [id]: 'failure' };
    assert.equal(allow(fault), true);
    assert.equal(allow(fault, false), false);
    assert.equal(allow(fault, true, true), false);
    for (const prior of ['publish', 'claim'])
      for (const status of ['failure', 'skipped', 'cancelled'])
        assert.equal(allow({ ...fault, [prior]: status }), false);
  }
  for (const step of deploy.steps.filter((s) => s.run?.includes('restored'))) {
    assert.equal(
      step.if,
      "failure() && !cancelled() && steps.restore.outcome == 'success'"
    );
  }
  assert.match(
    step('restored_settings').run,
    /cf-worker-settings\.mjs restored /u
  );
  assert.ok(deploy.steps.some((s) => s.run?.includes('restored-health')));
});

test('only a fresh fully pinned attempt with one CLI receipt qualifies', async () => {
  const { pin, run } = await recovery();
  const { env, before } = fixture();
  const plan = pin(env, before);
  for (const patch of [
    { PREVIOUS_DEPLOYMENT_ID: '' },
    { PREVIOUS_DEPLOYMENT_ID: id('5') },
    { PREVIOUS_VERSION_ID: '' },
    { PREVIOUS_VERSION_ID: id('5') },
    { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_REF: 'refs/heads/production' },
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_REPOSITORY: 'another/repository' },
    { GITHUB_WORKFLOW_REF: 'other-workflow' },
    { GITHUB_SHA: sha.slice(0, 12) },
    { GITHUB_RUN_ID: '0' },
    { CLOUDFLARE_ACCOUNT_ID: 'other' },
  ])
    assert.throws(() => pin({ ...env, ...patch }, before));
  assert.throws(() => pin(env, { ...before, stage: 'previous' }));
  for (const patch of [
    { accountId: 'other' },
    { worker: 'other' },
    { rollback: [serving(previous), serving(claim)] },
    {
      rollback: [
        {
          id: previous.deployment,
          versions: [...serving(previous).versions, ...serving(claim).versions],
        },
      ],
    },
    {
      rollback: [
        {
          id: previous.deployment,
          versions: [{ version_id: previous.version, percentage: 90 }],
        },
      ],
    },
  ])
    assert.throws(() => pin(env, { ...before, ...patch }));
  const read = (key) => ({ before, baseline: { plan, source } })[key];
  const line = `Version ID: ${claim.version}\n`;
  const receive = (raw) =>
    run(
      'receipt',
      env,
      read,
      (key, value) => value,
      () => raw
    );
  assert.deepEqual(await receive(line), { version: claim.version });
  assert.deepEqual(await receive('│  Current ' + line), {
    version: claim.version,
  });
  for (const raw of ['', line + line, `Version ID: ${previous.version}`])
    await assert.rejects(receive(raw));
});

test('ownership requires the receipt version and both exact version records before a write', async () => {
  const { owned, pin, restore } = await recovery();
  const f = providerFixture();
  const plan = pin(f.env, f.before);
  let calls = 0;
  await assert.rejects(
    owned(plan, previous.version, async () => {
      calls++;
      throw new Error('unexpected read');
    })
  );
  assert.equal(calls, 0);
  f.history[0].versions[0].version_id = id('7');
  await assert.rejects(owned(plan, claim.version, f.io.request));
  for (const [version, key] of [
    [claim.version, 'id'],
    [previous.version, 'id'],
    [previous.version, 'source'],
  ]) {
    const fixture = providerFixture();
    const { request } = fixture.io;
    fixture.io.request = async (path, body) => {
      const data = await request(path, body);
      if (path === 'versions/' + version) {
        if (key === 'id') data.result.id = id('8');
        else data.result.annotations['workers/message'] = sha;
      }
      return data;
    };
    await assert.rejects(restore(plan, claim, source, fixture.io));
    assert.equal(fixture.writes.length, 0);
  }
});

test('restore rejects a reused deployment ID even when the readback matches it', async () => {
  const { pin, restore } = await recovery();
  for (const deployment of [previous.deployment, claim.deployment]) {
    const f = providerFixture();
    const { request, read } = f.io;
    f.io.request = async (path, body) => {
      const data = await request(path, body);
      if (body) data.result.id = deployment;
      return data;
    };
    f.io.read = async () => ({ ...(await read()), deployment });
    await assert.rejects(restore(pin(f.env, f.before), claim, source, f.io));
    assert.equal(f.writes.length, 1);
    assert.equal(f.records['restore-verified'], undefined);
  }
});

test('deployment drift, split, intervening write and wrong attempt stop before POST', async () => {
  const { pin, restore } = await recovery();
  for (const mutate of [
    (f) => (f.history[0].id = id('8')),
    (f) => (f.history[0].versions[0].version_id = id('8')),
    (f) => (f.history[0].versions[0].percentage = 90),
    (f) => f.history[0].versions.push(...f.history[1].versions),
    (f) => f.history.pop(),
    (f) => f.history.push(serving(claim)),
    (f) => f.history.push(serving({ ...claim, version: id('8') })),
    (f) => f.history.push(serving({ ...claim, deployment: id('8') })),
    (f) => (f.history[1].id = id('8')),
    (f) => (f.annotations['workers/tag'] = 'dc-122-1'),
    (f) => (f.annotations['workers/message'] = source),
  ]) {
    const f = providerFixture();
    mutate(f);
    await assert.rejects(restore(pin(f.env, f.before), claim, source, f.io));
    assert.equal(f.writes.length, 0);
  }
});

test('restore only the previous version once and require exact readback', async () => {
  const { pin, restore } = await recovery();
  for (const fault of [
    'none',
    'lost',
    'version',
    'source',
    'deployment',
    'message',
  ]) {
    const f = providerFixture();
    const { request, read } = f.io;
    if (fault === 'lost') {
      f.io.request = async (...args) => {
        const response = await request(...args);
        if (args[1]) throw new Error('response lost');
        return response;
      };
    } else if (fault !== 'none') {
      f.io.read = async () => ({ ...(await read()), [fault]: id('8') });
    }
    const attempt = restore(pin(f.env, f.before), claim, source, f.io);
    if (fault === 'none') {
      await attempt;
      assert.deepEqual(f.records['restore-verified'], await read());
    } else await assert.rejects(attempt);
    assert.deepEqual(f.writes, [
      {
        path: 'deployments',
        body: {
          strategy: 'percentage',
          versions: serving(previous).versions,
          annotations: { 'workers/message': 'restore dc-123-1' },
        },
      },
    ]);
  }
});

test('public health requires 200 and ok=true including reconciliation', async () => {
  const { health } = await recovery();
  for (const good of [true, false]) {
    let count = 0;
    const result = await health(
      async (url, init) => {
        assert.equal(url, 'https://deploy.tuturuuu.com/health');
        assert.equal(init.redirect, 'error');
        assert.equal(init.headers, undefined);
        count++;
        if (count === 1) return Response.json({ ok: true }, { status: 503 });
        if (count === 2) return new Response('bad');
        return Response.json({ ok: good && count === 7 });
      },
      async () => {}
    );
    assert.equal(count, 7);
    assert.equal(result, good);
  }
});

const manual = () =>
  import('../../apps/deploy-coordinator/scripts/manual-recovery.mjs');

test('emergency dispatch uses the publish lock and excludes publishing', () => {
  const { recover } = workflow.jobs;
  assert.equal(recover.environment, deploy.environment);
  assert.deepEqual(recover.concurrency, deploy.concurrency);
  assert.deepEqual(recover.permissions, { actions: 'read', contents: 'read' });
  assert.equal(recover.steps[0].with.ref, '${{ github.sha }}');
  assert.equal(recover.steps[0].with['persist-credentials'], false);
  assert.equal(recover.steps.at(-1).if, 'always()');
  assert.equal(recover.steps.at(-3).id, 'reserved');
  assert.equal(recover.steps.at(-3).with['if-no-files-found'], 'error');
  assert.deepEqual(
    recover.steps.filter((s) => s.run).map((s) => s.run),
    ['prepare', 'restore'].map(
      (mode) =>
        `node apps/deploy-coordinator/scripts/manual-recovery.mjs ${mode}`
    )
  );
  const args = {
    release: false,
    source_sha: '',
    recovery: 'RB-3',
    release_run_id: '123',
    previous_deployment_id: previous.deployment,
    previous_version_id: previous.version,
    expected_live_deployment: claim.deployment,
    expected_live_version: claim.version,
    settings_digest: 'sha256:' + 'd'.repeat(64),
  };
  const admits = (
    change = {},
    event = {},
    job = recover,
    gate = { result: 'skipped' }
  ) =>
    evaluateExpression(job.if, {
      github: { ...github, ...event },
      inputs: { ...args, ...change },
      needs: {
        validate: { result: 'success' },
        'affected-gate': gate,
        'verify-main-reachability': { result: 'success' },
      },
    });
  for (const reason of ['RB-3', 'RB-4', 'unconfirmed'])
    assert.equal(admits({ recovery: reason }), true);
  assert.deepEqual(recover.needs, [
    'verify-main-reachability',
    'affected-gate',
  ]);
  for (const result of ['failure', 'cancelled'])
    assert.equal(
      admits({}, {}, recover, { result, outputs: { run: 'true' } }),
      false
    );
  for (const run of ['true', 'false'])
    assert.equal(
      admits({}, {}, recover, { result: 'success', outputs: { run } }),
      run === 'true'
    );
  assert.equal(admits({ recovery: 'other' }), false);
  assert.equal(admits({ source_sha: sha }), false);
  assert.equal(admits({ release: true }), false);
  assert.equal(admits(inputs), false);
  assert.equal(admits(inputs, {}, deploy), false);
  for (const [key, value] of Object.entries(args)) {
    if (value) assert.equal(admits({ [key]: '' }), false);
  }
  for (const event of [
    { event_name: 'push' },
    { event_name: 'workflow_call' },
    { ref: 'refs/heads/production' },
    { workflow_ref: 'another-workflow' },
  ])
    assert.equal(admits({}, event), false);
});

async function original(reason = 'RB-3', failure = 'publish') {
  const { env, before } = fixture();
  const { pin } = await recovery();
  const files = {
    before,
    baseline: { plan: pin(env, before), source },
    receipt: { version: claim.version },
    claim: { ...claim },
    after: { ...before, rollback: [serving(claim)] },
    health: { ok: true },
  };
  env.RELEASE_RUN_ID = env.GITHUB_RUN_ID;
  env.GITHUB_RUN_ID = '456';
  env.RECOVERY_REASON = reason;
  env.LIVE_DEPLOYMENT = claim.deployment;
  env.LIVE_VERSION = claim.version;
  env.SETTINGS_DIGEST = 'sha256:' + 'd'.repeat(64);
  const failed = reason === 'unconfirmed';
  const run = {
    id: 123,
    repository: { full_name: 'tutur3u/platform' },
    head_repository: { full_name: 'tutur3u/platform' },
    head_branch: 'main',
    head_sha: sha,
    event: 'workflow_dispatch',
    path: '.github/workflows/' + file,
    run_attempt: 1,
    status: 'completed',
    conclusion: failed ? 'failure' : 'success',
  };
  const steps = deploy.steps
    .filter((s) => s.name)
    .map(({ name, id }) => ({
      name,
      conclusion: id === 'restore' ? 'skipped' : 'success',
    }));
  const job = {
    name: 'deploy',
    run_id: run.id,
    status: run.status,
    conclusion: run.conclusion,
    steps,
  };
  const step = (id) =>
    steps.find((s) => s.name === deploy.steps.find((v) => v.id === id).name);
  if (failed) {
    step(failure).conclusion = 'failure';
    if (failure === 'publish') {
      step('claim').conclusion = 'skipped';
      delete files.receipt;
    }
    delete files.claim;
    delete files.after;
    delete files.health;
  }
  return { env, run, job, files, step };
}

test('manual recovery requires original evidence and fresh provider ownership', async () => {
  const { releaseEvidence } = await manual();
  const { restore } = await recovery();
  for (const [reason, fault] of [
    ['RB-3'],
    ['RB-4'],
    ['unconfirmed', 'publish'],
    ['unconfirmed', 'claim'],
  ]) {
    const { env, run, job, files } = await original(reason, fault);
    const result = releaseEvidence(env, run, [job], files);
    assert.deepEqual(result.plan.previous, previous);
    assert.equal(result.plan.tag, 'dc-123-1');
    assert.deepEqual(result.claim, claim);
    const f = providerFixture();
    await restore(result.plan, result.claim, result.source, f.io);
    assert.equal(f.writes.length, 1);
    const drift = providerFixture();
    drift.history[0].id = id('9');
    await assert.rejects(
      restore(result.plan, result.claim, result.source, drift.io)
    );
    assert.equal(drift.writes.length, 0);
  }
});

test('refuse original-run drift, fallback conflicts and evidence of any restore', async () => {
  const { releaseEvidence } = await manual();
  for (const change of [
    (f) => (f.env.GITHUB_RUN_ATTEMPT = '2'),
    (f) => (f.env.GITHUB_RUN_ID = f.env.RELEASE_RUN_ID),
    (f) => (f.run.repository.full_name = 'wrong'),
    (f) => (f.run.head_repository.full_name = 'wrong'),
    (f) => (f.run.head_branch = 'production'),
    (f) => (f.run.conclusion = 'failure'),
    (f) => (f.job.run_id += 1),
    (f) => (f.job.status = 'in_progress'),
    (f) => (f.job.conclusion = 'failure'),
    (f) => f.job.steps.push(f.step('restore')),
    (f) => (f.env.RECOVERY_REASON = 'other'),
    (f) => (f.step('publish').conclusion = 'failure'),
    (f) => (f.step('claim').conclusion = 'failure'),
    (f) => (f.files.health.ok = false),
    (f) => (f.files.after.rollback = [serving(previous)]),
    (f) => {
      f.env.PREVIOUS_DEPLOYMENT_ID = claim.deployment;
      f.files.before.rollback[0].id = claim.deployment;
      f.files.baseline.plan.previous.deployment = claim.deployment;
    },
    (f) => {
      f.env.PREVIOUS_VERSION_ID = claim.version;
      f.files.before.rollback[0].versions[0].version_id = claim.version;
      f.files.baseline.plan.previous.version = claim.version;
    },
    (f) => (f.env.LIVE_VERSION = id('8')),
    (f) => (f.env.LIVE_DEPLOYMENT = id('8')),
    (f) => (f.env.PREVIOUS_VERSION_ID = id('8')),
    (f) => (f.env.PREVIOUS_DEPLOYMENT_ID = id('8')),
    (f) => (f.run.status = 'in_progress'),
    (f) => (f.run.event = 'push'),
    (f) => (f.run.path = 'wrong'),
    (f) => (f.run.head_sha = source),
    (f) => (f.run.run_attempt = 2),
    (f) => (f.env.RELEASE_RUN_ID = '999'),
    (f) => (f.files.baseline.plan.tag = 'dc-456-1'),
    (f) => (f.files.receipt.version = id('7')),
    (f) => (f.files.after.settingsHash = 'changed'),
    (f) => (f.files.claim.deployment = id('8')),
    (f) => (f.files['restore-started'] = {}),
    (f) => (f.step('restore').conclusion = 'failure'),
  ]) {
    const f = await original();
    change(f);
    assert.throws(() => releaseEvidence(f.env, f.run, [f.job], f.files));
  }
  const success = await original();
  assert.throws(() =>
    releaseEvidence(
      success.env,
      success.run,
      [success.job, success.job],
      success.files
    )
  );
  const f = await original('unconfirmed');
  f.step('claim').conclusion = 'success';
  assert.throws(() => releaseEvidence(f.env, f.run, [f.job], f.files));
  f.step('claim').conclusion = 'skipped';
  f.files.receipt = { version: id('8') };
  assert.throws(() => releaseEvidence(f.env, f.run, [f.job], f.files));
});

test('pin the settings digest and refuse previous or competing intents', async () => {
  const { verifyArchive, reservation } = await manual();
  const { env } = await original();
  const zip = Buffer.from('saved');
  const hash = require('node:crypto').createHash('sha256').update(zip);
  env.SETTINGS_DIGEST = 'sha256:' + hash.digest('hex');
  const artifact = {
    id: 81,
    name: 'deploy-coordinator-settings-' + sha,
    expired: false,
    size_in_bytes: zip.length,
    digest: env.SETTINGS_DIGEST,
  };
  const one = { total_count: 1, artifacts: [artifact] };
  assert.equal(
    verifyArchive(env, one, () => zip),
    zip
  );
  assert.throws(() => verifyArchive(env, one, () => Buffer.from('drift')));
  assert.throws(() =>
    verifyArchive(
      { ...env, SETTINGS_DIGEST: 'sha256:' + '0'.repeat(64) },
      one,
      () => zip
    )
  );
  assert.throws(() =>
    verifyArchive(
      env,
      { ...one, artifacts: [{ ...artifact, name: 'wrong' }] },
      () => zip
    )
  );
  artifact.expired = true;
  assert.throws(() => verifyArchive(env, one, () => zip));
  reservation(env, { total_count: 0, artifacts: [] }, false);
  assert.throws(() => reservation(env, one, false));
  artifact.expired = false;
  artifact.name = 'deploy-coordinator-intent-123';
  env.RESERVATION_ID = '81';
  reservation(env, one, true);
  for (const listing of [
    { total_count: 0, artifacts: [] },
    { total_count: 2, artifacts: [artifact, { ...artifact, id: 82 }] },
    { ...one, total_count: 2 },
    { ...one, artifacts: [artifact, { ...artifact, id: 82 }] },
    { ...one, artifacts: [{ ...artifact, expired: true }] },
    { ...one, artifacts: [{ ...artifact, name: 'wrong' }] },
  ])
    assert.throws(() => reservation(env, listing, true));
  env.RESERVATION_ID = '82';
  assert.throws(() => reservation(env, one, true));
});
