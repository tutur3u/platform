import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { currentDeployment } from './cf-worker-current-deployment.mjs';
import {
  releaseVersionSha,
  requireForwardRelease,
} from './control-worker-release.mjs';
import {
  listedVersions,
  MAX_SECRET_CHAIN,
  releaseBehind,
} from './shared-secret-floor.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const WORKER = 'tuturuuu-worlds';
const VERSION = /^[0-9a-f-]{36}$/u;
const SHA = /^[0-9a-f]{40}$/u;

const SCRIPT_NOT_FOUND = 10007;
const SERVICE_NOT_FOUND = new Set([10007, 10090]);

/**
 * Whether tuturuuu-worlds exists. Absence is accepted only from Cloudflare's
 * own not-found errors on both the script settings and the service; any other
 * answer refuses, because an absent Worker is the one case where the first
 * upload sends the coordination secret.
 */
export async function worldsPresence({ env = process.env, fetcher = fetch }) {
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, ACCOUNT, 'Unexpected account');
  assert.ok(env.CLOUDFLARE_API_TOKEN, 'Cloudflare credential required');
  const account = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers`;
  const probe = async (path) => {
    const response = await fetcher(`${account}/${path}`, {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    let body;
    try {
      body = await response.json();
    } catch {
      // A body that is not JSON proves nothing; it is never printed.
    }
    const codes = Array.isArray(body?.errors)
      ? body.errors.map((entry) => entry?.code)
      : [];
    return { status: response.status, success: body?.success, codes };
  };
  const settings = await probe(`scripts/${WORKER}/settings`);
  if (settings.status === 200 && settings.success === true) return 'present';
  assert.ok(
    settings.status === 404 &&
      settings.success === false &&
      settings.codes.includes(SCRIPT_NOT_FOUND),
    `Unexpected Worlds settings answer (HTTP ${settings.status})`
  );
  const service = await probe(`services/${WORKER}`);
  assert.ok(
    service.status === 404 &&
      service.success === false &&
      service.codes.some((code) => SERVICE_NOT_FOUND.has(code)),
    `Worlds settings are missing but the service answers HTTP ${service.status}`
  );
  return 'absent';
}

/**
 * Reads the deployment serving tuturuuu-worlds, records it as the rollback
 * target and refuses a source older than the serving release. A serving
 * `secret` version is traced back to the release it copies; a serving
 * version that names no source SHA refuses, because the release cannot
 * prove it moves forward.
 */
export async function pinWorldsRelease({
  env = process.env,
  fetcher = fetch,
  compareFetcher,
}) {
  assert.equal(env.CLOUDFLARE_ACCOUNT_ID, ACCOUNT, 'Unexpected account');
  assert.ok(env.CLOUDFLARE_API_TOKEN, 'Cloudflare credential required');
  assert.match(env.GITHUB_SHA ?? '', SHA, 'Release requires a full SHA');
  const root = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${WORKER}`;
  const read = async (resource) => {
    const response = await fetcher(`${root}/${resource}`, {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    assert.ok(response.ok, 'Cannot read the serving Worlds deployment');
    const body = await response.json();
    assert.equal(body.success, true, 'Worlds readback rejected');
    return body;
  };
  const {
    deployments: [deployment],
  } = await currentDeployment(() => read('deployments'), 'deployments');
  assert.equal(deployment.versions.length, 1, 'Worlds has a split rollout');
  const [serving] = deployment.versions;
  assert.match(serving.version_id, VERSION);
  const { result } = await read(`versions/${serving.version_id}`);
  assert.equal(result?.id, serving.version_id, 'Version readback mismatch');
  // A secret write serves a copy of the release with no message of its own.
  const live =
    result.annotations?.['workers/triggered_by'] === 'secret'
      ? await releaseBehind({
          name: WORKER,
          app: 'worlds',
          head: result,
          items: listedVersions(
            await read(`versions?per_page=${MAX_SECRET_CHAIN + 2}`),
            WORKER
          ),
          readVersion: async (id) => {
            const { result: version } = await read(`versions/${id}`);
            assert.ok(
              version?.id === id && Number.isSafeInteger(version.number),
              'Version readback mismatch'
            );
            return version;
          },
        })
      : releaseVersionSha(result, 'worlds');
  await requireForwardRelease({
    live,
    source: env.GITHUB_SHA,
    release: true,
    token: env.GH_TOKEN || env.GITHUB_TOKEN,
    fetcher: compareFetcher,
  });
  return {
    worker: WORKER,
    deployment: deployment.id,
    rollbackVersion: serving.version_id,
    liveSource: live,
    source: env.GITHUB_SHA,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [out] = process.argv.slice(2);
  if (out === 'presence') {
    console.log(await worldsPresence({}));
    process.exit(0);
  }
  assert.ok(out, 'Expected the rollback receipt path');
  const receipt = await pinWorldsRelease({});
  writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
  console.log(
    `Worlds rollback target ${receipt.rollbackVersion} (source ${receipt.liveSource})`
  );
}
