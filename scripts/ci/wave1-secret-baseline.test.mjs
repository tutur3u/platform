// A wave-1 serving version that GH-446 secret writes made from a pipeline
// upload: admitted through the shared bounded walk for ANY app (Mail here,
// not Finance), with the serving version kept as the restore target.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SECRET_CHAIN_CAP,
  SECRET_CHAIN_FAILURES as FAIL,
} from './gh446-secret-chain.mjs';
import {
  baselineServingProof,
  markerVersionFingerprint,
} from './wave1-native-history-baseline.mjs';
import {
  assertNoEarlierUpload,
  uploadStepName,
} from './wave1-native-production-history.mjs';
import { receiptVersionKey } from './wave1-native-publication-receipt.mjs';
import { provenLiveSha } from './wave1-production-supersede.mjs';
import { servingProof } from './wave1-secret-baseline.mjs';

const APP = 'mail';
const WORKER = 'tuturuuu-mail';
const sha = 'a'.repeat(40);
const releasedSha = 'b'.repeat(40);
const idOf = (n) =>
  `00000000-0000-4000-8000-0000000b${String(n).padStart(4, '0')}`;
const refusal = (text) =>
  new RegExp(`^(?:Assertion)?Error[^:]*: ${text}$`, 'u');

function release() {
  return {
    id: idOf(0),
    number: 40,
    annotations: {
      'workers/message': releasedSha,
      'workers/tag': 'd'.repeat(64),
      'workers/triggered_by': 'version_upload',
    },
    metadata: { created_on: '2026-12-17T10:00:00Z', source: 'api' },
    resources: {
      bindings: [
        { name: 'APP_ENV', type: 'plain_text', text: 'production' },
        { name: 'TOKEN', type: 'secret_text' },
        { name: 'ASSETS', type: 'assets' },
      ],
      script: { etag: 'etag-release', handlers: ['fetch'] },
      script_runtime: {
        compatibility_date: '2026-11-01',
        compatibility_flags: ['nodejs_compat'],
        usage_model: 'standard',
      },
    },
  };
}

const WRITTEN = [
  'APP_COORDINATION_TOKEN_NEXT_SECRET',
  'APP_COORDINATION_TOKEN_SIGNER',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_KEY',
  'TUTURUUU_APP_COORDINATION_SECRET',
];

/** The release and `count` secret writes; edit(versions) before listing. */
function chain({ count = 2, edit = () => {} } = {}) {
  const versions = [release()];
  for (let step = 1; step <= count; step += 1) {
    const value = structuredClone(versions.at(-1));
    value.id = idOf(step);
    value.number += 1;
    value.annotations = { 'workers/triggered_by': 'secret' };
    value.metadata = { created_on: '2026-12-19T09:00:00Z', source: 'api' };
    value.resources.bindings.push({
      name: WRITTEN[(step - 1) % WRITTEN.length],
      type: 'secret_text',
    });
    versions.push(value);
  }
  edit(versions);
  const serving = versions.at(-1);
  // An inactive upload above the serving version, as after a rollback.
  const newer = { id: idOf(90), number: serving.number + 1 };
  return {
    versions,
    serving,
    rollback: {
      id: '00000000-0000-4000-8000-0000000bd001',
      versions: [{ version_id: serving.id, percentage: 100 }],
    },
    versionItems: [
      newer,
      ...versions.map(({ id, number }) => ({ id, number })).reverse(),
    ],
    observedVersions: [...versions].reverse(),
  };
}

const proofOf = (value) =>
  servingProof({
    rollback: value.rollback,
    versionItems: value.versionItems,
    observedVersions: value.observedVersions,
  });

for (const count of [1, 2, 3, SECRET_CHAIN_CAP]) {
  test(`a Mail serving version ${count} secret write(s) above its upload walks back to that upload`, async () => {
    const value = chain({ count });
    const proof = await proofOf(value);
    assert.deepEqual(proof, {
      servingSourceSha: null,
      secretRelease: {
        servingId: value.serving.id,
        releaseId: idOf(0),
        sha: releasedSha,
      },
    });
  });
}

test('an annotated serving version keeps today’s proof and walks nothing', async () => {
  const value = chain({ count: 0 });
  assert.deepEqual(await proofOf(value), { servingSourceSha: releasedSha });
});

test('an unannotated, non-secret serving version is left to today’s refusal', async () => {
  const value = chain({
    edit: (versions) => {
      versions.at(-1).annotations = { 'workers/triggered_by': 'upload' };
    },
  });
  assert.deepEqual(await proofOf(value), { servingSourceSha: null });
});

const refusals = [
  [
    'a non-secret step inside the chain',
    (versions) => {
      versions[1].annotations = { 'workers/triggered_by': 'upload' };
    },
    FAIL.release,
  ],
  [
    'an unlisted secret name',
    (versions) => {
      versions.at(-1).resources.bindings.push({
        name: 'OTHER_SECRET',
        type: 'secret_text',
      });
    },
    FAIL.secretName,
  ],
  [
    'a plain_text change',
    (versions) => {
      versions.at(-1).resources.bindings[0].text = 'staging';
    },
    FAIL.bindings,
  ],
  [
    'a listed name that is not secret_text',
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
    'a runtime change',
    (versions) => {
      versions.at(-1).resources.script_runtime.usage_model = 'unbound';
    },
    FAIL.runtime,
  ],
  [
    'an extra resources key on the release',
    (versions) => {
      versions[0].resources.routes = ['evil.example/*'];
    },
    FAIL.shape,
  ],
  [
    'a release without a seal digest',
    (versions) => {
      delete versions[0].annotations['workers/tag'];
    },
    FAIL.release,
  ],
];
// Module equality is the script etag: a change on ANY step refuses.
for (let step = 0; step <= 2; step += 1)
  refusals.push([
    `an etag change on version ${step} of the chain`,
    (versions) => {
      versions[step].resources.script.etag = 'etag-other';
    },
    FAIL.script,
  ]);

for (const [name, edit, text] of refusals)
  test(`the walk refuses ${name}`, async () => {
    await assert.rejects(proofOf(chain({ edit })), refusal(text));
  });

test(`the walk refuses more than ${SECRET_CHAIN_CAP} secret writes`, async () => {
  await assert.rejects(
    proofOf(chain({ count: SECRET_CHAIN_CAP + 1 })),
    refusal(FAIL.cap)
  );
});

test('the walk refuses a gap in the listed chain', async () => {
  const value = chain();
  value.versionItems.splice(2, 1);
  await assert.rejects(proofOf(value), refusal(FAIL.contiguous));
});

test('the walk refuses a serving version missing from the listing', async () => {
  const value = chain();
  value.versionItems = value.versionItems.filter(
    ({ id }) => id !== value.serving.id
  );
  await assert.rejects(proofOf(value), refusal(FAIL.listing));
});

// The history walk: an earlier accepted Mail upload wrote the release.
const acceptedRun = 122;
function history(secretRelease, { receiptSha = releasedSha, rollback } = {}) {
  const receipt = {
    schema: 2,
    app: APP,
    worker: WORKER,
    sha: receiptSha,
    runId: String(acceptedRun),
    runAttempt: '1',
    state: 'accepted-private',
    digest: 'c'.repeat(64),
  };
  receipt.versionFingerprint = receiptVersionKey(receipt, idOf(0));
  const job = (run, status, conclusion) => ({
    name: `publish-${APP}`,
    run_id: run,
    run_attempt: 1,
    status,
    conclusion,
    steps: [
      {
        name: uploadStepName,
        status,
        conclusion,
        started_at: status === 'completed' ? '2026-12-17T09:59:00Z' : null,
      },
    ],
  });
  const fetcher = async (url) => {
    if (url.includes('/jobs?')) {
      const jobs = url.includes('/123/')
        ? [job(123, 'in_progress', null)]
        : [job(acceptedRun, 'completed', 'success')];
      return Response.json({ total_count: 1, jobs });
    }
    if (url.includes('/artifacts?'))
      return Response.json({
        total_count: 1,
        artifacts: [
          {
            id: 9,
            name: `wave1-${APP}-production-publication-${releasedSha}-${acceptedRun}-1`,
            expired: false,
          },
        ],
      });
    return Response.json({
      total_count: 2,
      workflow_runs: [
        { id: 123, head_sha: sha, head_branch: 'production', run_attempt: 1 },
        {
          id: acceptedRun,
          head_sha: receiptSha,
          head_branch: 'production',
          run_attempt: 1,
        },
      ],
    });
  };
  return assertNoEarlierUpload({
    env: {
      GITHUB_REPOSITORY: 'fixture/repo',
      GITHUB_TOKEN: 'fixture',
      GITHUB_RUN_ID: '123',
      GITHUB_RUN_ATTEMPT: '1',
    },
    sha,
    app: APP,
    worker: WORKER,
    rollback,
    fetcher,
    readReceipt: async () => receipt,
    secretRelease,
  });
}

test('the history walk accepts the walked release and keeps the serving version as baseline and restore target', async (t) => {
  const value = chain();
  const { secretRelease } = await proofOf(value);
  const rollbackBefore = structuredClone(value.rollback);
  const baseline = await history(secretRelease, { rollback: value.rollback });
  assert.deepEqual(baseline, { versionId: value.serving.id, sha: releasedSha });
  assert.notEqual(baseline.versionId, idOf(0));
  // The restore target (the rollback deployment) is untouched.
  assert.deepEqual(value.rollback, rollbackBefore);
  // supersede's serving-SHA proof, unmodified, accepts it.
  const live = await provenLiveSha({
    deployment: value.rollback,
    readVersion: async (id) =>
      value.observedVersions.find((version) => version.id === id),
    baseline,
  });
  assert.equal(live, releasedSha);
  t.diagnostic(`restore target ${value.rollback.versions[0].version_id}`);
});

test('without the walk the same history refuses as today', async () => {
  const value = chain();
  await assert.rejects(
    history(undefined, { rollback: value.rollback }),
    /Earlier accepted version is not the rollback baseline/u
  );
});

test('a walked release for another serving version, or a split rollout, proves nothing', async () => {
  const value = chain();
  const { secretRelease } = await proofOf(value);
  await assert.rejects(
    history(
      { ...secretRelease, servingId: idOf(77) },
      { rollback: value.rollback }
    ),
    /Earlier accepted version is not the rollback baseline/u
  );
  await assert.rejects(
    history(secretRelease, {
      rollback: {
        versions: [
          { version_id: value.serving.id, percentage: 50 },
          { version_id: idOf(78), percentage: 50 },
        ],
      },
    }),
    /Earlier accepted version is not the rollback baseline/u
  );
});

test('a walked release whose SHA differs from the receipt proves nothing', async () => {
  const value = chain();
  const { secretRelease } = await proofOf(value);
  await assert.rejects(
    history(
      { ...secretRelease, sha: 'e'.repeat(40) },
      { rollback: value.rollback }
    ),
    /Earlier accepted version is not the rollback baseline/u
  );
});

// The owner-baseline proof fingerprints the release, returns the serving id.
const marker = {
  app: APP,
  worker: WORKER,
  servingSha: releasedSha,
  cutoffRun: 120,
  cutoffAttempt: 1,
};
marker.versionFingerprint = markerVersionFingerprint(marker, idOf(0));

test('the owner-baseline proof accepts the walked release and returns the serving id', async () => {
  const value = chain();
  const { secretRelease } = await proofOf(value);
  const proof = baselineServingProof(
    marker,
    value.rollback,
    null,
    secretRelease
  );
  assert.equal(proof.versionId, value.serving.id);
  assert.equal(proof.sha, releasedSha);
});

test('the owner-baseline proof refuses without the walk or with another SHA', async () => {
  const value = chain();
  const { secretRelease } = await proofOf(value);
  assert.throws(
    () => baselineServingProof(marker, value.rollback, null, undefined),
    /serving-version-mismatch/u
  );
  assert.throws(
    () =>
      baselineServingProof(marker, value.rollback, null, {
        ...secretRelease,
        sha: 'e'.repeat(40),
      }),
    /serving-version-mismatch/u
  );
});
