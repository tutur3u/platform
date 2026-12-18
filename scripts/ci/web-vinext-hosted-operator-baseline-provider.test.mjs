import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ENTRY,
  modulesOf,
} from './web-vinext-hosted-operator-baseline.fixture.mjs';
import {
  OPERATOR_BASELINE_FAILURES as FAIL,
  operatorBaseline,
} from './web-vinext-hosted-operator-baseline.mjs';
import {
  current,
  deployment,
  FAMILY,
  header,
  MODULE_BYTES,
  NEXT,
  PRIOR,
  providerFixture,
  version,
} from './web-vinext-hosted-provider.fixture.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

// The provider fixture's family, with an operator edit of its SITE binding.
const ENTRY_FOR_FIXTURE = Object.freeze({
  family: FAMILY,
  version: '00000000-0000-4000-8000-0000000000e2',
  predecessor: current.id,
  binding: 'SITE',
  from: 'https://old.tuturuuu.com',
  to: 'https://tuturuuu.com',
  until: '2026-12-25T16:59:59Z',
});
const refusal = (text) =>
  new RegExp(`^(?:Assertion)?Error[^:]*: ${text}$`, 'u');
const NOW = () => Date.parse('2026-12-18T07:00:00Z');
const PIPELINE_DIGEST = 'a'.repeat(64);

function predecessor() {
  const value = structuredClone(current);
  value.metadata = { created_on: '2026-12-17T11:10:00Z', source: 'cli' };
  value.resources.bindings.find(({ name }) => name === 'SITE').text =
    ENTRY_FOR_FIXTURE.from;
  return value;
}

function operatorEdit() {
  const value = version(ENTRY_FOR_FIXTURE.version, current.number + 1, PRIOR, {
    'workers/triggered_by': 'upload',
  });
  value.metadata = { created_on: '2026-12-18T04:21:59Z', source: 'api' };
  value.resources.script.etag = current.resources.script.etag;
  return value;
}

const seal = () => ({
  runId: '50034969651',
  sha: PRIOR,
  targets: {
    [FAMILY]: {
      family: FAMILY,
      digest: PIPELINE_DIGEST,
      seal: {
        sha: PRIOR,
        assetsDir: 'output/v1/workers/default/assets',
        files: {
          'output/v1/workers/default/bundle/index.mjs': {
            sha256: sha256(MODULE_BYTES),
          },
          'output/v1/workers/default/assets/_headers': {
            sha256: sha256(header(PRIOR)),
          },
        },
      },
    },
  },
});

function fixture(t, { hook = true, wrap = (value) => value } = {}) {
  const named = operatorEdit();
  const previous = predecessor();
  previous.annotations['workers/tag'] = PIPELINE_DIGEST;
  const modules = {
    [`${named.id}?include=modules`]: modulesOf(named.id, (result) => {
      result.modules[1].content_base64 = Buffer.from(header(PRIOR)).toString(
        'base64'
      );
    }),
  };
  const value = providerFixture(t, {
    baseline: named,
    workerVersions: modules,
    providerOptions: hook
      ? {
          operatorBaseline: wrap(
            operatorBaseline(ENTRY_FOR_FIXTURE, seal(), NOW)
          ),
        }
      : {},
  });
  value.beforeUpload.set(`versions/${previous.id}`, previous);
  value.beforeUpload.set(
    'versions?per_page=2',
    value.versions(named.id, previous.id)
  );
  value.beforeUpload.set('deployments', {
    deployments: [
      {
        ...deployment,
        versions: [{ version_id: named.id, percentage: 100 }],
      },
    ],
  });
  return { ...value, named, modules };
}

async function receiptOf(t, provider, target) {
  const directory = mkdtempSync(join(tmpdir(), 'vinext-operator-receipt-'));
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
        checkMounts: async () => {},
        runIdentity: '1',
      }
    )
  );
  return JSON.parse(readFileSync(receiptPath, 'utf8')).families[FAMILY];
}

test('without the input, an operator edit is refused as today, by name', async (t) => {
  const { provider, target, uploadRan } = fixture(t, { hook: false });
  await assert.rejects(
    provider.snapshot(target),
    /^AssertionError.*Unrecognized baseline build identity/su
  );
  const refused = await receiptOf(t, provider, target);
  assert.equal(refused.failurePhase, 'reading-preimage');
  assert.equal(refused.failureCheck, 'baseline-identity');
  assert.equal(refused.candidateVersion, undefined);
  assert.equal(refused.preimage, undefined);
  assert.equal(uploadRan(), false);
});

test('a listed edit serves its predecessor build and uploads on top of it', async (t) => {
  const { provider, target, upload, candidate, named } = fixture(t);
  const before = await provider.snapshot(target);
  assert.equal(before.sha, PRIOR);
  assert.equal(before.version.id, named.id);
  assert.equal(before.latestId, named.id);
  assert.equal(before.operatorBaseline, true);
  const uploaded = await upload(before);
  assert.equal(uploaded.id, candidate.id);
});

test('the re-check before upload refuses a changed deployment', async (t) => {
  const { provider, target, upload, beforeUpload, uploadRan } = fixture(t);
  const before = await provider.snapshot(target);
  const [live] = beforeUpload.get('deployments').deployments;
  beforeUpload.set('deployments', {
    deployments: [{ ...live, id: '00000000-0000-4000-8000-0000000000d9' }],
  });
  await assert.rejects(upload(before), refusal(FAIL.changed));
  assert.equal(uploadRan(), false);
});

test('the re-check repeats the whole proof, module bytes included', async (t) => {
  const { provider, target, upload, modules, named, uploadRan } = fixture(t);
  const before = await provider.snapshot(target);
  modules[`${named.id}?include=modules`].modules[0].content_base64 =
    Buffer.from('export default 1;\n').toString('base64');
  await assert.rejects(upload(before), refusal(FAIL.modules));
  assert.equal(uploadRan(), false);
});

test('a refused proof names its check in the receipt and writes nothing', async (t) => {
  const { provider, target, modules, named, uploadRan } = fixture(t);
  modules[`${named.id}?include=modules`].modules.pop();
  const refused = await receiptOf(t, provider, target);
  assert.equal(refused.failurePhase, 'reading-preimage');
  assert.equal(refused.failureCheck, 'operator-baseline-modules');
  assert.equal(uploadRan(), false);
});

test('a hook for another family leaves this family unchanged', async (t) => {
  const { provider, target } = providerFixture(t, {
    providerOptions: {
      operatorBaseline: operatorBaseline(ENTRY, seal(), NOW),
    },
  });
  assert.notEqual(ENTRY.family, FAMILY);
  const before = await provider.snapshot(target);
  assert.equal(before.sha, PRIOR);
  assert.equal(before.version.id, current.id);
  assert.equal(before.operatorBaseline, undefined);
});

test('the receipt records the proven build so a rollback can restore the edit', async (t) => {
  const { provider, target, named, uploadRan } = fixture(t, {
    wrap: (hook) => ({
      ...hook,
      recheck: () => {
        throw new Error(FAIL.changed);
      },
    }),
  });
  const refused = await receiptOf(t, provider, target);
  assert.equal(refused.failureCheck, 'operator-baseline-changed');
  assert.deepEqual(refused.preimage, {
    version: named.id,
    deployment: deployment.id,
    operatorBaselineSha: PRIOR,
  });
  assert.equal(uploadRan(), false);
});
