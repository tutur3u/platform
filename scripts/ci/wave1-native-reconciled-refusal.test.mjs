import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  hasReconciledAuthority,
  isResolvedFailedNoWrite,
  matchedReconciledRefusal,
  matchesReconciledRefusalResolution,
  matchesReconciledRefusalVersion,
  reconciledRefusalBaseline,
  resolvedInactiveVersionIds,
} from './wave1-native-production-resolution.mjs';
import {
  minimizePublicationReceipt,
  receiptMatchesSplit,
} from './wave1-native-publication-receipt.mjs';

// Synthetic identities only: no record of this kind exists yet.
const REPOSITORY = 'fixture/platform';
const SHA = 'c'.repeat(40);
const SERVING_SHA = '5'.repeat(40);
const DIGEST = 'd'.repeat(64);
const CANDIDATE = 'c0000000-0000-4000-8000-000000000002';
const BASELINE = 'b0000000-0000-4000-8000-000000000001';
const BASELINE_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000001';
const SWITCH_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000002';
const RESTORE_DEPLOYMENT = 'e0000000-0000-4000-8000-000000000003';
const OTHER = 'f0000000-0000-4000-8000-000000000009';
const entry = (version_id, percentage = 100) => ({ version_id, percentage });

function localRecord(overrides = {}) {
  return {
    schema: 1,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    sha: SHA,
    digest: DIGEST,
    runId: '9001',
    runAttempt: '1',
    versionId: CANDIDATE,
    servingSha: SERVING_SHA,
    rollback: { id: BASELINE_DEPLOYMENT, versions: [entry(BASELINE)] },
    state: 'rollback-refused',
    rollbackResult: { state: 'refused', reason: 'below-floor' },
    ...overrides,
  };
}

function fixture(serving) {
  const live =
    serving === 'candidate'
      ? { id: SWITCH_DEPLOYMENT, versions: [entry(CANDIDATE)] }
      : { id: RESTORE_DEPLOYMENT, versions: [entry(BASELINE)] };
  const resolution = {
    outcome: 'refused-rollback-reconciled',
    repository: REPOSITORY,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    runId: '9001',
    runAttempt: '1',
    sha: SHA,
    digest: DIGEST,
    receiptState: 'rollback-refused',
    serving,
    versionId: CANDIDATE,
    versionNumber: 42,
    currentDeploymentId: live.id,
    currentVersionId: live.versions[0].version_id,
    deskAckId: 'DESK-ACK-1',
    restoreAckId: 'RESTORE-ACK-1',
    authority:
      'Security Desk code ACK DESK-ACK-1; per-Worker restore ACK RESTORE-ACK-1.',
  };
  const context = {
    env: { GITHUB_REPOSITORY: REPOSITORY, GITHUB_RUN_ID: '9100' },
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    run: { id: 9001, head_sha: SHA },
    job: { run_id: 9001, run_attempt: 1 },
    receipt: minimizePublicationReceipt(localRecord()),
    rollback: live,
  };
  return { resolution, context };
}

const matches = ({ resolution, context }) =>
  matchesReconciledRefusalResolution(resolution, context);

test('reconciled refusal receipt: a refused restore keeps its binding proofs', () => {
  const receipt = minimizePublicationReceipt(localRecord());
  assert.deepEqual(Object.keys(receipt).sort(), [
    'app',
    'digest',
    'rollbackSplitFingerprint',
    'runAttempt',
    'runId',
    'schema',
    'servingSha',
    'sha',
    'state',
    'versionFingerprint',
    'worker',
  ]);
  assert.equal(receipt.digest, DIGEST);
  assert.equal(receipt.servingSha, SERVING_SHA);
  assert.match(receipt.versionFingerprint, /^[a-f0-9]{64}$/u);
  assert.ok(receiptMatchesSplit(receipt, [entry(BASELINE)]));
  assert.ok(!receiptMatchesSplit(receipt, [entry(CANDIDATE)]));
});

test('reconciled refusal receipt: an uncertain restore keeps the same proofs', () => {
  const receipt = minimizePublicationReceipt(
    localRecord({ state: 'uncertain' })
  );
  assert.equal(receipt.state, 'uncertain');
  assert.equal(receipt.digest, DIGEST);
  assert.match(receipt.versionFingerprint, /^[a-f0-9]{64}$/u);
  assert.ok(receiptMatchesSplit(receipt, [entry(BASELINE)]));
});

test('reconciled refusal receipt: an unrecorded version and bad digest add nothing', () => {
  const record = localRecord({ state: 'uncertain', digest: 'not-a-digest' });
  delete record.versionId;
  const receipt = minimizePublicationReceipt(record);
  assert.equal(Object.hasOwn(receipt, 'digest'), false);
  assert.equal(Object.hasOwn(receipt, 'versionFingerprint'), false);
});

test('reconciled refusal receipt: concurrent-change stays identity-only', () => {
  const receipt = minimizePublicationReceipt(
    localRecord({ state: 'concurrent-change' })
  );
  assert.deepEqual(Object.keys(receipt).sort(), [
    'app',
    'runAttempt',
    'runId',
    'schema',
    'sha',
    'state',
    'worker',
  ]);
});

test('reconciled refusal: the kept candidate matches', () => {
  assert.equal(matches(fixture('candidate')), true);
});

test('reconciled refusal: the hand-restored rollback split matches', () => {
  assert.equal(matches(fixture('rollback')), true);
});

test('reconciled refusal: an uncertain receipt matches its own record', () => {
  const p = fixture('rollback');
  p.resolution.receiptState = 'uncertain';
  p.context.receipt = minimizePublicationReceipt(
    localRecord({ state: 'uncertain' })
  );
  assert.equal(matches(p), true);
});

test('reconciled refusal: mixed-case live UUIDs still match', () => {
  const p = fixture('rollback');
  p.context.rollback = {
    id: RESTORE_DEPLOYMENT.toUpperCase(),
    versions: [entry(BASELINE.toUpperCase())],
  };
  assert.equal(matches(p), true);
});

const refusals = [
  ['another outcome', (p) => (p.resolution.outcome = 'uploaded-not-serving')],
  [
    'a concurrent-change record',
    (p) => {
      p.resolution.receiptState = 'concurrent-change';
      p.context.receipt = { ...p.context.receipt, state: 'concurrent-change' };
    },
  ],
  ['an unknown serving kind', (p) => (p.resolution.serving = 'other')],
  ['another repository', (p) => (p.context.env.GITHUB_REPOSITORY = 'x/y')],
  ['the resolved run itself', (p) => (p.context.env.GITHUB_RUN_ID = '9001')],
  ['another app', (p) => (p.context.app = 'mail')],
  ['another receipt app', (p) => (p.context.receipt.app = 'mail')],
  ['another worker', (p) => (p.context.worker = 'tuturuuu-mail')],
  ['another receipt worker', (p) => (p.context.receipt.worker = 'x')],
  ['another run', (p) => (p.context.run.id = 9002)],
  ['another job run', (p) => (p.context.job.run_id = 9002)],
  ['another receipt run', (p) => (p.context.receipt.runId = '9002')],
  ['another job attempt', (p) => (p.context.job.run_attempt = 2)],
  ['another receipt attempt', (p) => (p.context.receipt.runAttempt = '2')],
  ['another run SHA', (p) => (p.context.run.head_sha = 'e'.repeat(40))],
  ['another receipt SHA', (p) => (p.context.receipt.sha = 'e'.repeat(40))],
  [
    'a full (unminimized) receipt',
    (p) => (p.context.receipt = { ...p.context.receipt, schema: 1 }),
  ],
  ['an extra receipt key', (p) => (p.context.receipt.versionRecorded = true)],
  [
    'a receipt without the candidate',
    (p) => delete p.context.receipt.versionFingerprint,
  ],
  [
    'a receipt without the rollback split',
    (p) => delete p.context.receipt.rollbackSplitFingerprint,
  ],
  ['another receipt state', (p) => (p.context.receipt.state = 'uncertain')],
  ['a malformed record digest', (p) => (p.resolution.digest = 'd'.repeat(63))],
  [
    'another receipt digest',
    (p) => (p.context.receipt.digest = 'e'.repeat(64)),
  ],
  [
    'a record naming a version the attempt never uploaded',
    (p) => {
      p.resolution.versionId = OTHER;
      p.resolution.currentVersionId = OTHER;
      p.context.rollback.versions = [entry(OTHER)];
    },
  ],
  [
    'a candidate record while the rollback serves',
    (p) => (p.resolution.serving = 'candidate'),
  ],
  [
    'a rollback record while the candidate serves',
    (p) => {
      p.resolution.currentVersionId = CANDIDATE;
      p.context.rollback.versions = [entry(CANDIDATE)];
    },
  ],
  [
    'a rollback record restoring a split the receipt never recorded',
    (p) => {
      p.resolution.currentVersionId = OTHER;
      p.context.rollback.versions = [entry(OTHER)];
    },
  ],
  [
    'a malformed pinned deployment',
    (p) => {
      p.resolution.currentDeploymentId = 'not-a-uuid';
      p.context.rollback.id = 'not-a-uuid';
    },
  ],
  ['a later live deployment', (p) => (p.context.rollback.id = OTHER)],
  [
    'a live split beside another version',
    (p) =>
      (p.context.rollback.versions = [entry(BASELINE, 50), entry(OTHER, 50)]),
  ],
  [
    'a live version at a partial share',
    (p) => (p.context.rollback.versions = [entry(BASELINE, 99)]),
  ],
];

for (const [index, [name, mutate]] of refusals.entries()) {
  test(`reconciled refusal predicate ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = fixture('rollback');
    mutate(p);
    assert.equal(matches(p), false);
  });
}

test('reconciled refusal: a kept version the attempt never uploaded refuses', () => {
  const p = fixture('candidate');
  p.resolution.versionId = OTHER;
  p.resolution.currentVersionId = OTHER;
  p.context.rollback.versions = [entry(OTHER)];
  assert.equal(matches(p), false);
});

test('reconciled refusal: a candidate record refuses a later deployment of it', () => {
  const p = fixture('candidate');
  p.context.rollback.id = RESTORE_DEPLOYMENT;
  assert.equal(matches(p), false);
});

test('reconciled refusal baseline: a kept candidate serves the attempt SHA', () => {
  const p = fixture('candidate');
  assert.deepEqual(reconciledRefusalBaseline(p.resolution, p.context), {
    versionId: CANDIDATE,
    sha: SHA,
  });
});

test('reconciled refusal baseline: a restored rollback serves its proven SHA', () => {
  const p = fixture('rollback');
  assert.deepEqual(reconciledRefusalBaseline(p.resolution, p.context), {
    versionId: BASELINE,
    sha: SERVING_SHA,
  });
});

test('reconciled refusal baseline: a restored rollback without a proven SHA names no SHA', () => {
  const p = fixture('rollback');
  delete p.context.receipt.servingSha;
  assert.deepEqual(reconciledRefusalBaseline(p.resolution, p.context), {
    versionId: BASELINE,
  });
});

test('reconciled refusal match: no matching record leaves the walk blocked', () => {
  const p = fixture('rollback');
  p.context.rollback.id = OTHER;
  assert.equal(matchedReconciledRefusal(p.context, [p.resolution]), undefined);
});

test('reconciled refusal match: the one matching record is returned', () => {
  const p = fixture('rollback');
  const other = { ...p.resolution, runId: '9002' };
  assert.equal(
    matchedReconciledRefusal(p.context, [other, p.resolution]),
    p.resolution
  );
});

test('reconciled refusal match: two matching records fail closed', () => {
  const p = fixture('rollback');
  assert.throws(
    () =>
      matchedReconciledRefusal(p.context, [p.resolution, { ...p.resolution }]),
    /Ambiguous reconciled refusal records/u
  );
});

test('reconciled refusal: the reviewed list holds no record of this kind yet', () => {
  const records = JSON.parse(
    readFileSync(
      new URL('./wave1-native-production-resolutions.json', import.meta.url),
      'utf8'
    )
  );
  assert.equal(
    records.filter((r) => r.outcome === 'refused-rollback-reconciled').length,
    0
  );
  const p = fixture('rollback');
  assert.equal(matchedReconciledRefusal(p.context), undefined);
});

test('reconciled refusal: the no-write bypass never admits a refused receipt', () => {
  for (const serving of ['candidate', 'rollback'])
    assert.equal(isResolvedFailedNoWrite(fixture(serving).context), false);
});

function hosted() {
  return {
    id: CANDIDATE,
    number: 42,
    annotations: {
      'workers/message': SHA,
      'workers/tag': DIGEST,
      'workers/triggered_by': 'version_upload',
    },
  };
}
function versionContext() {
  return {
    repository: REPOSITORY,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    version: hosted(),
    deployments: [
      { id: RESTORE_DEPLOYMENT, versions: [entry(BASELINE)] },
      { id: SWITCH_DEPLOYMENT, versions: [entry(CANDIDATE)] },
      { id: BASELINE_DEPLOYMENT, versions: [entry(BASELINE)] },
    ],
  };
}

test('reconciled refusal version: the restored-away candidate matches', () => {
  assert.equal(
    matchesReconciledRefusalVersion(
      fixture('rollback').resolution,
      versionContext()
    ),
    true
  );
});

const versionRefusals = [
  ['another outcome', (r) => (r.outcome = 'staged-never-served')],
  ['a kept-candidate record', (r) => (r.serving = 'candidate')],
  ['another repository', (r, c) => (c.repository = 'x/y')],
  ['another app', (r, c) => (c.app = 'mail')],
  ['another worker', (r, c) => (c.worker = 'tuturuuu-mail')],
  ['a malformed pinned version', (r) => (r.versionId = 'not-a-uuid')],
  ['another version id', (r, c) => (c.version.id = OTHER)],
  [
    'the serving version itself',
    (r, c) => {
      r.currentVersionId = CANDIDATE;
      c.deployments[0].versions = [entry(CANDIDATE)];
    },
  ],
  ['a missing version number', (r, c) => delete c.version.number],
  ['another version number', (r, c) => (c.version.number = 43)],
  [
    'another source annotation',
    (r, c) => (c.version.annotations['workers/message'] = 'e'.repeat(40)),
  ],
  [
    'another digest annotation',
    (r, c) => (c.version.annotations['workers/tag'] = 'e'.repeat(64)),
  ],
  ['a later live deployment', (r, c) => (c.deployments[0].id = OTHER)],
  [
    'a live deployment serving another split',
    (r, c) =>
      (c.deployments[0].versions = [entry(BASELINE, 50), entry(OTHER, 50)]),
  ],
];

for (const [index, [name, mutate]] of versionRefusals.entries()) {
  test(`reconciled refusal version ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const resolution = fixture('rollback').resolution;
    const context = versionContext();
    mutate(resolution, context);
    assert.equal(matchesReconciledRefusalVersion(resolution, context), false);
  });
}

// An independent copy of the receipt fingerprint format, so a test can build
// a receipt that is internally consistent for any identity and differs from
// the record or run in exactly one field.
function fingerprint(r, kind, value) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        'wave1-native-publication-v2',
        r.app,
        r.worker,
        r.sha,
        r.runId,
        r.runAttempt,
        kind,
        value,
      ])
    )
    .digest('hex');
}
function consistentReceipt(identity, split = [[BASELINE, 100]]) {
  const r = {
    schema: 2,
    app: 'calendar',
    worker: 'tuturuuu-calendar',
    sha: SHA,
    runId: '9001',
    runAttempt: '1',
    state: 'rollback-refused',
    digest: DIGEST,
    servingSha: SERVING_SHA,
    ...identity,
  };
  r.versionFingerprint = fingerprint(r, 'version', CANDIDATE);
  r.rollbackSplitFingerprint = fingerprint(r, 'split', split);
  return r;
}

test('reconciled refusal: the fingerprint copy reproduces a minimized receipt', () => {
  assert.deepEqual(
    consistentReceipt({}),
    minimizePublicationReceipt(localRecord())
  );
});

const isolated = [
  ['a receipt for another app', 'receipt', { app: 'mail' }],
  ['a receipt for another worker', 'receipt', { worker: 'tuturuuu-mail' }],
  ['a receipt for another run', 'receipt', { runId: '9002' }],
  ['a receipt for another attempt', 'receipt', { runAttempt: '2' }],
  ['a receipt for another SHA', 'receipt', { sha: 'e'.repeat(40) }],
  ['a record for another app', 'record', { app: 'mail' }],
  ['a record for another worker', 'record', { worker: 'tuturuuu-mail' }],
];

for (const [name, side, identity] of isolated) {
  test(`reconciled refusal isolated: ${name} refuses`, () => {
    const p = fixture('rollback');
    p.context.receipt = consistentReceipt(identity);
    if (side === 'record') {
      // The run, job and receipt agree with each other; only the record differs.
      if (identity.app) p.context.app = identity.app;
      if (identity.worker) p.context.worker = identity.worker;
    }
    assert.equal(matches(p), false);
    // Control: the same consistent receipt with the original identity matches.
    const control = fixture('rollback');
    control.context.receipt = consistentReceipt({});
    assert.equal(matches(control), true);
  });
}

test('reconciled refusal isolated: an unminimized receipt with a plain candidate id refuses', () => {
  const p = fixture('candidate');
  p.context.receipt = {
    ...p.context.receipt,
    schema: 1,
    versionFingerprint: CANDIDATE,
  };
  assert.equal(matches(p), false);
});

test('reconciled refusal isolated: an equal but malformed digest refuses', () => {
  const p = fixture('rollback');
  p.resolution.digest = 'not-a-digest';
  p.context.receipt.digest = 'not-a-digest';
  assert.equal(matches(p), false);
});

test('reconciled refusal version isolated: an equal but malformed version id refuses', () => {
  const resolution = fixture('rollback').resolution;
  const context = versionContext();
  resolution.versionId = 'not-a-uuid';
  context.version.id = 'not-a-uuid';
  assert.equal(matchesReconciledRefusalVersion(resolution, context), false);
});

test('reconciled refusal version isolated: an equal but fractional version number refuses', () => {
  const resolution = fixture('rollback').resolution;
  const context = versionContext();
  resolution.versionNumber = 42.5;
  context.version.number = 42.5;
  assert.equal(matchesReconciledRefusalVersion(resolution, context), false);
});

test('reconciled refusal pins: a record outside the reviewed list pins nothing', () => {
  const p = fixture('rollback');
  const context = versionContext();
  assert.equal(matchesReconciledRefusalVersion(p.resolution, context), true);
  const ids = resolvedInactiveVersionIds({
    ...context,
    versions: [context.version],
    reconciledRecord: p.resolution,
  });
  assert.equal(ids.has(CANDIDATE), false);
});

test('reconciled refusal isolated: a rollback record whose split is the candidate refuses', () => {
  // A preflight records the split before upload, so this cannot occur; the
  // record still must not settle a "rollback" to the candidate itself.
  const p = fixture('rollback');
  p.context.receipt = consistentReceipt({}, [[CANDIDATE, 100]]);
  p.resolution.currentVersionId = CANDIDATE;
  p.context.rollback.versions = [entry(CANDIDATE)];
  assert.equal(matches(p), false);
  p.resolution.serving = 'candidate';
  assert.equal(matches(p), true);
});

test('reconciled refusal receipt: a malformed serving SHA is not kept', () => {
  for (const servingSha of ['C'.repeat(40), 'c'.repeat(39), 'not-a-sha', 42]) {
    const receipt = minimizePublicationReceipt(localRecord({ servingSha }));
    assert.equal(
      Object.hasOwn(receipt, 'servingSha'),
      false,
      String(servingSha)
    );
  }
});

test('reconciled refusal baseline: a malformed serving SHA in a receipt names no SHA', () => {
  for (const servingSha of ['C'.repeat(40), 'c'.repeat(41), 'not-a-sha']) {
    const p = fixture('rollback');
    p.context.receipt.servingSha = servingSha;
    assert.equal(matches(p), true);
    assert.deepEqual(reconciledRefusalBaseline(p.resolution, p.context), {
      versionId: BASELINE,
    });
  }
});

test('reconciled refusal authority: both fixtures cite their ACK ids', () => {
  for (const serving of ['candidate', 'rollback'])
    assert.equal(hasReconciledAuthority(fixture(serving).resolution), true);
});

test('reconciled refusal authority: a kept candidate needs no restore ACK', () => {
  const p = fixture('candidate');
  delete p.resolution.restoreAckId;
  p.resolution.authority = 'Security Desk code ACK DESK-ACK-1';
  assert.equal(hasReconciledAuthority(p.resolution), true);
  assert.equal(matches(p), true);
});

// A malformed id refuses even when the authority cites it word for word.
const citedDeskAck = (id) => (r) => {
  r.deskAckId = id;
  r.authority = `Security Desk code ACK ${id}; restore ACK RESTORE-ACK-1`;
};
const citedRestoreAck = (id) => (r) => {
  r.restoreAckId = id;
  r.authority = `Security Desk code ACK DESK-ACK-1; restore ACK ${id}`;
};

const authorityRefusals = [
  ['a missing Desk ACK id', (r) => delete r.deskAckId],
  ['an empty Desk ACK id', (r) => (r.deskAckId = '')],
  ['a Desk ACK id with a space', (r) => (r.deskAckId = 'DESK ACK')],
  ['a cited Desk ACK id starting with punctuation', citedDeskAck('-ACK-1')],
  ['a cited Desk ACK id with a slash', citedDeskAck('DESK/ACK-1')],
  ['a cited Desk ACK id over 128 characters', citedDeskAck('A'.repeat(129))],
  [
    'a cited Desk ACK id that is not a string',
    (r) => {
      r.deskAckId = 1;
      r.authority = 'Security Desk code ACK 1; restore ACK RESTORE-ACK-1';
    },
  ],
  ['a cited Desk ACK id ending in a dot', citedDeskAck('DESK-ACK-1.')],
  ['a missing authority', (r) => delete r.authority],
  ['an authority that is not a string', (r) => (r.authority = ['DESK-ACK-1'])],
  [
    'an authority that does not cite the Desk ACK',
    (r) => (r.authority = 'per-Worker restore ACK RESTORE-ACK-1'),
  ],
  [
    'an authority citing only a longer id',
    (r) =>
      (r.authority =
        'Security Desk code ACK DESK-ACK-10; restore ACK RESTORE-ACK-1'),
  ],
  [
    'an authority citing the id inside another token',
    (r) =>
      (r.authority =
        'Security Desk code ACK XDESK-ACK-1; restore ACK RESTORE-ACK-1'),
  ],
  ['a hand restore without a restore ACK id', (r) => delete r.restoreAckId],
  [
    'a hand restore with a malformed restore ACK id',
    (r) => (r.restoreAckId = 'RESTORE ACK'),
  ],
  [
    'a hand restore citing a restore ACK id starting with punctuation',
    citedRestoreAck('-RESTORE-1'),
  ],
  [
    'a hand restore reusing the Desk ACK id as its restore ACK',
    (r) => {
      r.restoreAckId = 'DESK-ACK-1';
      r.authority = 'Security Desk code ACK DESK-ACK-1';
    },
  ],
  [
    'a hand restore whose authority does not cite the restore ACK',
    (r) => (r.authority = 'Security Desk code ACK DESK-ACK-1'),
  ],
];

for (const [index, [name, mutate]] of authorityRefusals.entries()) {
  test(`reconciled refusal authority ${String(index + 1).padStart(2, '0')}: ${name} refuses`, () => {
    const p = fixture('rollback');
    mutate(p.resolution);
    assert.equal(hasReconciledAuthority(p.resolution), false);
    assert.equal(matches(p), false);
  });
}

test('reconciled refusal authority: an unknown serving value needs a restore ACK', () => {
  const p = fixture('rollback');
  p.resolution.serving = 'Rollback';
  delete p.resolution.restoreAckId;
  p.resolution.authority = 'Security Desk code ACK DESK-ACK-1';
  assert.equal(hasReconciledAuthority(p.resolution), false);
});

test('reconciled refusal authority: a 128-character id is accepted', () => {
  const p = fixture('rollback');
  citedDeskAck('A'.repeat(128))(p.resolution);
  assert.equal(matches(p), true);
});

test('reconciled refusal authority: trailing punctuation still cites the id', () => {
  const p = fixture('rollback');
  p.resolution.authority =
    'Desk ACK (DESK-ACK-1), restore ACK RESTORE-ACK-1: cleared.';
  assert.equal(matches(p), true);
});

test('reconciled refusal authority: every reviewed record of this kind cites its ACKs', () => {
  const records = JSON.parse(
    readFileSync(
      new URL('./wave1-native-production-resolutions.json', import.meta.url),
      'utf8'
    )
  );
  for (const record of records.filter(
    (r) => r.outcome === 'refused-rollback-reconciled'
  ))
    assert.equal(
      hasReconciledAuthority(record),
      true,
      `${record.app} run ${record.runId} must name and cite its Desk ACK`
    );
});
