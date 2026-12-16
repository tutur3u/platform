import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { currentDeployment } from './cf-worker-current-deployment.mjs';
import {
  releaseVersionSha,
  requireForwardRelease,
} from './control-worker-release.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const FAMILY = /^[a-z0-9-]+$/u;
const VERSION = /^[0-9a-f-]{36}$/u;

export function familyWorkerName(family) {
  assert.match(family ?? '', FAMILY, 'Invalid Web OpenNext family');
  return `tuturuuu-web-${family}`;
}

export async function captureFamilyVersion({
  family,
  accountId = ACCOUNT,
  token,
  fetcher = fetch,
}) {
  const worker = familyWorkerName(family);
  assert.equal(accountId, ACCOUNT, 'Unexpected Cloudflare account');
  assert.ok(token, 'Cloudflare credential required for family Worker readback');
  const root = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${worker}`;
  const read = async (resource, allowMissing = false) => {
    const response = await fetcher(`${root}/${resource}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (
      allowMissing &&
      (response.status === 404 ||
        (Array.isArray(body?.errors) &&
          body.errors.some((entry) => entry?.code === 10007)))
    ) {
      return null;
    }
    assert.ok(response.ok, 'Cannot read active family Worker deployment');
    assert.equal(body?.success, true, 'Family Worker readback rejected');
    return body;
  };

  const deploymentsBody = await read('deployments', true);
  if (!deploymentsBody) {
    return { worker, exists: false, versionId: null, message: null };
  }
  const {
    deployments: [deployment],
  } = await currentDeployment(async () => deploymentsBody, 'deployments');
  assert.equal(
    deployment.versions.length,
    1,
    'Family Worker has a split rollout'
  );
  const [version] = deployment.versions;
  assert.equal(
    version.percentage,
    100,
    'Family Worker is not fully rolled out'
  );
  assert.match(version.version_id, VERSION, 'Invalid family Worker version id');
  const { result } = await read(`versions/${version.version_id}`);
  assert.equal(result?.id, version.version_id);
  const rawMessage = result.annotations?.['workers/message'];
  return {
    worker,
    exists: true,
    versionId: version.version_id,
    message: typeof rawMessage === 'string' ? rawMessage : null,
  };
}

export async function assertFamilyForward({
  family,
  source,
  captured,
  token,
  fetcher,
}) {
  const worker = familyWorkerName(family);
  assert.equal(captured?.worker, worker, 'Captured family Worker mismatch');
  if (captured.exists === false) return;
  assert.equal(captured.exists, true, 'Invalid family Worker capture state');
  const live = releaseVersionSha(
    { annotations: { 'workers/message': captured.message } },
    `web-${family}`
  );
  await requireForwardRelease({
    live,
    source,
    release: true,
    token,
    fetcher,
  });
}

async function main([mode, family, file], env) {
  assert.ok(file, 'Capture file path is required');
  if (mode === 'capture') {
    const result = await captureFamilyVersion({
      family,
      accountId: env.CLOUDFLARE_ACCOUNT_ID || ACCOUNT,
      token: env.CLOUDFLARE_API_TOKEN,
    });
    writeFileSync(file, `${JSON.stringify(result)}\n`, { mode: 0o600 });
    return;
  }
  assert.equal(mode, 'check', 'Unknown family no-downgrade mode');
  const captured = JSON.parse(readFileSync(file, 'utf8'));
  await assertFamilyForward({
    family,
    source: env.GITHUB_SHA,
    captured,
    token: env.GH_TOKEN || env.GITHUB_TOKEN,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  });
}
