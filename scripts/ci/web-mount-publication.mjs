import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  committedMountBases,
  gatewayConfigPath,
  parseJsonc,
  SESSIONLESS_MOUNTS,
  WEB_ACTIVATION_APPS,
} from '../active-app-mounts.mjs';
import {
  assertReceiptSet,
  cloudflareMountRead,
  verifyWebMountActivation,
  WEB_ACTIVE_MOUNTS_BINDING,
} from './web-mount-serving.mjs';
import { sealedCreditsId } from './web-vinext-credits-binding.mjs';
import { BUNDLE_DIR } from './web-vinext-sealed-artifact.mjs';
import { ghCli } from './web-vinext-sealed-provenance.mjs';

export function activeMountNames(value) {
  assert.match(
    value ?? '',
    /^[a-z][a-z0-9-]*(?:,[a-z][a-z0-9-]*)*$/u,
    'Expected a sealed Web active-mount list'
  );
  const names = value.split(',');
  assert.equal(
    new Set(names).size,
    names.length,
    'Duplicate Web active mounts'
  );
  return names;
}

export function sealedWebActiveMounts(dir) {
  const emitted = JSON.parse(
    readFileSync(join(dir, BUNDLE_DIR, '../worker.config.json'), 'utf8')
  );
  const record = emitted.env?.[WEB_ACTIVE_MOUNTS_BINDING];
  assert.equal(
    record?.type,
    'text',
    'Missing sealed Web active-mount binding; reseal this source'
  );
  activeMountNames(record.value);
  return record.value;
}

/** The sealed binding values a publish may change on a family's Worker. */
export const sealedPublishBindings = (family, dir) => ({
  activeMounts: sealedWebActiveMounts(dir),
  creditsHyperdriveId: sealedCreditsId(family, dir),
});

const sourceFile = (sha, path, gh) => {
  assert.match(sha, /^[a-f0-9]{40}$/u);
  const file = gh([
    'api',
    `repos/tutur3u/platform/contents/${path}?ref=${sha}`,
  ]);
  assert.equal(file.encoding, 'base64');
  return Buffer.from(file.content, 'base64').toString('utf8');
};

/**
 * A receipt's source must be the published source or one of its ancestors:
 * the QA pass ran on code that the published commit contains.
 */
export function githubAncestry(gh = ghCli) {
  return async (ancestor, descendant) => {
    assert.match(ancestor, /^[a-f0-9]{40}$/u);
    assert.match(descendant, /^[a-f0-9]{40}$/u);
    const comparison = gh([
      'api',
      `repos/tutur3u/platform/compare/${ancestor}...${descendant}`,
    ]);
    return ['ahead', 'identical'].includes(comparison?.status);
  };
}

export function readMountEvidence(config, env, { sha, gh = ghCli } = {}) {
  const receipts = JSON.parse(env.VINEXT_MOUNT_ACCEPTANCE_RECEIPTS || '{}');
  assertReceiptSet(receipts);
  const read = cloudflareMountRead(env.VINEXT_MOUNT_READ_TOKEN);
  const isAncestor = githubAncestry(gh);
  return async (app) =>
    verifyWebMountActivation({
      app,
      config,
      receipt: receipts[app],
      publicKey: env.VINEXT_MOUNT_ACCEPTANCE_PUBLIC_KEY,
      read,
      sourceSha: sha,
      isAncestor,
    });
}

/** Bind the hosted publisher to the attested artifact's own source and list. */
export function webMountPublicationCheck(
  plan,
  env,
  gh = ghCli,
  evidence = readMountEvidence
) {
  const lists = new Set(plan.targets.map(({ activeMounts }) => activeMounts));
  assert.equal(lists.size, 1, 'Sealed Web family mount lists disagree');
  const names = activeMountNames([...lists][0]);
  assert.ok(
    names.every((app) => !SESSIONLESS_MOUNTS.has(`/${app}`)),
    'Sealed Web list advertises a sessionless app'
  );
  const requested = WEB_ACTIVATION_APPS.filter((app) => names.includes(app));
  const config = parseJsonc(sourceFile(plan.sha, gatewayConfigPath, gh));
  const bases = committedMountBases(config);
  for (const app of WEB_ACTIVATION_APPS) {
    // A source SHA that neither mounts nor advertises the app has nothing to
    // bind, and may predate the app's activation record.
    if (!bases.includes(`/${app}`) && !names.includes(app)) continue;
    const state = sourceFile(
      plan.sha,
      `scripts/web-mount-activations/${app}.txt`,
      gh
    ).trim();
    assert.ok(
      state === 'pending' || state === 'active',
      `Invalid activation state for ${app}`
    );
    assert.equal(
      names.includes(app),
      state === 'active' && bases.includes(`/${app}`),
      `Sealed mount activation differs from its source for ${app}`
    );
  }
  if (!requested.length) return async () => {};
  const check = evidence(config, env, { sha: plan.sha, gh });
  return async () => {
    await Promise.all(requested.map(check));
  };
}

export function servingWebMountNames(version, { allowUnstamped = false } = {}) {
  const mounts = version.resources.bindings.filter(
    ({ name }) => name === WEB_ACTIVE_MOUNTS_BINDING
  );
  if (allowUnstamped && mounts.length === 0) return null;
  assert.equal(mounts.length, 1, 'Serving Web active-mount binding is missing');
  assert.equal(mounts[0].type, 'plain_text');
  return activeMountNames(mounts[0].text);
}

/** Historical Web versions may only advertise Wave 4 mounts while they serve. */
export async function checkRestoredWebMounts({
  version,
  sha,
  env,
  gh = ghCli,
}) {
  const names = servingWebMountNames(version, { allowUnstamped: true });
  if (!names?.some((app) => WEB_ACTIVATION_APPS.includes(app))) return;
  const main = gh(['api', 'repos/tutur3u/platform/git/ref/heads/main']);
  assert.equal(main.ref, 'refs/heads/main');
  assert.equal(main.object?.type, 'commit');
  for (const app of names.filter((name) =>
    WEB_ACTIVATION_APPS.includes(name)
  )) {
    const state = sourceFile(
      main.object.sha,
      `scripts/web-mount-activations/${app}.txt`,
      gh
    );
    assert.equal(
      state.trim(),
      'active',
      `${app}: current source holds Web activation`
    );
  }
  await webMountPublicationCheck(
    {
      sha,
      targets: [{ activeMounts: names.join(',') }],
    },
    env,
    gh
  )();
}
