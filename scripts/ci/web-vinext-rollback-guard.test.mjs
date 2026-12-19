// GH-446 rollback floor guard for the web-vinext families (Desk e E195(3),
// E218c, GH-1656): the decision, the publish-failure restore, the operator
// rollback, and mutants of each wiring.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  ROLLBACK_SIGNER_SECRET,
  ROLLBACK_SOURCE_FLOOR,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { restoreWebVersion } from './web-vinext-hosted-rollback.mjs';
import {
  vinextRestoreAllowed,
  vinextRollbackGuard,
} from './web-vinext-rollback-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHA = 'a'.repeat(40);
const BEFORE = 'b'.repeat(40);
const DIGEST = `sha256:${'c'.repeat(64)}`;
const SIGNED = {
  resources: {
    bindings: [{ type: 'secret_text', name: ROLLBACK_SIGNER_SECRET }],
  },
};
const UNSIGNED = { resources: { bindings: [] } };
const refused = (error) => {
  assert.ok(error instanceof RollbackRefusedError, String(error));
  assert.match(error.message, /Nothing was rolled back/);
  return true;
};

function decision({
  status = 'ahead',
  detail = SIGNED,
  compare,
  readFails,
} = {}) {
  const reads = { compare: [], version: [] };
  const guard = vinextRollbackGuard({
    token: 'gh-fixture',
    fetcher: async (url, options) => {
      reads.compare.push(url);
      assert.equal(options.headers.Authorization, 'Bearer gh-fixture');
      if (compare) return compare(url);
      return Response.json(comparisonFor(url, status));
    },
    provider: {
      version: async (family, id) => {
        reads.version.push([family, id]);
        if (readFails) throw new Error('version read failed');
        return detail;
      },
    },
  });
  return { reads, guard };
}

const ask = { family: 'api-core', sourceSha: BEFORE, versionId: 'preimage' };

// The floor itself compares identical; a descendant compares ahead.
for (const [status, sourceSha] of [
  ['ahead', BEFORE],
  ['identical', ROLLBACK_SOURCE_FLOOR],
])
  test(`the vinext guard allows a signed pre-image ${status} of the floor`, async () => {
    const d = decision({ status });
    await d.guard({ ...ask, sourceSha });
    assert.equal(d.reads.compare.length, 1);
    assert.ok(
      d.reads.compare[0].includes(
        `/compare/${ROLLBACK_SOURCE_FLOOR}...${sourceSha}`
      )
    );
    assert.deepEqual(d.reads.version, [['api-core', 'preimage']]);
  });

for (const [name, setup, request = ask] of [
  ['a pre-image behind the floor', { status: 'behind' }],
  ['a pre-image diverged from the floor', { status: 'diverged' }],
  ['a pre-image without the signer', { detail: UNSIGNED }],
  [
    'a plain-text signer',
    {
      detail: {
        resources: {
          bindings: [{ type: 'plain_text', name: ROLLBACK_SIGNER_SECRET }],
        },
      },
    },
  ],
  ['an unreadable pre-image version', { readFails: true }],
  [
    'a failed compare request',
    {
      compare: () => {
        throw new TypeError('network down');
      },
    },
  ],
  [
    'a compare error response',
    {
      compare: () => Response.json({ message: 'Not Found' }, { status: 404 }),
    },
  ],
  ['a malformed source SHA', {}, { ...ask, sourceSha: 'main' }],
  ['a missing source SHA', {}, { ...ask, sourceSha: undefined }],
  ['a missing version id', {}, { ...ask, versionId: undefined }],
])
  test(`the vinext guard refuses ${name}`, async () => {
    await assert.rejects(decision(setup).guard(request), refused);
  });

test('the vinext guard reads no version for a source below the floor', async () => {
  const d = decision({ status: 'behind' });
  await assert.rejects(d.guard(ask), refused);
  assert.deepEqual(d.reads.version, []);
});

// The publish-failure restore decision.
const before = { sha: BEFORE, version: { id: 'preimage' } };
const stageShares = { preimage: 100, candidate: 0 };
function restoreCase(versions, guard) {
  const statuses = [];
  const asked = [];
  const state = { target: { family: 'api-core' }, before, evidence: {} };
  return {
    state,
    statuses,
    asked,
    run: () =>
      vinextRestoreAllowed({
        state,
        current: { id: 'deployment', versions },
        stageShares,
        status: (_, value) => statuses.push(value),
        guard: async (request) => {
          asked.push(request);
          return guard(request);
        },
      }),
  };
}
const promoted = [{ version_id: 'candidate', percentage: 100 }];

test('restoring over the run’s own 0% stage never asks the guard', async () => {
  const c = restoreCase(
    [
      { version_id: 'candidate', percentage: 0 },
      { version_id: 'preimage', percentage: 100 },
    ],
    () => assert.fail('the guard was asked')
  );
  assert.equal(await c.run(), true);
  assert.deepEqual(c.asked, []);
});

for (const [name, versions] of [
  ['a promoted candidate', promoted],
  [
    'a split that only resembles the stage',
    [
      { version_id: 'preimage', percentage: 99 },
      { version_id: 'candidate', percentage: 1 },
    ],
  ],
  ['the pre-image alone', [{ version_id: 'preimage', percentage: 100 }]],
])
  test(`restoring over ${name} asks the guard for the pre-image`, async () => {
    const c = restoreCase(versions, async () => {});
    assert.equal(await c.run(), true);
    assert.deepEqual(c.asked, [ask]);
  });

test('a refused restore writes nothing and marks the family', async () => {
  const c = restoreCase(promoted, decision({ detail: UNSIGNED }).guard);
  assert.equal(await c.run(), false);
  assert.deepEqual(c.statuses, ['rollback-refused']);
  assert.match(c.state.evidence.rollbackRefusal, /does not bind/);
});

test('an error other than a refusal propagates to reconciliation', async () => {
  const c = restoreCase(promoted, () => {
    throw new Error('provider broke');
  });
  await assert.rejects(c.run(), /provider broke/);
  assert.deepEqual(c.statuses, []);
});

// The real publisher, end to end, with a faked provider.
function release(
  t,
  { stagedSmokeFails = false, rollbackGuard, main = publishFamilies } = {}
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vinext-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'work');
  fs.mkdirSync(directory);
  const receiptPath = path.join(root, 'receipt.json');
  const target = { family: 'api-core', digest: DIGEST, seal: { sha: SHA } };
  const version = {
    id: 'preimage',
    annotations: {
      'workers/tag': '',
      'workers/message': `vinext api-core ${BEFORE}`,
    },
  };
  let current = {
    id: 'baseline',
    versions: [{ version_id: 'preimage', percentage: 100 }],
  };
  const traffic = [];
  const provider = {
    snapshot: async () => ({ deployment: current, version, sha: BEFORE }),
    active: async () => current,
    verifyActive: async () => {},
    upload: async () => ({ id: 'candidate' }),
    parity: async () => {},
    smoke: async (_, __, override) => {
      if (override ? stagedSmokeFails : !stagedSmokeFails)
        throw new Error('canonical identity differs');
    },
    assign: async (_, expected, shares, marker, hooks = {}) => {
      assert.equal(expected.id, current.id);
      hooks.onSending?.();
      traffic.push(shares);
      current = {
        id: `deployment-${traffic.length}`,
        annotations: { 'workers/message': marker },
        versions: Object.entries(shares).map(([version_id, percentage]) => ({
          version_id,
          percentage,
        })),
      };
      hooks.onAccepted?.(current.id);
      return current;
    },
  };
  return {
    traffic,
    active: () => current,
    execute: () =>
      main(
        { sha: SHA, runId: '1', mainPushObservedAt: null, targets: [target] },
        {
          provider,
          directory,
          receiptPath,
          checkPin: () => {},
          runIdentity: '123',
          ...(rollbackGuard && { rollbackGuard }),
        }
      ),
    status: () =>
      JSON.parse(fs.readFileSync(receiptPath, 'utf8')).families['api-core']
        .status,
  };
}
const STAGE = { preimage: 100, candidate: 0 };
const PROMOTE = { candidate: 100 };
const ROLLBACK = { preimage: 100 };
const unsignedGuard = () => decision({ detail: UNSIGNED }).guard;

test('a failed live smoke keeps the candidate when the guard refuses', async (t) => {
  const r = release(t, { rollbackGuard: unsignedGuard() });
  await assert.rejects(r.execute());
  assert.deepEqual(r.traffic, [STAGE, PROMOTE]);
  assert.deepEqual(r.active().versions, [
    { version_id: 'candidate', percentage: 100 },
  ]);
  assert.equal(r.status(), 'rollback-refused');
});

test('the publisher refuses by default when no guard is wired in', async (t) => {
  const r = release(t);
  await assert.rejects(r.execute());
  assert.deepEqual(r.traffic, [STAGE, PROMOTE]);
  assert.equal(r.status(), 'rollback-refused');
});

test('a failed live smoke rolls back when the guard allows', async (t) => {
  const r = release(t, { rollbackGuard: decision().guard });
  await assert.rejects(r.execute());
  assert.deepEqual(r.traffic, [STAGE, PROMOTE, ROLLBACK]);
  assert.equal(r.status(), 'rolled-back');
});

test('a failed staged smoke unstages without asking the guard', async (t) => {
  const r = release(t, {
    stagedSmokeFails: true,
    rollbackGuard: () => assert.fail('the guard was asked'),
  });
  await assert.rejects(r.execute());
  assert.deepEqual(r.traffic, [STAGE, ROLLBACK]);
  assert.equal(r.status(), 'rolled-back');
});

// The operator rollback (VINEXT_ROLLBACK_RUN_ID).
function operatorRollback() {
  const plan = {
    runId: '123',
    family: 'api-core',
    releasedSha: SHA,
    activeDeployment: 'promotion',
    activeVersion: 'released',
    priorVersion: 'prior',
  };
  const records = [];
  const writes = [];
  let active = {
    id: 'promotion',
    versions: [{ version_id: 'released', percentage: 100 }],
  };
  const provider = {
    active: async () => active,
    versionIdentity: async (_, id) => (id === 'prior' ? BEFORE : SHA),
    assign: async (_, __, shares, ___, { onAccepted }) => {
      writes.push(shares);
      active = {
        id: 'restoration',
        versions: [{ version_id: 'prior', percentage: 100 }],
      };
      onAccepted(active.id);
      return active;
    },
    smoke: async () => {},
  };
  return {
    records,
    writes,
    run: (...guard) =>
      restoreWebVersion(
        plan,
        provider,
        (record) => records.push(record),
        undefined,
        ...guard
      ),
  };
}

test('the operator rollback refuses an unsigned prior version before any write', async () => {
  const o = operatorRollback();
  await assert.rejects(o.run(unsignedGuard()), refused);
  assert.deepEqual(o.writes, []);
  assert.deepEqual(
    o.records.map(({ status }) => status),
    ['refused']
  );
});

test('the operator rollback refuses by default when no guard is wired in', async () => {
  const o = operatorRollback();
  await assert.rejects(o.run(), refused);
  assert.deepEqual(o.writes, []);
});

test('the operator rollback asks about the prior version and its source', async () => {
  const o = operatorRollback();
  const asked = [];
  await o.run(async (request) => asked.push(request));
  assert.deepEqual(asked, [
    { family: 'api-core', sourceSha: BEFORE, versionId: 'prior' },
  ]);
  assert.deepEqual(o.writes, [{ prior: 100 }]);
  assert.deepEqual(
    o.records.map(({ status }) => status),
    ['armed', 'accepted', 'verified']
  );
});

// Mutants: a copy of one real module with one line changed, importing its
// real siblings, must let the refused scenario through.
const mutantDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'vinext-guard-mutant-')
);
test.after(() => fs.rmSync(mutantDir, { recursive: true, force: true }));
let mutants = 0;
async function mutant(file, from, to) {
  const source = fs.readFileSync(path.join(HERE, file), 'utf8');
  assert.equal(
    source.split(from).length,
    2,
    `mutation site must be unique: ${from}`
  );
  const mutated = source
    .replace(from, to)
    .replace(
      /from '\.\/([^']+)'/gu,
      (_, name) => `from '${pathToFileURL(path.join(HERE, name)).href}'`
    );
  mutants += 1;
  const copy = path.join(mutantDir, `${mutants}-${file}`);
  fs.writeFileSync(copy, mutated);
  return import(pathToFileURL(copy).href);
}

test('mutant publisher that ignores a refusal rolls back an unsigned pre-image', async (t) => {
  const m = await mutant(
    'web-vinext-hosted-publish.mjs',
    '      if (!allowed) return;\n',
    ''
  );
  const r = release(t, {
    rollbackGuard: unsignedGuard(),
    main: m.publishFamilies,
  });
  await assert.rejects(r.execute());
  assert.deepEqual(r.traffic, [STAGE, PROMOTE, ROLLBACK]);
});

test('mutant publisher whose default allows rolls back with no guard wired in', async (t) => {
  const m = await mutant(
    'web-vinext-hosted-publish.mjs',
    'rollbackGuard = refuseUnguardedRollback,',
    'rollbackGuard = async () => {},'
  );
  const r = release(t, { main: m.publishFamilies });
  await assert.rejects(r.execute());
  assert.deepEqual(r.traffic, [STAGE, PROMOTE, ROLLBACK]);
});

test('mutant restore decision that treats every split as the stage skips the guard', async (t) => {
  const g = await mutant(
    'web-vinext-rollback-guard.mjs',
    'if (split(current.versions) === split(stage)) return true;',
    'if (true) return true;'
  );
  const c = restoreCase(promoted, () => assert.fail('unreachable'));
  const allowed = await g.vinextRestoreAllowed({
    state: c.state,
    current: { id: 'deployment', versions: promoted },
    stageShares,
    status: () => {},
    guard: unsignedGuard(),
  });
  assert.equal(allowed, true);
});

test('mutant guard that accepts every compare status allows a pre-image behind the floor', async () => {
  const g = await mutant(
    'web-vinext-rollback-guard.mjs',
    "return ['ahead', 'identical'].includes(comparison.status);",
    'return true;'
  );
  await g.vinextRollbackGuard({
    token: 'gh-fixture',
    fetcher: async (url) => Response.json(comparisonFor(url, 'behind')),
    provider: { version: async () => SIGNED },
  })(ask);
});

test('mutant operator rollback whose default allows writes with no guard wired in', async () => {
  const m = await mutant(
    'web-vinext-hosted-rollback.mjs',
    'rollbackGuard = refuseUnguardedRollback',
    'rollbackGuard = async () => {}'
  );
  const o = operatorRollback();
  const plan = {
    runId: '123',
    family: 'api-core',
    releasedSha: SHA,
    activeDeployment: 'promotion',
    activeVersion: 'released',
    priorVersion: 'prior',
  };
  let active = {
    id: 'promotion',
    versions: [{ version_id: 'released', percentage: 100 }],
  };
  await m.restoreWebVersion(
    plan,
    {
      active: async () => active,
      versionIdentity: async (_, id) => (id === 'prior' ? BEFORE : SHA),
      assign: async (_, __, shares, ___, { onAccepted }) => {
        o.writes.push(shares);
        active = {
          id: 'restoration',
          versions: [{ version_id: 'prior', percentage: 100 }],
        };
        onAccepted(active.id);
        return active;
      },
      smoke: async () => {},
    },
    () => {}
  );
  assert.deepEqual(o.writes, [{ prior: 100 }]);
});
