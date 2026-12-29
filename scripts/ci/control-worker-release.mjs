import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  requireAppReleaseCi,
  requireMainDispatchPin,
} from './independent-release-ci.mjs';
import { currentDeployment } from './cf-worker-current-deployment.mjs';
import { compareUrl, readGitHubCompare } from './github-compare-summary.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const CONTROL_WORKERS = new Set([
  'coordination',
  'cron-control',
  'deploy-coordinator',
  'devbox-control',
]);
const SHA = /^[0-9a-f]{40}$/u;
const VERSION = /^[0-9a-f-]{36}$/u;

export function releaseVersionSha(version, app) {
  const message = version?.annotations?.['workers/message'];
  if (typeof message !== 'string') return null;
  const sha = message.startsWith(`${app} `)
    ? message.slice(app.length + 1)
    : message;
  return SHA.test(sha) ? sha : null;
}

export async function requireForwardRelease({
  live,
  source,
  release,
  token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
  fetcher,
}) {
  assert.match(source ?? '', SHA);
  if (!live && !release) return;
  assert.match(live ?? '', SHA, 'Live Worker does not identify its source');
  assert.ok(token, 'GitHub credential required for Worker source comparison');
  // Compare the source against the live SHA: a behind comparison binds the
  // source as its base and the live SHA as its merge base, with an empty page.
  const url = compareUrl('tutur3u/platform', source, live);
  const { status } = await readGitHubCompare(url, { token, fetcher });
  assert.ok(
    status === 'behind' || status === 'identical',
    'Worker release would downgrade the active source'
  );
}

export async function currentVersion(app, env) {
  assert.ok(CONTROL_WORKERS.has(app) || app === 'meet-realtime');
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, ACCOUNT);
  assert.ok(
    env.CLOUDFLARE_API_TOKEN,
    'Cloudflare credential required for provider readback'
  );
  const root = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/tuturuuu-${app}`;
  const read = async (resource) => {
    const response = await fetch(`${root}/${resource}`, {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    assert.ok(response.ok, 'Cannot read active Worker deployment');
    const result = await response.json();
    assert.equal(result.success, true, 'Worker readback rejected');
    return result;
  };
  const {
    deployments: [deployment],
  } = await currentDeployment(() => read('deployments'), 'deployments');
  assert.equal(deployment.versions.length, 1, 'Worker has a split rollout');
  const [version] = deployment.versions;
  assert.equal(version.percentage, 100, 'Worker is not fully rolled out');
  assert.match(version.version_id, VERSION);
  const { result } = await read(`versions/${version.version_id}`);
  assert.equal(result?.id, version.version_id);
  return {
    deployment: deployment.id,
    version: version.version_id,
    source: releaseVersionSha(result, app),
    message: result.annotations?.['workers/message'],
  };
}

async function run(mode, app, env) {
  assert.ok(CONTROL_WORKERS.has(app), 'Unknown control Worker');
  const release = env.INDEPENDENT_RELEASE === 'true';
  if (mode === 'admit') {
    assert.ok(release, 'source_sha requires release=true');
    requireMainDispatchPin(env, env.REQUESTED_SHA, undefined, {
      expectedScope: app,
    });
    requireAppReleaseCi({ appDir: `apps/${app}`, source: env.REQUESTED_SHA });
    return;
  }
  const pinned = app === 'deploy-coordinator';
  const source = pinned ? env.REQUESTED_SHA : env.GITHUB_SHA;
  if (pinned) {
    assert.match(source, SHA);
    assert.equal(source, env.RELEASED_SHA);
  }
  if (mode === 'before') {
    if (pinned) assert.ok(release);
    if (release && !pinned)
      requireMainDispatchPin(env, env.REQUESTED_SHA, undefined, {
        expectedScope: app,
      });
    const current = await currentVersion(app, env);
    const snapshot = JSON.parse(
      readFileSync(`${env.RUNNER_TEMP}/${app}-settings-before.json`, 'utf8')
    );
    assert.ok(
      snapshot.rollback.some(
        ({ id, versions }) =>
          id === current.deployment &&
          versions.some(({ version_id }) => version_id === current.version)
      ),
      'Worker changed after rollback evidence was captured'
    );
    await requireForwardRelease({
      live: current.source,
      source,
      release,
    });
    if (pinned) {
      const { beforePublish } = await import('./coordinator-source.mjs');
      await beforePublish(env, current.source);
    }
    return;
  }
  assert.equal(mode, 'verify', 'Unknown control Worker release mode');
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await currentVersion(app, env);
    if (current.source === source) {
      if (pinned) {
        const { confirm } = await import('./coordinator-source.mjs');
        await confirm(env, current.source);
      }
      return;
    }
    if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error('The active Worker version does not confirm the release SHA');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await run(process.argv[2], process.argv[3], process.env);
  } catch (error) {
    console.error(
      `Control Worker release stopped in ${process.argv[2]}: ${error.code ?? error.name}`
    );
    process.exitCode = 1;
  }
}
