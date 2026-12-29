// The live version read, shared by the release script and the coordinator source
// checks. It must import neither: the release script awaits its command at the
// top level, so an import back to it would never settle.
import assert from 'node:assert/strict';
import { currentDeployment } from './cf-worker-current-deployment.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
export const CONTROL_WORKERS = new Set([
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
