import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import {
  assertResolvedVersionsAbsent,
  isResolvedFailedNoWrite,
  matchesFailedNoWriteResolution,
  matchesRefusedBeforeWriteResolution,
  matchesUploadedNotServingResolution,
  matchesUploadedNotServingVersion,
  resolvedUploadedNotServingIds,
  uploadStepName,
} from './wave1-native-production-resolution.mjs';
import {
  isMinimizedReceipt,
  noWriteRollbackFingerprint,
} from './wave1-native-publication-receipt.mjs';

const RECEIPT_BASELINE = {
  deployment: 'e77a63b0-ec5d-46bf-bb89-b1829066ba90',
  version: '1a7cbbd0-d3a2-415f-8b75-890a1412c3f0',
};
// Live rollback captured in the 28 November 2026 read-only pre-publication capture.
const CURRENT_BASELINE = {
  deployment: 'eb610155-8e35-4fea-89df-3ec80c1be5c6',
  version: '808c2f3b-9979-4ccc-92a3-879043f25163',
};
const reviewedRecords = JSON.parse(
  readFileSync(
    new URL('./wave1-native-production-resolutions.json', import.meta.url),
    'utf8'
  )
);

function originalFixture() {
  const resolution = {
    outcome: 'failed-no-write',
    repository: 'tutur3u/platform',
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    runId: '40413173161',
    runAttempt: '1',
    sha: 'ac8beee09e9700b453a55e193db5957985e01956',
    digest: '2116459bf121f09a7a714889d13d291a9823b451285747602a67eb0e50435b97',
    receiptBaselineDeploymentId: RECEIPT_BASELINE.deployment,
    receiptBaselineVersionId: RECEIPT_BASELINE.version,
    currentBaselineDeploymentId: CURRENT_BASELINE.deployment,
    currentBaselineVersionId: CURRENT_BASELINE.version,
  };
  // Each external object is independent. A mutated receipt cannot rewrite a job or run.
  const context = {
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_RUN_ID: '40413173163',
    },
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    run: {
      id: 40413173161,
      head_sha: 'ac8beee09e9700b453a55e193db5957985e01956',
    },
    job: { run_id: 40413173161, run_attempt: 1 },
    receipt: {
      app: 'calendar',
      worker: 'tuturuuu-calendar',
      runId: '40413173161',
      runAttempt: '1',
      sha: 'ac8beee09e9700b453a55e193db5957985e01956',
      digest:
        '2116459bf121f09a7a714889d13d291a9823b451285747602a67eb0e50435b97',
      state: 'pending',
      rollback: {
        id: RECEIPT_BASELINE.deployment,
        versions: [{ version_id: RECEIPT_BASELINE.version, percentage: 100 }],
      },
    },
    rollback: {
      id: CURRENT_BASELINE.deployment,
      versions: [{ version_id: CURRENT_BASELINE.version, percentage: 100 }],
    },
  };
  return { resolution, context };
}

function replayFixture() {
  const p = originalFixture();
  p.resolution = {
    ...p.resolution,
    runId: '40428329193',
    sha: '766c457a4c17797c6b62bb4a8a5c607bdfa0b91b',
    digest: '6dec01d9d95a94cfe543afddc402ea15cb4b1018d03fd335aaca08463b2ba51b',
  };
  p.context.env.GITHUB_RUN_ID = '40428329195';
  p.context.run = {
    id: 40428329193,
    head_sha: '766c457a4c17797c6b62bb4a8a5c607bdfa0b91b',
  };
  p.context.job = { run_id: 40428329193, run_attempt: 1 };
  p.context.receipt = {
    ...p.context.receipt,
    runId: '40428329193',
    sha: '766c457a4c17797c6b62bb4a8a5c607bdfa0b91b',
    digest: '6dec01d9d95a94cfe543afddc402ea15cb4b1018d03fd335aaca08463b2ba51b',
  };
  return p;
}

// Finance run 49732032565 attempt 1: cf aborted on last_deployed_from=api in its
// services read, before any asset session or version POST. The receipt is the
// retained one, byte for byte; the baseline it captured still serves.
const FINANCE_NO_WRITE = {
  runId: '49732032565',
  sha: '1d516f52bfb98f714edfeed4d911f334a5a168d1',
  digest: 'a311f130e91c9367b01d316f4431b2cf474c78495baca1ed191138d3b37e6ca7',
  deployment: '63ab6cfd-4061-449e-b682-12ae8dd1be5c',
  version: '07a6dca1-64dc-419c-a177-7d9f43b1e7ab',
  fingerprint:
    'e41fb735c3986fa22fc90aa0d8f0d6c13f13cedbbd8744a0abd521fee099d8e4',
};
const financeNoWriteRecords = reviewedRecords.filter(
  (r) => r.outcome === 'failed-no-write' && r.app === 'finance'
);

function financeNoWriteFixture() {
  const [resolution] = financeNoWriteRecords.map((r) => structuredClone(r));
  const context = {
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_RUN_ID: '49732040000',
    },
    app: 'finance',
    worker: 'tuturuuu-finance',
    run: { id: 49732032565, head_sha: FINANCE_NO_WRITE.sha },
    job: { run_id: 49732032565, run_attempt: 1 },
    receipt: {
      schema: 2,
      app: 'finance',
      worker: 'tuturuuu-finance',
      sha: FINANCE_NO_WRITE.sha,
      runId: FINANCE_NO_WRITE.runId,
      runAttempt: '1',
      state: 'pending',
      digest: FINANCE_NO_WRITE.digest,
      versionRecorded: false,
      rollbackFingerprint: FINANCE_NO_WRITE.fingerprint,
    },
    rollback: {
      id: FINANCE_NO_WRITE.deployment,
      versions: [{ version_id: FINANCE_NO_WRITE.version, percentage: 100 }],
    },
  };
  return { resolution, context };
}

// A minimized receipt proves its baseline by fingerprint over its own
// identity. Cases that change that identity re-derive it, so each case is
// refused by its own conjunct alone.
function receiptBaselineFingerprint(p, deployment, version) {
  return noWriteRollbackFingerprint(p.context.receipt, {
    id: deployment ?? p.resolution.receiptBaselineDeploymentId,
    versions: [
      {
        version_id: version ?? p.resolution.receiptBaselineVersionId,
        percentage: 100,
      },
    ],
  });
}

/** Build the observed context for one record, exactly as the history reader would. */
function contextFor(record) {
  const runId = Number(record.runId);
  return {
    env: {
      GITHUB_REPOSITORY: record.repository,
      GITHUB_RUN_ID: String(runId + 2),
    },
    app: record.app,
    worker: record.worker,
    run: { id: runId, head_sha: record.sha },
    job: { run_id: runId, run_attempt: Number(record.runAttempt) },
    receipt: {
      app: record.app,
      worker: record.worker,
      runId: record.runId,
      runAttempt: record.runAttempt,
      sha: record.sha,
      digest: record.digest,
      state: 'pending',
      rollback: {
        id: record.receiptBaselineDeploymentId,
        versions: [
          { version_id: record.receiptBaselineVersionId, percentage: 100 },
        ],
      },
    },
    rollback: {
      id: record.currentBaselineDeploymentId,
      versions: [
        { version_id: record.currentBaselineVersionId, percentage: 100 },
      ],
    },
  };
}

for (const [runId, fixture] of [
  ['40413173161', originalFixture],
  ['40428329193', replayFixture],
  [FINANCE_NO_WRITE.runId, financeNoWriteFixture],
]) {
  test(`all exact identities match the reviewed resolution (${runId})`, () => {
    const { resolution, context } = fixture();
    assert.equal(matchesFailedNoWriteResolution(resolution, context), true);
    assert.equal(isResolvedFailedNoWrite(context), true);
  });

  test(`legacy baseline keys refuse even when every split baseline matches (${runId})`, () => {
    const { resolution, context } = fixture();
    // The split predicates all pass here; only the legacy-key predicate can refuse.
    const legacy = {
      ...resolution,
      baselineDeploymentId: RECEIPT_BASELINE.deployment,
      baselineVersionId: RECEIPT_BASELINE.version,
    };
    assert.equal(matchesFailedNoWriteResolution(legacy, context), false);
  });

  const cases = [
    [
      'outcome',
      ({ resolution: r }) => {
        r.outcome = 'accepted';
      },
    ],
    [
      'repository',
      ({ context: c }) => {
        c.env.GITHUB_REPOSITORY = 'other/repo';
      },
    ],
    [
      'original-run exclusion',
      ({ context: c }) => {
        c.env.GITHUB_RUN_ID = String(c.run.id);
      },
    ],
    [
      'requested app',
      ({ context: c }) => {
        c.app = 'mail';
        c.receipt.app = 'mail';
      },
    ],
    [
      'receipt app',
      ({ context: c }) => {
        c.receipt.app = 'mail';
      },
    ],
    [
      'requested Worker',
      ({ context: c }) => {
        c.worker = 'tuturuuu-mail';
        c.receipt.worker = 'tuturuuu-mail';
      },
    ],
    [
      'receipt Worker',
      ({ context: c }) => {
        c.receipt.worker = 'tuturuuu-mail';
      },
    ],
    [
      'run id',
      ({ context: c }) => {
        c.run.id = 40413173160;
      },
    ],
    [
      'job run id',
      ({ context: c }) => {
        c.job.run_id = 40413173160;
      },
    ],
    [
      'receipt run id',
      ({ context: c }) => {
        c.receipt.runId = '40413173160';
      },
    ],
    [
      'job attempt',
      ({ context: c }) => {
        c.job.run_attempt = 2;
      },
    ],
    [
      'receipt attempt',
      ({ context: c }) => {
        c.receipt.runAttempt = '2';
      },
    ],
    [
      'run SHA',
      ({ context: c }) => {
        c.run.head_sha = 'b'.repeat(40);
      },
    ],
    [
      'receipt SHA',
      ({ context: c }) => {
        c.receipt.sha = 'b'.repeat(40);
      },
    ],
    [
      'receipt digest',
      ({ context: c }) => {
        c.receipt.digest = 'b'.repeat(64);
      },
    ],
    [
      'pending state',
      ({ context: c }) => {
        c.receipt.state = 'failed';
      },
    ],
    [
      'absent versionId',
      ({ context: c }) => {
        if (isMinimizedReceipt(c.receipt)) c.receipt.versionRecorded = true;
        else c.receipt.versionId = null;
      },
    ],
    [
      'live (current) deployment id',
      ({ context: c }) => {
        c.rollback.id = '22222222-2222-2222-2222-222222222222';
      },
    ],
    [
      'receipt deployment id',
      (p) => {
        const c = p.context;
        if (!isMinimizedReceipt(c.receipt))
          c.receipt.rollback.id = '22222222-2222-2222-2222-222222222222';
        else {
          p.keepFingerprint = true;
          c.receipt.rollbackFingerprint = receiptBaselineFingerprint(
            p,
            '22222222-2222-4222-8222-222222222222'
          );
        }
      },
    ],
    [
      'live (current) version split',
      ({ context: c }) => {
        c.rollback.versions[0].percentage = 99;
      },
    ],
    [
      'receipt version split',
      (p) => {
        const c = p.context;
        if (!isMinimizedReceipt(c.receipt))
          c.receipt.rollback.versions[0].percentage = 99;
        else {
          p.keepFingerprint = true;
          c.receipt.rollbackFingerprint = receiptBaselineFingerprint(
            p,
            undefined,
            '22222222-2222-4222-8222-222222222222'
          );
        }
      },
    ],
    [
      'legacy baseline key present',
      ({ resolution: r }) => {
        r.baselineDeploymentId = RECEIPT_BASELINE.deployment;
        r.baselineVersionId = RECEIPT_BASELINE.version;
      },
    ],
  ];
  for (const [index, [name, mutate]] of cases.entries())
    test(`predicate ${String(index + 1).padStart(2, '0')}: ${name} refuses (${runId})`, () => {
      const p = fixture();
      mutate(p);
      if (isMinimizedReceipt(p.context.receipt) && !p.keepFingerprint)
        p.context.receipt.rollbackFingerprint = receiptBaselineFingerprint(p);
      assert.equal(
        matchesFailedNoWriteResolution(p.resolution, p.context),
        false
      );
    });
}

for (const record of reviewedRecords.filter(
  (r) =>
    r.outcome === 'failed-no-write' &&
    Object.hasOwn(r, 'currentBaselineDeploymentId')
))
  test(`reviewed split record admits only its own identities (${record.runId} ${record.sha.slice(0, 8)})`, () => {
    const context = contextFor(record);
    assert.equal(matchesFailedNoWriteResolution(record, context), true);
    assert.equal(
      matchesFailedNoWriteResolution(record, {
        ...context,
        run: { ...context.run, head_sha: 'b'.repeat(40) },
      }),
      false
    );
  });

for (const record of reviewedRecords.filter(
  (r) => !Object.hasOwn(r, 'currentBaselineDeploymentId')
))
  test(`legacy reviewed record with a stale baseline refuses (${record.runId} ${record.sha.slice(0, 8)})`, () => {
    const stale = {
      ...record,
      receiptBaselineDeploymentId: record.baselineDeploymentId,
      receiptBaselineVersionId: record.baselineVersionId,
      currentBaselineDeploymentId: record.baselineDeploymentId,
      currentBaselineVersionId: record.baselineVersionId,
    };
    assert.equal(
      matchesFailedNoWriteResolution(record, contextFor(stale)),
      false
    );
  });

for (const record of reviewedRecords.filter(
  (r) => r.outcome === 'failed-no-write' && r.app === 'calendar'
)) {
  test(`hosted version carrying a resolved SHA refuses (${record.runId} ${record.sha.slice(0, 8)})`, () => {
    assert.throws(
      () =>
        assertResolvedVersionsAbsent({
          app: 'calendar',
          versions: [{ annotations: { 'workers/message': record.sha } }],
        }),
      /owner reconciliation required/u
    );
  });

  test(`hosted version carrying a resolved digest refuses (${record.runId} ${record.digest.slice(0, 8)})`, () => {
    assert.throws(
      () =>
        assertResolvedVersionsAbsent({
          app: 'calendar',
          versions: [{ annotations: { 'workers/tag': record.digest } }],
        }),
      /owner reconciliation required/u
    );
  });
}

test('the live Calendar version is not a resolved identity', () => {
  assert.doesNotThrow(() =>
    assertResolvedVersionsAbsent({
      app: 'calendar',
      versions: [
        {
          annotations: {
            'workers/message': 'fc1b211e61584277daa83895ab3a61718e091a19',
          },
        },
      ],
    })
  );
});

test('R8: receipt and live baselines accept mixed-case UUIDs', () => {
  const { resolution, context } = originalFixture();
  for (const baseline of [context.receipt.rollback, context.rollback]) {
    baseline.id = baseline.id.toUpperCase();
    baseline.versions[0].version_id =
      baseline.versions[0].version_id.toUpperCase();
  }
  assert.equal(matchesFailedNoWriteResolution(resolution, context), true);
});

// Finance run 49717240784 attempt 1: the pre-write fence refused before the
// receipt left `preflight`, so the retained receipt carries identity only.
const REFUSED = {
  repository: 'tutur3u/platform',
  app: 'finance',
  worker: 'tuturuuu-finance',
  runId: '49717240784',
  runAttempt: '1',
  sha: '52fd2f9f24bd05f41f833dfd8ce6f35d497c6ebf',
  digest: 'de35227a4eeab3b94603ba6c1d1bd1e17a36c642254583222c5dc5c90fa00e79',
};
const refusedRecords = reviewedRecords.filter(
  (r) => r.outcome === 'refused-before-write'
);

function refusedFixture() {
  const [resolution] = refusedRecords.map((record) => structuredClone(record));
  // Each external object is independent, as the history walk reads them.
  const context = {
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_RUN_ID: '49717240790',
    },
    app: 'finance',
    worker: 'tuturuuu-finance',
    run: { id: 49717240784, head_sha: REFUSED.sha },
    job: {
      run_id: 49717240784,
      run_attempt: 1,
      steps: [
        { name: 'Read-only production preflight', conclusion: 'success' },
        { name: uploadStepName, status: 'completed', conclusion: 'failure' },
      ],
    },
    receipt: {
      schema: 2,
      app: 'finance',
      worker: 'tuturuuu-finance',
      sha: REFUSED.sha,
      runId: '49717240784',
      runAttempt: '1',
      state: 'preflight',
    },
  };
  return { resolution, context };
}
const uploadStep = (c) => c.job.steps.find((s) => s.name === uploadStepName);

test('refused-before-write: one reviewed record pins the exact finance run', () => {
  assert.equal(refusedRecords.length, 1);
  const [record] = refusedRecords;
  for (const [key, value] of Object.entries(REFUSED))
    assert.equal(record[key], value, key);
  assert.equal(record.refusal, 'Production ref changed before write');
  assert.ok(!Object.keys(record).some((key) => key.startsWith('baseline')));
});

test('refused-before-write: the exact retained receipt and context match', () => {
  const { resolution, context } = refusedFixture();
  assert.equal(matchesRefusedBeforeWriteResolution(resolution, context), true);
  assert.equal(isResolvedFailedNoWrite(context), true);
  assert.equal(matchesFailedNoWriteResolution(resolution, context), false);
});

// Indexed in the predicate's conjunct order; the mutation harness relies on it.
const refusedCases = [
  [
    'outcome',
    ({ resolution: r }) => {
      r.outcome = 'failed-no-write';
    },
  ],
  [
    'repository',
    ({ context: c }) => {
      c.env.GITHUB_REPOSITORY = 'other/repo';
    },
  ],
  [
    'original-run exclusion',
    ({ context: c }) => {
      c.env.GITHUB_RUN_ID = REFUSED.runId;
    },
  ],
  [
    'requested app',
    ({ context: c }) => {
      c.app = 'mail';
      c.receipt.app = 'mail';
    },
  ],
  [
    'receipt app',
    ({ context: c }) => {
      c.receipt.app = 'mail';
    },
  ],
  [
    'requested Worker',
    ({ context: c }) => {
      c.worker = 'tuturuuu-mail';
      c.receipt.worker = 'tuturuuu-mail';
    },
  ],
  [
    'receipt Worker',
    ({ context: c }) => {
      c.receipt.worker = 'tuturuuu-mail';
    },
  ],
  [
    'run id',
    ({ context: c }) => {
      c.run.id = 49717240783;
    },
  ],
  [
    'job run id',
    ({ context: c }) => {
      c.job.run_id = 49717240783;
    },
  ],
  [
    'receipt run id',
    ({ context: c }) => {
      c.receipt.runId = '49717240783';
    },
  ],
  [
    'job attempt',
    ({ context: c }) => {
      c.job.run_attempt = 2;
    },
  ],
  [
    'receipt attempt',
    ({ context: c }) => {
      c.receipt.runAttempt = '2';
    },
  ],
  [
    'run SHA',
    ({ context: c }) => {
      c.run.head_sha = 'b'.repeat(40);
    },
  ],
  [
    'receipt SHA',
    ({ context: c }) => {
      c.receipt.sha = 'b'.repeat(40);
    },
  ],
  [
    'schema 1 receipt',
    ({ context: c }) => {
      c.receipt.schema = 1;
    },
  ],
  [
    'receipt digest key',
    ({ context: c }) => {
      c.receipt.digest = REFUSED.digest;
    },
  ],
  [
    'pending state',
    ({ context: c }) => {
      c.receipt.state = 'pending';
    },
  ],
  [
    'second upload step',
    ({ context: c }) => {
      c.job.steps.push({ name: uploadStepName, conclusion: 'success' });
    },
  ],
  [
    'successful upload step',
    ({ context: c }) => {
      uploadStep(c).conclusion = 'success';
    },
  ],
  [
    'record without a hosted-version digest',
    ({ resolution: r }) => {
      delete r.digest;
    },
  ],
];
for (const [index, [name, mutate]] of refusedCases.entries())
  test(`refused-before-write predicate ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = refusedFixture();
    mutate(p);
    assert.equal(
      matchesRefusedBeforeWriteResolution(p.resolution, p.context),
      false
    );
    // A mutated record is not the reviewed one; only context mutations reach it.
    if (isDeepStrictEqual(p.resolution, refusedRecords[0]))
      assert.equal(isResolvedFailedNoWrite(p.context), false);
  });

for (const [name, mutate] of [
  ['receipt versionRecorded', (c) => (c.receipt.versionRecorded = false)],
  ['receipt versionFingerprint', (c) => (c.receipt.versionFingerprint = 'x')],
  ['receipt rollbackFingerprint', (c) => (c.receipt.rollbackFingerprint = 'x')],
  ['receipt servingSha', (c) => (c.receipt.servingSha = REFUSED.sha)],
  ['receipt without schema', (c) => delete c.receipt.schema],
  ['receipt without state', (c) => delete c.receipt.state],
  ['superseded state', (c) => (c.receipt.state = 'superseded')],
  ['unknown state', (c) => (c.receipt.state = 'unknown')],
  ['accepted-private state', (c) => (c.receipt.state = 'accepted-private')],
  ['cancelled upload step', (c) => (uploadStep(c).conclusion = 'cancelled')],
  ['timed-out upload step', (c) => (uploadStep(c).conclusion = 'timed_out')],
  ['skipped upload step', (c) => (uploadStep(c).conclusion = 'skipped')],
  ['unfinished upload step', (c) => (uploadStep(c).conclusion = null)],
  [
    'missing upload step',
    (c) => (c.job.steps = c.job.steps.filter((s) => s.name !== uploadStepName)),
  ],
  ['no job steps', (c) => delete c.job.steps],
  ['run id of another run', (c) => (c.run.id = 49717240785)],
])
  test(`refused-before-write: ${name} refuses`, () => {
    const p = refusedFixture();
    mutate(p.context);
    assert.equal(
      matchesRefusedBeforeWriteResolution(p.resolution, p.context),
      false
    );
    assert.equal(isResolvedFailedNoWrite(p.context), false);
  });

test('refused-before-write: no failed-no-write record matches the finance receipt', () => {
  const { context } = refusedFixture();
  for (const record of reviewedRecords)
    assert.equal(matchesFailedNoWriteResolution(record, context), false);
  for (const record of reviewedRecords.filter(
    (r) => r.outcome !== 'refused-before-write'
  ))
    assert.equal(matchesRefusedBeforeWriteResolution(record, context), false);
});

test('refused-before-write: the calendar no-write receipts gain no new match', () => {
  for (const fixture of [originalFixture, replayFixture]) {
    const { context } = fixture();
    for (const record of reviewedRecords)
      assert.equal(matchesRefusedBeforeWriteResolution(record, context), false);
  }
});

for (const [kind, annotation] of [
  ['SHA', { 'workers/message': REFUSED.sha }],
  ['digest', { 'workers/tag': REFUSED.digest }],
]) {
  test(`hosted version carrying a resolved refused-before-write ${kind} refuses (finance)`, () => {
    assert.throws(
      () =>
        assertResolvedVersionsAbsent({
          app: 'finance',
          versions: [{ annotations: annotation }],
        }),
      /owner reconciliation required/u
    );
  });

  test(`refused-before-write ${kind} binds only the finance app`, () => {
    for (const app of ['calendar', 'mail', 'drive'])
      assert.doesNotThrow(() =>
        assertResolvedVersionsAbsent({
          app,
          versions: [{ annotations: annotation }],
        })
      );
  });
}

test('an unrelated finance version is not a resolved identity', () => {
  assert.doesNotThrow(() =>
    assertResolvedVersionsAbsent({
      app: 'finance',
      versions: [
        {
          annotations: {
            'workers/message': 'a'.repeat(40),
            'workers/tag': 'b'.repeat(64),
          },
        },
      ],
    })
  );
});

// Finance run 49722631984 attempt 1 wrote version c6c3fd78 (number 21), then
// failed before recording it; deployment 63ab6cfd still serves 07a6dca1.
const ORPHAN = {
  repository: 'tutur3u/platform',
  app: 'finance',
  worker: 'tuturuuu-finance',
  runId: '49722631984',
  runAttempt: '1',
  sha: '886a62fe2fe7a610293cc998e52cfda9230ee596',
  digest: '62e3eed44b1e82e1b026f903dc9e2f3bb60d4b75e1e2aafc265f96cedeaf206a',
  versionId: 'c6c3fd78-1080-41cf-b353-8a017b609685',
  versionNumber: 21,
  receiptBaselineDeploymentId: '63ab6cfd-4061-449e-b682-12ae8dd1be5c',
  receiptBaselineVersionId: '07a6dca1-64dc-419c-a177-7d9f43b1e7ab',
};
const orphanRecords = reviewedRecords.filter(
  (r) => r.outcome === 'uploaded-not-serving'
);
const orphanBaseline = () => ({
  id: ORPHAN.receiptBaselineDeploymentId,
  versions: [{ version_id: ORPHAN.receiptBaselineVersionId, percentage: 100 }],
});
const refingerprint = (receipt) => {
  receipt.rollbackFingerprint = noWriteRollbackFingerprint(
    receipt,
    orphanBaseline()
  );
};

function orphanFixture() {
  const [resolution] = orphanRecords.map((record) => structuredClone(record));
  const context = {
    env: {
      GITHUB_REPOSITORY: 'tutur3u/platform',
      GITHUB_RUN_ID: '49722640000',
    },
    app: 'finance',
    worker: 'tuturuuu-finance',
    run: { id: 49722631984, head_sha: ORPHAN.sha },
    job: {
      run_id: 49722631984,
      run_attempt: 1,
      steps: [
        { name: 'Read-only production preflight', conclusion: 'success' },
        { name: uploadStepName, status: 'completed', conclusion: 'failure' },
        {
          name: 'Restore the rollback deployment after an interrupted upload',
          conclusion: 'success',
        },
      ],
    },
    // The retained receipt, byte for byte.
    receipt: {
      schema: 2,
      app: 'finance',
      worker: 'tuturuuu-finance',
      sha: ORPHAN.sha,
      runId: '49722631984',
      runAttempt: '1',
      state: 'pending',
      digest: ORPHAN.digest,
      versionRecorded: false,
      rollbackFingerprint:
        '748611c9fefba49d48034ef9f1e899f5488f367966f9fc3fb515a8b7cc58286c',
    },
    rollback: orphanBaseline(),
  };
  return { resolution, context };
}

test('uploaded-not-serving: one reviewed record pins the exact finance upload', () => {
  assert.equal(orphanRecords.length, 1);
  const [record] = orphanRecords;
  for (const [key, value] of Object.entries(ORPHAN))
    assert.equal(record[key], value, key);
  assert.match(record.refusal, /code: 1/u);
  assert.ok(!Object.keys(record).some((key) => key.startsWith('baseline')));
});

test('uploaded-not-serving: the retained fingerprint proves the reviewed baseline', () => {
  const { context } = orphanFixture();
  assert.equal(
    noWriteRollbackFingerprint(context.receipt, orphanBaseline()),
    context.receipt.rollbackFingerprint
  );
});

test('uploaded-not-serving: the exact retained receipt and context match', () => {
  const { resolution, context } = orphanFixture();
  assert.equal(matchesUploadedNotServingResolution(resolution, context), true);
  assert.equal(isResolvedFailedNoWrite(context), true);
  assert.equal(matchesFailedNoWriteResolution(resolution, context), false);
  assert.equal(matchesRefusedBeforeWriteResolution(resolution, context), false);
});

// Indexed in the predicate's conjunct order; the mutation harness relies on
// it. Receipt mutations re-derive the fingerprint unless the case is about it,
// so each case is refused by its own conjunct alone.
const orphanCases = [
  ['outcome', ({ resolution: r }) => (r.outcome = 'failed-no-write')],
  ['repository', ({ context: c }) => (c.env.GITHUB_REPOSITORY = 'other/repo')],
  [
    'original-run exclusion',
    ({ context: c }) => (c.env.GITHUB_RUN_ID = ORPHAN.runId),
  ],
  [
    'requested app',
    ({ context: c }) => {
      c.app = 'mail';
      c.receipt.app = 'mail';
    },
  ],
  ['receipt app', ({ context: c }) => (c.receipt.app = 'mail')],
  [
    'requested Worker',
    ({ context: c }) => {
      c.worker = 'tuturuuu-mail';
      c.receipt.worker = 'tuturuuu-mail';
    },
  ],
  ['receipt Worker', ({ context: c }) => (c.receipt.worker = 'tuturuuu-mail')],
  ['run id', ({ context: c }) => (c.run.id = 49722631983)],
  ['job run id', ({ context: c }) => (c.job.run_id = 49722631983)],
  ['receipt run id', ({ context: c }) => (c.receipt.runId = '49722631983')],
  ['job attempt', ({ context: c }) => (c.job.run_attempt = 2)],
  ['receipt attempt', ({ context: c }) => (c.receipt.runAttempt = '2')],
  ['run SHA', ({ context: c }) => (c.run.head_sha = 'b'.repeat(40))],
  ['receipt SHA', ({ context: c }) => (c.receipt.sha = 'b'.repeat(40))],
  ['schema 1 receipt', ({ context: c }) => (c.receipt.schema = 1)],
  [
    'extra receipt key',
    ({ context: c }) => (c.receipt.servingSha = 'e'.repeat(40)),
  ],
  ['superseded state', ({ context: c }) => (c.receipt.state = 'superseded')],
  ['recorded version', ({ context: c }) => (c.receipt.versionRecorded = true)],
  ['receipt digest', ({ context: c }) => (c.receipt.digest = 'b'.repeat(64))],
  [
    'unprovable receipt baseline',
    ({ resolution: r, context: c }) => {
      r.receiptBaselineDeploymentId = 'not-a-deployment';
      c.rollback.id = 'not-a-deployment';
      c.receipt.rollbackFingerprint = undefined;
    },
    { keepFingerprint: true },
  ],
  [
    'receipt fingerprint',
    ({ context: c }) => (c.receipt.rollbackFingerprint = 'f'.repeat(64)),
    { keepFingerprint: true },
  ],
  [
    'live deployment id',
    ({ context: c }) =>
      (c.rollback.id = '22222222-2222-4222-8222-222222222222'),
  ],
  [
    'live version split',
    ({ context: c }) =>
      (c.rollback.versions = [
        {
          version_id: ORPHAN.versionId,
          percentage: 100,
        },
      ]),
  ],
  [
    'second upload step',
    ({ context: c }) =>
      c.job.steps.push({ name: uploadStepName, conclusion: 'success' }),
  ],
  [
    'successful upload step',
    ({ context: c }) =>
      (c.job.steps.find((s) => s.name === uploadStepName).conclusion =
        'success'),
  ],
];
for (const [index, [name, mutate, options]] of orphanCases.entries())
  test(`uploaded-not-serving predicate ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = orphanFixture();
    mutate(p);
    if (!options?.keepFingerprint) refingerprint(p.context.receipt);
    assert.equal(
      matchesUploadedNotServingResolution(p.resolution, p.context),
      false
    );
    if (isDeepStrictEqual(p.resolution, orphanRecords[0]))
      assert.equal(isResolvedFailedNoWrite(p.context), false);
  });

for (const [name, mutate] of [
  [
    'receipt without rollbackFingerprint',
    (c) => delete c.receipt.rollbackFingerprint,
  ],
  ['receipt without versionRecorded', (c) => delete c.receipt.versionRecorded],
  ['receipt without digest', (c) => delete c.receipt.digest],
  ['receipt versionFingerprint', (c) => (c.receipt.versionFingerprint = 'x')],
  ['preflight state', (c) => (c.receipt.state = 'preflight')],
  ['accepted-private state', (c) => (c.receipt.state = 'accepted-private')],
  ['rolled-back state', (c) => (c.receipt.state = 'rolled-back')],
  [
    'split live baseline',
    (c) => c.rollback.versions.push(c.rollback.versions[0]),
  ],
  ['live baseline at 50%', (c) => (c.rollback.versions[0].percentage = 50)],
  ['no live rollback', (c) => delete c.rollback],
  [
    'cancelled upload step',
    (c) =>
      (c.job.steps.find((s) => s.name === uploadStepName).conclusion =
        'cancelled'),
  ],
  [
    'missing upload step',
    (c) => (c.job.steps = c.job.steps.filter((s) => s.name !== uploadStepName)),
  ],
  ['no job steps', (c) => delete c.job.steps],
])
  test(`uploaded-not-serving: ${name} refuses`, () => {
    const p = orphanFixture();
    mutate(p.context);
    assert.equal(
      matchesUploadedNotServingResolution(p.resolution, p.context),
      false
    );
    assert.equal(isResolvedFailedNoWrite(p.context), false);
  });

test('uploaded-not-serving: mixed-case live baseline UUIDs still match', () => {
  const { resolution, context } = orphanFixture();
  context.rollback.id = context.rollback.id.toUpperCase();
  context.rollback.versions[0].version_id =
    context.rollback.versions[0].version_id.toUpperCase();
  assert.equal(matchesUploadedNotServingResolution(resolution, context), true);
});

test('uploaded-not-serving: no other record matches the orphan receipt, and it matches no other receipt', () => {
  const { context } = orphanFixture();
  for (const record of reviewedRecords.filter(
    (r) => r.outcome !== 'uploaded-not-serving'
  )) {
    assert.equal(matchesFailedNoWriteResolution(record, context), false);
    assert.equal(matchesRefusedBeforeWriteResolution(record, context), false);
    assert.equal(matchesUploadedNotServingResolution(record, context), false);
  }
  const refused = refusedFixture().context;
  const calendar = originalFixture().context;
  for (const record of reviewedRecords) {
    assert.equal(matchesUploadedNotServingResolution(record, refused), false);
    assert.equal(matchesUploadedNotServingResolution(record, calendar), false);
  }
});

// The hosted orphan exactly as the desk-acknowledged provider read saw it.
function orphanVersionFixture() {
  const [resolution] = orphanRecords.map((record) => structuredClone(record));
  const context = {
    repository: 'tutur3u/platform',
    app: 'finance',
    worker: 'tuturuuu-finance',
    version: {
      id: ORPHAN.versionId,
      number: 21,
      annotations: {
        'workers/message': ORPHAN.sha,
        'workers/tag': ORPHAN.digest,
        'workers/triggered_by': 'version_upload',
      },
    },
    deployments: [
      {
        id: ORPHAN.receiptBaselineDeploymentId,
        versions: [
          { version_id: ORPHAN.receiptBaselineVersionId, percentage: 100 },
        ],
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        versions: [
          {
            version_id: '44444444-4444-4444-8444-444444444444',
            percentage: 100,
          },
        ],
      },
    ],
  };
  return { resolution, context };
}

test('uploaded-not-serving version: the exact hosted orphan matches', () => {
  const { resolution, context } = orphanVersionFixture();
  assert.equal(matchesUploadedNotServingVersion(resolution, context), true);
  const ids = resolvedUploadedNotServingIds({
    ...context,
    versions: [context.version],
  });
  assert.deepEqual([...ids], [ORPHAN.versionId]);
  context.version.id = context.version.id.toUpperCase();
  assert.deepEqual(
    [
      ...resolvedUploadedNotServingIds({
        ...context,
        versions: [context.version],
      }),
    ],
    [ORPHAN.versionId]
  );
});

// Indexed in the version matcher's conjunct order for the mutation harness.
const orphanVersionCases = [
  ['outcome', ({ resolution: r }) => (r.outcome = 'failed-no-write')],
  ['repository', ({ context: c }) => (c.repository = 'other/repo')],
  ['app', ({ context: c }) => (c.app = 'mail')],
  ['Worker', ({ context: c }) => (c.worker = 'tuturuuu-mail')],
  [
    'record without a version id',
    ({ resolution: r, context: c }) => {
      delete r.versionId;
      delete c.version.id;
    },
  ],
  [
    'another version id',
    ({ context: c }) => (c.version.id = '55555555-5555-4555-8555-555555555555'),
  ],
  ['another version number', ({ context: c }) => (c.version.number = 22)],
  [
    'non-integer version number',
    ({ resolution: r, context: c }) => {
      r.versionNumber = '21';
      c.version.number = '21';
    },
  ],
  [
    'extra annotation',
    ({ context: c }) => (c.version.annotations['workers/alias'] = 'x'),
  ],
  [
    'another source SHA',
    ({ context: c }) =>
      (c.version.annotations['workers/message'] = 'b'.repeat(40)),
  ],
  [
    'another digest',
    ({ context: c }) => (c.version.annotations['workers/tag'] = 'b'.repeat(64)),
  ],
  [
    'another trigger',
    ({ context: c }) =>
      (c.version.annotations['workers/triggered_by'] = 'deployment'),
  ],
  [
    'deployments not a list',
    ({ context: c }) => (c.deployments = { length: 1, every: () => true }),
  ],
  ['empty deployment history', ({ context: c }) => (c.deployments = [])],
  [
    'orphan named by a historical deployment',
    ({ context: c }) =>
      c.deployments[1].versions.push({
        version_id: ORPHAN.versionId.toUpperCase(),
        percentage: 0,
      }),
  ],
];
for (const [index, [name, mutate]] of orphanVersionCases.entries())
  test(`uploaded-not-serving version ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = orphanVersionFixture();
    mutate(p);
    assert.equal(
      matchesUploadedNotServingVersion(p.resolution, p.context),
      false
    );
    if (isDeepStrictEqual(p.resolution, orphanRecords[0]))
      assert.equal(
        resolvedUploadedNotServingIds({
          ...p.context,
          versions: [p.context.version],
        }).size,
        0
      );
  });

test('uploaded-not-serving version: a serving orphan refuses', () => {
  const { resolution, context } = orphanVersionFixture();
  context.deployments[0].versions = [
    { version_id: ORPHAN.versionId, percentage: 100 },
  ];
  assert.equal(matchesUploadedNotServingVersion(resolution, context), false);
});

test('uploaded-not-serving version: hosted orphan does not trip the absence guard', () => {
  const { context } = orphanVersionFixture();
  assert.doesNotThrow(() =>
    assertResolvedVersionsAbsent({
      app: 'finance',
      versions: [context.version],
    })
  );
  // The other finance record still refuses its own identities.
  assert.throws(
    () =>
      assertResolvedVersionsAbsent({
        app: 'finance',
        versions: [
          context.version,
          { annotations: { 'workers/message': REFUSED.sha } },
        ],
      }),
    /owner reconciliation required/u
  );
});

test('failed-no-write (finance): one reviewed record pins the exact run 49732032565', () => {
  assert.equal(financeNoWriteRecords.length, 1);
  const [record] = financeNoWriteRecords;
  assert.equal(record.runId, FINANCE_NO_WRITE.runId);
  assert.equal(record.runAttempt, '1');
  assert.equal(record.sha, FINANCE_NO_WRITE.sha);
  assert.equal(record.digest, FINANCE_NO_WRITE.digest);
  for (const key of ['receiptBaseline', 'currentBaseline']) {
    assert.equal(record[`${key}DeploymentId`], FINANCE_NO_WRITE.deployment);
    assert.equal(record[`${key}VersionId`], FINANCE_NO_WRITE.version);
  }
  assert.ok(!Object.keys(record).some((key) => key.startsWith('baseline')));
  assert.ok(!Object.hasOwn(record, 'versionId'));
});

test('failed-no-write (finance): the retained fingerprint proves the reviewed baseline', () => {
  const p = financeNoWriteFixture();
  assert.equal(receiptBaselineFingerprint(p), FINANCE_NO_WRITE.fingerprint);
  assert.notEqual(
    receiptBaselineFingerprint(p, '63ab6cfd-4061-449e-b682-12ae8dd1be5d'),
    FINANCE_NO_WRITE.fingerprint
  );
});

test('failed-no-write (finance): the receipt matches only its own record', () => {
  const { resolution, context } = financeNoWriteFixture();
  assert.equal(matchesFailedNoWriteResolution(resolution, context), true);
  assert.equal(isResolvedFailedNoWrite(context), true);
  assert.equal(matchesRefusedBeforeWriteResolution(resolution, context), false);
  assert.equal(matchesUploadedNotServingResolution(resolution, context), false);
  for (const other of reviewedRecords.filter(
    (r) => r !== financeNoWriteRecords[0]
  ))
    for (const predicate of [
      matchesFailedNoWriteResolution,
      matchesRefusedBeforeWriteResolution,
      matchesUploadedNotServingResolution,
    ])
      assert.equal(predicate(other, context), false, other.runId);
  // Nor does it admit the other Finance receipts.
  assert.equal(
    matchesFailedNoWriteResolution(resolution, orphanFixture().context),
    false
  );
  assert.equal(
    matchesFailedNoWriteResolution(resolution, refusedFixture().context),
    false
  );
});

test('failed-no-write (finance): mixed-case live baseline UUIDs still match', () => {
  const { resolution, context } = financeNoWriteFixture();
  context.rollback.id = context.rollback.id.toUpperCase();
  context.rollback.versions[0].version_id =
    context.rollback.versions[0].version_id.toUpperCase();
  assert.equal(matchesFailedNoWriteResolution(resolution, context), true);
});

for (const [kind, annotation] of [
  ['SHA', { 'workers/message': FINANCE_NO_WRITE.sha }],
  ['digest', { 'workers/tag': FINANCE_NO_WRITE.digest }],
])
  test(`failed-no-write (finance): a hosted version carrying the resolved ${kind} refuses`, () => {
    assert.throws(
      () =>
        assertResolvedVersionsAbsent({
          app: 'finance',
          versions: [{ annotations: annotation }],
        }),
      /owner reconciliation required/u
    );
    assert.doesNotThrow(() =>
      assertResolvedVersionsAbsent({
        app: 'calendar',
        versions: [{ annotations: annotation }],
      })
    );
  });
