import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { currentDeployment } from './cf-worker-current-deployment.mjs';
import { assertGitHubAncestor } from './independent-release-ci.mjs';
import { SIGNER_TEXT, SIGNER_WORKER } from './sso-signer-output-validation.mjs';
import { certificateFingerprint } from './sso-trusted-certificates.mjs';

// Reads the signer version that serves now, from Cloudflare. It changes nothing
// and prints public values only.
//
// Usage: node scripts/ci/sso-signer-live.mjs before|after|current|show
//   before   refuses SOURCE_SHA when it is older than the live signer's commit
//   after    proves that SOURCE_SHA serves with this job's public text values,
//            and shows them
//   current  refuses SOURCE_SHA unless it is the live signer's commit
//   show     shows the live values
const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const ROOT = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/${SIGNER_WORKER}`;
const SHA = /^[0-9a-f]{40}$/u;
/** Cloudflare's code for a Worker that does not exist. */
const NO_WORKER = 10007;
const MAX_SECRET_WRITES = 8;

const messageOf = (version) => version.annotations?.['workers/message'] ?? '';
const isSecretWrite = (version) =>
  version.annotations?.['workers/triggered_by'] === 'secret';
const codeOf = (version) => version?.resources?.script?.etag;

/**
 * The live version's ID, release commit and public values, or null when the
 * Worker does not exist. Writing a secret makes a version that names no commit,
 * so the commit is then the one of the release it was made from: the version
 * right before it, with the same code.
 */
export async function readLiveSigner(token, fetcher = fetch) {
  assert.ok(token, 'The Cloudflare credential is missing');
  const read = async (resource) => {
    const response = await fetcher(`${ROOT}/${resource}`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json();
    if (response.status === 404 && body.errors?.[0]?.code === NO_WORKER)
      return null;
    assert.ok(
      response.ok && body.success === true,
      'Cloudflare refused a read'
    );
    return body;
  };
  const versionOf = async (id) => {
    const version = (await read(`versions/${id}`))?.result;
    assert.equal(version?.id, id, 'A signer version cannot be read');
    return version;
  };

  const listed = await read('deployments');
  if (!listed) return null;
  const {
    deployments: [{ versions }],
  } = await currentDeployment(async () => listed, 'deployments');
  assert.equal(versions.length, 1, 'The signer has a split rollout');
  const live = await versionOf(versions[0].version_id);

  let release = live;
  if (isSecretWrite(live)) {
    const items = (await read('versions?per_page=50'))?.result?.items;
    assert.ok(Array.isArray(items), 'The signer versions cannot be read');
    for (let step = 0; step < MAX_SECRET_WRITES; step += 1) {
      const { number } = release;
      const before = items.find((item) => item.number === number - 1);
      const parent = before && (await versionOf(before.id));
      assert.ok(
        codeOf(release) && codeOf(parent) === codeOf(release),
        'A secret change does not follow its release'
      );
      release = parent;
      if (!isSecretWrite(release)) break;
    }
  }
  assert.ok(
    !isSecretWrite(release) && SHA.test(messageOf(release)),
    'The live signer names no commit'
  );
  const bindings = live.resources?.bindings;
  assert.ok(Array.isArray(bindings), 'The signer values cannot be read');
  const textOf = (name) =>
    bindings.find((entry) => entry.name === name && entry.type === 'plain_text')
      ?.text ?? '';
  return {
    versionId: live.id,
    source: messageOf(release),
    values: Object.fromEntries(SIGNER_TEXT.map((name) => [name, textOf(name)])),
  };
}

/** Two waiting runs can be approved in the wrong order; the older one stops. */
export function assertNotOlder(live, source, gh) {
  assert.match(source ?? '', SHA, 'SOURCE_SHA is not a full commit');
  if (!live) return;
  assertGitHubAncestor(
    live.source,
    source,
    gh,
    'The commit is older than the live signer'
  );
}

/** A start is approved for one commit, and that commit must be the live one. */
export function assertCurrent(live, source) {
  assert.match(source ?? '', SHA, 'SOURCE_SHA is not a full commit');
  assert.equal(live?.source, source, 'The live signer is not this commit');
}

export function assertPublished(live, env) {
  assertCurrent(live, env.SOURCE_SHA);
  for (const name of SIGNER_TEXT)
    assert.ok(
      live.values[name] === (env[name] ?? ''),
      `The live signer has another ${name}`
    );
}

/** The live signer as Markdown, for a person to compare. */
export function describeSigner(live) {
  if (!live) return 'The signer does not exist.';
  const { values } = live;
  const lines = [
    '### Live SSO signer',
    '',
    `- Version: \`${live.versionId}\``,
    `- Commit: \`${live.source}\``,
    `- Fence floor: \`${values.SSO_SIGNER_FENCE_FLOOR || 'none'}\``,
    `- Transaction check: \`${values.SSO_SIGNER_TRANSACTION_CHECK || 'none'}\``,
  ];
  const keys = Object.entries(JSON.parse(values.SSO_SIGNER_KEYS || '{}'));
  if (keys.length === 0) lines.push('- Keys: none, so it signs nothing');
  for (const [kid, entry] of keys)
    lines.push(
      `- Key \`${kid}\``,
      `  - Client: \`${entry.client}\``,
      `  - Service provider: \`${entry.entityId}\``,
      `  - ACS URLs: \`${entry.acsUrls.join(' ')}\``,
      `  - Email domains: \`${entry.emailDomains.join(' ')}\``,
      `  - Certificate SHA-256: \`${certificateFingerprint(entry.certificate)}\``
    );
  return lines.join('\n');
}

async function run(mode, env) {
  assert.ok(
    ['before', 'after', 'current', 'show'].includes(mode),
    'Unknown mode'
  );
  const read = () => readLiveSigner(env.CLOUDFLARE_API_TOKEN);
  if (mode === 'before') {
    assertNotOlder(await read(), env.SOURCE_SHA);
    console.log('The commit is not older than the live signer');
    return;
  }
  if (mode === 'current') {
    assertCurrent(await read(), env.SOURCE_SHA);
    console.log('The commit is the live signer');
    return;
  }
  let live;
  for (let attempt = 1; ; attempt += 1) {
    try {
      live = await read();
      if (mode === 'after') assertPublished(live, env);
      break;
    } catch (error) {
      if (mode === 'show' || attempt === 6) throw error;
      await delay(5000);
    }
  }
  const text = describeSigner(live);
  console.log(text);
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run(process.argv[2], process.env);
  } catch (error) {
    const reason =
      error?.code === 'ERR_ASSERTION' && !error.generatedMessage
        ? error.message.split('\n')[0]
        : 'a provider could not be read';
    console.error(`::error::SSO signer check failed: ${reason}`);
    process.exitCode = 1;
  }
}
