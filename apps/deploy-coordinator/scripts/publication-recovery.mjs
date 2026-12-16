// Protected deploy job only. A failed or unreadable write is never retried.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { currentDeployment } from '../../../scripts/ci/cf-worker-current-deployment.mjs';
import { parseCfVersionId } from '../../../scripts/ci/cf-publication-command.mjs';
import { currentVersion } from '../../../scripts/ci/control-worker-release.mjs';
import { parseReleaseTagRef } from '../../../scripts/ci/independent-release-ci.mjs';

const APP = 'deploy-coordinator';
const WORKER = 'tuturuuu-deploy-coordinator';
const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const ROOT = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${WORKER}`;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const SHA = /^[0-9a-f]{40}$/u;
const HEALTH = 'https://deploy.tuturuuu.com/health';

function uuid(value) {
  assert.match(value, UUID);
  return value;
}

function single(entry) {
  assert.ok(Array.isArray(entry.versions));
  assert.equal(entry.versions.length, 1);
  const [target] = entry.versions;
  assert.equal(target.percentage, 100);
  return { deployment: uuid(entry.id), version: uuid(target.version_id) };
}

function same(entry, target) {
  assert.deepEqual(single(entry), {
    deployment: target.deployment,
    version: target.version,
  });
}

export function pin(env, before) {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  const tag = parseReleaseTagRef(env.GITHUB_REF);
  assert.ok(
    env.GITHUB_REF === 'refs/heads/main' || (tag !== null && tag.scope === APP),
    'Coordinator publication requires refs/heads/main or refs/tags/release/deploy-coordinator/<sha12>'
  );
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    `tutur3u/platform/.github/workflows/deploy-coordinator-cloudflare.yaml@${env.GITHUB_REF}`
  );
  assert.match(env.GITHUB_SHA, SHA);
  if (tag) {
    assert.ok(
      env.GITHUB_SHA.startsWith(tag.sha12),
      'Release tag SHA prefix differs from GITHUB_SHA'
    );
  }
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d{0,19}$/u);
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, ACCOUNT);
  assert.equal(before.accountId, ACCOUNT);
  assert.equal(before.worker, WORKER);
  // A settings migration cannot be undone by a traffic-only rollback.
  assert.equal(before.stage, 'target');
  assert.equal(before.rollback.length, 1);
  const previous = single(before.rollback[0]);
  assert.equal(previous.deployment, env.PREVIOUS_DEPLOYMENT_ID);
  assert.equal(previous.version, env.PREVIOUS_VERSION_ID);
  return {
    previous,
    sha: env.GITHUB_SHA,
    tag: `dc-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`,
  };
}

export function provider(env) {
  assert.ok(env.CLOUDFLARE_API_TOKEN);
  return async (path, body) => {
    const response = await fetch(`${ROOT}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    assert.ok(response.ok);
    const data = await response.json();
    assert.equal(data.success, true);
    return data;
  };
}

// Check immutable version metadata first. Read current traffic last to
// minimize the unavoidably non-atomic interval before the deployment POST.
export async function owned(plan, version, request, sleep) {
  uuid(version);
  assert.notEqual(version, plan.previous.version);
  const { result } = await request(`versions/${version}`);
  assert.equal(result.id, version);
  assert.equal(result.annotations['workers/message'], plan.sha);
  assert.equal(result.annotations['workers/tag'], plan.tag);
  for (let i = 0; ; i++) {
    const page = await request('deployments');
    await currentDeployment(() => page, 'deployments');
    const [active, predecessor] = page.result.deployments;
    const current = single(active);
    if (sleep && current.deployment === plan.previous.deployment && i < 5) {
      same(active, plan.previous);
      await sleep(5000);
      continue;
    }
    assert.notEqual(current.deployment, plan.previous.deployment);
    assert.equal(current.version, version);
    same(predecessor, plan.previous);
    assert.ok(
      page.result.deployments
        .slice(1)
        .every(
          (item) =>
            item.id !== current.deployment &&
            item.versions.every((v) => v.version_id !== version)
        )
    );
    return current;
  }
}

export async function restore(plan, claim, previousSource, io) {
  assert.match(previousSource, SHA);
  const { result } = await io.request(`versions/${plan.previous.version}`);
  assert.equal(result.id, plan.previous.version);
  assert.equal(result.annotations['workers/message'], previousSource);
  // No intervening provider call between the ownership check and the write.
  const live = await owned(plan, claim.version, io.request);
  assert.deepEqual(live, claim);
  io.record('restore-started', { claim, previous: plan.previous });
  const created = await io.request('deployments', {
    strategy: 'percentage',
    versions: [{ version_id: plan.previous.version, percentage: 100 }],
    annotations: { 'workers/message': `restore ${plan.tag}` },
  });
  const deployment = uuid(created.result.id);
  assert.notEqual(deployment, claim.deployment);
  assert.notEqual(deployment, plan.previous.deployment);
  io.record('restore-response', { deployment });
  for (let i = 0; ; i++) {
    const current = await io.read();
    if (current.deployment === deployment) {
      assert.equal(current.version, plan.previous.version);
      assert.equal(current.source, previousSource);
      assert.equal(current.message, previousSource);
      io.record('restore-verified', current);
      return;
    }
    assert.equal(current.deployment, claim.deployment);
    assert.equal(current.version, claim.version);
    assert.ok(i < 5);
    await io.sleep(5000);
  }
}

export async function health(fetcher = fetch, sleep = wait) {
  // Six attempts and one final status-only reconciliation.
  for (let i = 0; i < 7; i++) {
    if (i) await sleep(30_000);
    try {
      const response = await fetcher(HEALTH, {
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 200 && (await response.json())?.ok === true)
        return true;
    } catch {
      // Never log transport details or response content.
    }
  }
  return false;
}

export async function run(mode, env, read, record, stdin) {
  const before = read('before');
  const plan = pin(env, before);
  if (mode === 'prepare') {
    const live = await currentVersion(APP, env);
    same(before.rollback[0], live);
    assert.match(live.source, SHA);
    assert.equal(live.message, live.source);
    return record('baseline', { plan, source: live.source });
  }
  const baseline = read('baseline');
  assert.deepEqual(baseline.plan, plan);
  if (mode === 'receipt') {
    const version = uuid(parseCfVersionId(stdin()));
    assert.notEqual(version, plan.previous.version);
    return record('receipt', { version });
  }
  if (mode === 'health' || mode === 'restored-health') {
    assert.equal(process.argv[3], HEALTH);
    const ok = await health();
    record(mode, { ok });
    assert.ok(ok);
    if (mode === 'restored-health') {
      const restored = read('restored');
      assert.equal(restored.rollback.length, 1);
      same(restored.rollback[0], read('restore-verified'));
    }
    return;
  }
  const { version } = read('receipt');
  const request = provider(env);
  if (mode === 'claim') {
    return record('claim', await owned(plan, version, request, wait));
  }
  const claim = read('claim');
  assert.equal(claim.version, version);
  const after = read('after');
  if (mode === 'verify' || after) {
    assert.equal(after.rollback.length, 1);
    same(after.rollback[0], claim);
  }
  if (mode === 'verify') {
    assert.deepEqual(await owned(plan, version, request), claim);
    return;
  }
  assert.equal(mode, 'restore');
  await restore(plan, claim, baseline.source, {
    request,
    record,
    sleep: wait,
    read: () => currentVersion(APP, env),
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  const path = (key) =>
    `${process.env.RUNNER_TEMP}/${APP}-settings-${key}.json`;
  try {
    await run(
      mode,
      process.env,
      (key) => {
        if (key === 'after' && !existsSync(path(key))) return null;
        return JSON.parse(readFileSync(path(key), 'utf8'));
      },
      (key, value) =>
        writeFileSync(path(key), JSON.stringify(value), {
          mode: 0o600,
          flag: 'wx',
        }),
      () => readFileSync(0, 'utf8')
    );
  } catch {
    console.error(
      `Coordinator ${mode} unconfirmed. Reconcile before any further write.`
    );
    process.exitCode = 1;
  }
}
