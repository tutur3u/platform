// A serving Vinext version that GH-446 secret writes made from a pipeline
// upload (Desk e E225i): admitted only through the bounded secret-write walk.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  SECRET_CHAIN_CAP,
  SECRET_CHAIN_FAILURES as FAIL,
  SECRET_CHAIN_LISTING,
} from './gh446-secret-chain.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  MODULE_BYTES,
  NEXT,
  PRIOR,
  providerFixture,
  settingsFor,
} from './web-vinext-hosted-provider.fixture.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { restoreWebVersion } from './web-vinext-hosted-rollback.mjs';

const refusal = (text) =>
  new RegExp(`^(?:Assertion)?Error[^:]*: ${text}$`, 'u');
const b64 = (text) => Buffer.from(text).toString('base64');
const idOf = (step) =>
  `00000000-0000-4000-8000-0000000a${String(step).padStart(4, '0')}`;
// The api-core and Finance shape: the NEXT_SECRET mint, then the SIGNER switch.
const WRITTEN = [
  'APP_COORDINATION_TOKEN_NEXT_SECRET',
  'APP_COORDINATION_TOKEN_SIGNER',
  'SUPABASE_SECRET_KEY',
];

function secretWrite(parent, step) {
  const value = structuredClone(parent);
  value.id = idOf(step);
  value.number = parent.number + 1;
  value.annotations = { 'workers/triggered_by': 'secret' };
  value.metadata = { created_on: '2026-12-19T09:00:00Z', source: 'api' };
  value.resources.script.last_deployed_from = 'dash';
  const name = WRITTEN[(step - 1) % WRITTEN.length];
  if (!value.resources.bindings.some((binding) => binding.name === name))
    value.resources.bindings.push({ name, type: 'secret_text' });
  return value;
}

const modulesFor = (id, code = MODULE_BYTES) => ({
  id,
  main_module: 'index.mjs',
  modules: [
    {
      name: 'index.mjs',
      content_type: 'application/javascript+module',
      content_base64: b64(code),
    },
    {
      name: '_headers',
      content_type: 'text/plain',
      content_base64: b64(header(PRIOR)),
    },
  ],
});

/**
 * The pipeline upload (the shared `current` fixture, v76) and `count` secret
 * writes on top; the newest serves. `edit(versions, extra)` changes the chain
 * before it is listed and served.
 */
function fixture(t, { count = 2, edit = () => {}, family } = {}) {
  const versions = [structuredClone(current)];
  for (let step = 1; step <= count; step += 1)
    versions.push(secretWrite(versions.at(-1), step));
  const extra = { listing: undefined, modules: {} };
  edit(versions, extra);
  const serving = versions.at(-1);
  const pipeline = versions[0];
  // Every chain version serves the same modules unless an edit says not.
  const workerVersions = {
    ...Object.fromEntries(
      versions.map(({ id }) => [`${id}?include=modules`, modulesFor(id)])
    ),
    ...extra.modules,
  };
  const value = providerFixture(t, {
    baseline: serving,
    workerVersions,
    family,
  });
  // The upload inherits the serving version's secrets, as Cloudflare does.
  for (const binding of serving.resources.bindings)
    if (
      binding.type === 'secret_text' &&
      !value.candidate.resources.bindings.some(
        ({ name }) => name === binding.name
      )
    )
      value.candidate.resources.bindings.push(structuredClone(binding));
  value.afterUpload.set('settings', settingsFor(value.candidate));
  for (const version of versions)
    value.beforeUpload.set(`versions/${version.id}`, version);
  value.beforeUpload.set(
    `versions?per_page=${SECRET_CHAIN_LISTING}`,
    extra.listing ?? {
      items: versions
        .map(({ id, number }) => ({ id, number }))
        .reverse()
        .slice(0, SECRET_CHAIN_LISTING),
    }
  );
  value.beforeUpload.set('deployments', {
    deployments: [
      {
        ...deployment,
        versions: [{ version_id: serving.id, percentage: 100 }],
      },
    ],
  });
  return { ...value, versions, serving, pipeline, workerVersions };
}

async function refusedReceipt(t, provider, target) {
  const directory = mkdtempSync(join(tmpdir(), 'vinext-secret-receipt-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const receiptPath = join(directory, 'receipt.json');
  await assert.rejects(
    publishFamilies(
      { sha: NEXT, runId: '1', targets: [target] },
      {
        provider,
        directory,
        receiptPath,
        checkPin: () => {},
        // Fails after the preimage is recorded, before any write.
        checkMounts: async () => {
          throw new Error('stop after preimage');
        },
        runIdentity: '1',
      }
    )
  );
  return JSON.parse(readFileSync(receiptPath, 'utf8')).families[FAMILY];
}

for (const count of [1, 2, 3, SECRET_CHAIN_CAP]) {
  test(`a pipeline upload with ${count} secret write(s) on top is the baseline; the serving version stays the target`, async (t) => {
    const { provider, target, upload, candidate, serving, pipeline } = fixture(
      t,
      { count }
    );
    const before = await provider.snapshot(target);
    assert.equal(before.sha, PRIOR);
    assert.equal(before.version.id, serving.id);
    assert.notEqual(before.version.id, pipeline.id);
    assert.equal(before.latestId, serving.id);
    assert.equal(before.operatorBaseline, undefined);
    assert.equal(await provider.versionIdentity(FAMILY, serving.id), PRIOR);
    const uploaded = await upload(before);
    assert.equal(uploaded.id, candidate.id);
  });
}

test('the receipt preimage names the serving version, never the pipeline upload', async (t) => {
  const { provider, target, serving, uploadRan } = fixture(t);
  const leg = await refusedReceipt(t, provider, target);
  assert.deepEqual(leg.preimage, {
    version: serving.id,
    deployment: deployment.id,
  });
  assert.equal(uploadRan(), false);
});

test('a rollback restores the serving secret-write version, not the pipeline upload', async (t) => {
  const { provider, serving } = fixture(t);
  const active = {
    id: '00000000-0000-4000-8000-0000000000d7',
    versions: [{ version_id: idOf(99), percentage: 100 }],
  };
  let restoredShares;
  const restoredTargets = [];
  const plan = {
    family: FAMILY,
    runId: '7',
    releasedSha: NEXT,
    priorVersion: serving.id,
    activeDeployment: active.id,
    activeVersion: idOf(99),
  };
  await restoreWebVersion(
    plan,
    {
      active: async () =>
        restoredShares
          ? {
              id: 'restored',
              versions: [{ version_id: serving.id, percentage: 100 }],
            }
          : active,
      version: provider.version,
      versionIdentity: async (family, id) =>
        id === idOf(99) ? NEXT : provider.versionIdentity(family, id),
      assign: async (target, _active, shares) => {
        restoredTargets.push(target.seal.sha);
        restoredShares = shares;
        return { id: 'restored' };
      },
      smoke: async () => {},
    },
    () => {},
    undefined,
    async () => {}
  );
  assert.deepEqual(restoredShares, { [serving.id]: 100 });
  assert.deepEqual(restoredTargets, [PRIOR]);
});

const EDGE_SECRET = 'WORKSPACE_DOMAINS_EDGE_SECRET';
/** One write on `family` that leaves `bindings(upload)` on the Worker. */
const edgeWrite = (t, family, { before = [], after = [] }) =>
  fixture(t, {
    count: 1,
    family,
    edit: ([pipeline, written]) => {
      const bare = structuredClone(pipeline.resources.bindings);
      pipeline.annotations['workers/message'] = `vinext ${family} ${PRIOR}`;
      pipeline.resources.bindings = [...bare, ...before];
      written.resources.bindings = [...bare, ...after];
    },
  });

test('api-core may gain the customer-domain secret', async (t) => {
  const after = [{ name: EDGE_SECRET, type: 'secret_text' }];
  const { provider, serving } = edgeWrite(t, 'api-core', { after });
  assert.equal(await provider.versionIdentity('api-core', serving.id), PRIOR);
});

for (const [name, family, bindings, text] of [
  [
    'the customer-domain secret on another family',
    FAMILY,
    { after: [{ name: EDGE_SECRET, type: 'secret_text' }] },
    FAIL.secretName,
  ],
  [
    'the customer-domain secret removed from api-core',
    'api-core',
    { before: [{ name: EDGE_SECRET, type: 'secret_text' }] },
    FAIL.secretName,
  ],
  [
    'the customer-domain secret as plain text on api-core',
    'api-core',
    { after: [{ name: EDGE_SECRET, type: 'plain_text', text: 'x' }] },
    FAIL.secretType,
  ],
]) {
  test(`refuses ${name}`, async (t) => {
    const { provider, serving } = edgeWrite(t, family, bindings);
    await assert.rejects(
      provider.versionIdentity(family, serving.id),
      refusal(text)
    );
  });
}

test('a serving version that is not a secret write is refused as today, by name', async (t) => {
  const { provider, target, uploadRan } = fixture(t, {
    edit: (versions) => {
      versions.at(-1).annotations = { 'workers/triggered_by': 'upload' };
    },
  });
  await assert.rejects(
    provider.snapshot(target),
    /^AssertionError.*Unrecognized baseline build identity/su
  );
  const leg = await refusedReceipt(t, provider, target);
  assert.equal(leg.failureCheck, 'baseline-identity');
  assert.equal(uploadRan(), false);
});

const refusals = [
  [
    'a plain_text change in a step',
    (versions) => {
      versions[1].resources.bindings.find(({ name }) => name === 'SITE').text =
        'https://evil.example';
    },
    FAIL.bindings,
  ],
  [
    'a build-stamp change in a step',
    (versions) => {
      versions
        .at(-1)
        .resources.bindings.find(
          ({ name }) => name === 'PLATFORM_DEPLOYMENT_STAMP'
        ).text = NEXT.slice(0, 12);
    },
    FAIL.bindings,
  ],
  [
    'a new non-secret binding',
    (versions) => {
      versions.at(-1).resources.bindings.push({
        name: 'KV',
        type: 'kv_namespace',
        namespace_id: 'x',
      });
    },
    FAIL.bindings,
  ],
  [
    'an extra, unlisted secret name',
    (versions) => {
      versions
        .at(-1)
        .resources.bindings.push({ name: 'OTHER_SECRET', type: 'secret_text' });
    },
    FAIL.secretName,
  ],
  [
    'an unlisted secret removed',
    (versions) => {
      const last = versions.at(-1);
      last.resources.bindings = last.resources.bindings.filter(
        ({ name }) => name !== 'TOKEN'
      );
    },
    FAIL.secretName,
  ],
  [
    'a listed name written as plain_text',
    (versions) => {
      versions.at(-1).resources.bindings.push({
        name: 'SUPABASE_SERVICE_KEY',
        type: 'plain_text',
        text: 'x',
      });
    },
    FAIL.secretType,
  ],
  [
    'a listed name with another bare type',
    (versions) => {
      versions.at(-1).resources.bindings.push({
        name: 'SUPABASE_SERVICE_KEY',
        type: 'secret_key',
      });
    },
    FAIL.secretType,
  ],
  [
    'a listed secret_text binding with extra fields',
    (versions) => {
      versions
        .at(-1)
        .resources.bindings.find(
          ({ name }) => name === 'APP_COORDINATION_TOKEN_SIGNER'
        ).text = 'x';
    },
    FAIL.secretType,
  ],
  [
    'a duplicate binding that hides a plain_text change',
    (versions) => {
      versions.at(-1).resources.bindings.unshift({
        name: 'SITE',
        type: 'plain_text',
        text: 'https://evil.example',
      });
    },
    FAIL.bindings,
  ],
  [
    'an extra resources key in a step',
    (versions) => {
      versions.at(-1).resources.routes = ['evil.example/*'];
    },
    FAIL.shape,
  ],
  [
    'an extra resources key on the pipeline upload',
    (versions) => {
      versions[0].resources.routes = ['evil.example/*'];
    },
    FAIL.shape,
  ],
  [
    'an extra top-level key in a step',
    (versions) => {
      versions.at(-1).routes = ['evil.example/*'];
    },
    FAIL.shape,
  ],
  [
    'no script etag on either side',
    (versions) => {
      for (const version of versions) delete version.resources.script.etag;
    },
    FAIL.script,
  ],
  [
    'a null listing item',
    (versions, extra) => {
      extra.listing = {
        items: [
          ...versions.map(({ id, number }) => ({ id, number })).reverse(),
          null,
        ],
      };
    },
    FAIL.listing,
  ],
  [
    'a changed script etag',
    (versions) => {
      versions.at(-1).resources.script.etag = 'etag-other';
    },
    FAIL.script,
  ],
  [
    'a changed runtime',
    (versions) => {
      versions.at(-1).resources.script_runtime.compatibility_date =
        '2026-12-01';
    },
    FAIL.runtime,
  ],
  [
    'a changed asset routing',
    (versions) => {
      versions[1].resources.script_runtime.assets.raw_run_worker_first = [];
    },
    FAIL.runtime,
  ],
  [
    'an operator upload inside the chain',
    (versions) => {
      versions[1].annotations = { 'workers/triggered_by': 'upload' };
    },
    FAIL.release,
  ],
  [
    'a release of another family',
    (versions) => {
      versions[0].annotations['workers/message'] = `vinext api-core ${PRIOR}`;
    },
    FAIL.release,
  ],
  [
    'a release with an extra annotation',
    (versions) => {
      versions[0].annotations['workers/extra'] = 'x';
    },
    FAIL.release,
  ],
  [
    'a release triggered other than by version upload',
    (versions) => {
      versions[0].annotations['workers/triggered_by'] = 'upload';
    },
    FAIL.release,
  ],
  [
    'a gap in the chain',
    (versions, extra) => {
      extra.listing = {
        items: [versions[2], versions[0]].map(({ id, number }) => ({
          id,
          number,
        })),
      };
    },
    FAIL.contiguous,
  ],
  [
    'a listing whose number differs from the version read',
    (versions, extra) => {
      extra.listing = {
        items: versions
          .map(({ id, number }) => ({ id, number: number + 10 }))
          .reverse(),
      };
    },
    FAIL.contiguous,
  ],
  [
    'an unsorted listing',
    (versions, extra) => {
      extra.listing = {
        items: versions.map(({ id, number }) => ({ id, number })),
      };
    },
    FAIL.listing,
  ],
  [
    'changed module bytes',
    (versions, extra) => {
      const serving = versions.at(-1);
      extra.modules[`${serving.id}?include=modules`] = modulesFor(
        serving.id,
        'export default 1;\n'
      );
    },
    FAIL.modules,
  ],
  [
    'an unreadable chain version',
    (versions, extra) => {
      extra.listing = {
        items: [
          { id: versions[2].id, number: versions[2].number },
          { id: idOf(77), number: versions[1].number },
          { id: versions[0].id, number: versions[0].number },
        ],
      };
    },
    FAIL.read,
  ],
];

for (const [name, edit, text] of refusals) {
  test(`refuses ${name}, writes nothing and names the check`, async (t) => {
    const { provider, target, uploadRan } = fixture(t, { edit });
    await assert.rejects(provider.snapshot(target), refusal(text));
    await assert.rejects(
      provider.versionIdentity(FAMILY, idOf(2)),
      refusal(text)
    );
    const leg = await refusedReceipt(t, provider, target);
    assert.equal(leg.failurePhase, 'reading-preimage');
    assert.match(leg.failureCheck, /^secret-baseline-/u);
    assert.equal(leg.preimage, undefined);
    assert.equal(uploadRan(), false);
  });
}

test(`refuses a chain over the cap of ${SECRET_CHAIN_CAP} secret writes`, async (t) => {
  const { provider, target, uploadRan, serving } = fixture(t, {
    count: SECRET_CHAIN_CAP + 1,
  });
  await assert.rejects(provider.snapshot(target), refusal(FAIL.cap));
  await assert.rejects(
    provider.versionIdentity(FAMILY, serving.id),
    refusal(FAIL.cap)
  );
  const leg = await refusedReceipt(t, provider, target);
  assert.equal(leg.failureCheck, 'secret-baseline-cap');
  assert.equal(uploadRan(), false);
});

// Desk e: the API lists secrets (secret_text, and secret_key key material) by
// name and type only, so a value change of an unlisted secret is invisible.
// This records what the walk ADMITS.
test('LIMITATION: a value rotation of an unlisted secret (secret_text or secret_key, here TOKEN) is admitted', async (t) => {
  const { provider, target, versions } = fixture(t, {
    edit: (chain) => {
      // A third write that only rotates TOKEN's value: no name or type change.
      const rotation = structuredClone(chain.at(-1));
      rotation.id = idOf(3);
      rotation.number += 1;
      chain.push(rotation);
    },
  });
  assert.deepEqual(
    versions.at(-1).resources.bindings.find(({ name }) => name === 'TOKEN'),
    { name: 'TOKEN', type: 'secret_text' }
  );
  const before = await provider.snapshot(target);
  assert.equal(before.sha, PRIOR);
});

// Desk e E233a reference case, synthetic ids and module set only: a pipeline
// upload, a NEXT_SECRET write, then the serving SIGNER write. Every link is
// walked; the upload's SHA is only previousSha, the head stays the target.
test('reference chain: upload, NEXT_SECRET write, serving SIGNER write', async (t) => {
  const { provider, target, versions, serving, pipeline } = fixture(t);
  const names = (version) =>
    version.resources.bindings.map(({ name, type }) => `${name}:${type}`);
  assert.deepEqual(
    versions.map(({ annotations }) => annotations['workers/triggered_by']),
    ['version_upload', 'secret', 'secret']
  );
  assert.deepEqual(
    names(versions[1]).filter((name) => !names(versions[0]).includes(name)),
    ['APP_COORDINATION_TOKEN_NEXT_SECRET:secret_text']
  );
  assert.deepEqual(
    names(versions[2]).filter((name) => !names(versions[1]).includes(name)),
    ['APP_COORDINATION_TOKEN_SIGNER:secret_text']
  );
  const before = await provider.snapshot(target);
  assert.equal(before.sha, PRIOR);
  assert.equal(before.version.id, serving.id);
  assert.notEqual(before.version.id, pipeline.id);
  assert.notEqual(before.version.id, versions[1].id);
  assert.equal(await provider.versionIdentity(FAMILY, serving.id), PRIOR);
});

// The lower link (NEXT_SECRET write -> upload) was not read live: a mismatch
// there alone, with the upper link equal, must refuse.
const lowerLink = (change) => (versions) => {
  for (const version of versions.slice(1)) change(version);
};
const lowerLinkRefusals = [
  [
    'an etag change',
    lowerLink((version) => {
      version.resources.script.etag = 'etag-other';
    }),
    FAIL.script,
  ],
  [
    'a runtime change',
    lowerLink((version) => {
      version.resources.script_runtime.compatibility_date = '2026-12-01';
    }),
    FAIL.runtime,
  ],
  [
    'a module change',
    (versions, extra) => {
      for (const { id } of versions.slice(1))
        extra.modules[`${id}?include=modules`] = modulesFor(
          id,
          'export default 1;\n'
        );
    },
    FAIL.modules,
  ],
  [
    'an extra, unlisted secret name',
    lowerLink((version) => {
      version.resources.bindings.push({
        name: 'OTHER_SECRET',
        type: 'secret_text',
      });
    }),
    FAIL.secretName,
  ],
  [
    'a non-secret binding',
    lowerLink((version) => {
      version.resources.bindings.push({
        name: 'KV',
        type: 'kv_namespace',
        namespace_id: 'x',
      });
    }),
    FAIL.bindings,
  ],
  [
    'an extra annotation on the NEXT_SECRET write',
    (versions) => {
      versions[1].annotations['workers/message'] = 'secret write';
    },
    FAIL.release,
  ],
];

for (const [name, edit, text] of lowerLinkRefusals)
  test(`refuses ${name} on the lower link only, writes nothing`, async (t) => {
    const { provider, target, uploadRan } = fixture(t, { edit });
    await assert.rejects(provider.snapshot(target), refusal(text));
    await assert.rejects(
      provider.versionIdentity(FAMILY, idOf(2)),
      refusal(text)
    );
    const leg = await refusedReceipt(t, provider, target);
    assert.equal(leg.failurePhase, 'reading-preimage');
    assert.equal(leg.preimage, undefined);
    assert.equal(uploadRan(), false);
  });

test('refuses a module change on a middle write even when the ends match', async (t) => {
  const { provider, target, versions, uploadRan } = fixture(t, {
    count: 3,
    edit: (chain, extra) => {
      extra.modules[`${chain[2].id}?include=modules`] = modulesFor(
        chain[2].id,
        'export default 1;\n'
      );
    },
  });
  assert.equal(versions.length, 4);
  await assert.rejects(provider.snapshot(target), refusal(FAIL.modules));
  assert.equal(uploadRan(), false);
});
