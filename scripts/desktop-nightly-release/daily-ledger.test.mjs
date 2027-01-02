import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetedRead } from './daily-slot.mjs';
import {
  reconcileSigning,
  recordCheckOutcome,
  recordSigning,
  reserveCheck,
  reserveNightly,
} from './daily-ledger.mjs';

const now = Date.parse('2027-01-02T01:00:00Z');
const source = 'a'.repeat(40);
const evidence = {
  enabled: true,
  candidates: [
    {
      source,
      position: 0,
      checkedSource: source,
      committed: now,
      green: true,
      advances: true,
    },
  ],
};

function fixture() {
  let state = {
    revision: 1,
    complete: true,
    offersComplete: true,
    offers: [],
    withdrawn: [],
    attempts: [],
  };
  return {
    evidence,
    async read() {
      return structuredClone(state);
    },
    async replace(revision, next) {
      if (state.revision !== revision) return false;
      state = { ...next, revision: revision + 1 };
      return true;
    },
  };
}

test('overlapping checks share a single build reservation', async () => {
  const store = fixture();
  const results = await Promise.all([
    reserveNightly(store, now),
    reserveNightly(store, now),
  ]);
  assert.deepEqual(results.map(({ action }) => action).sort(), [
    'build',
    'skip',
  ]);
  assert.equal((await store.read()).attempts.length, 1);
});

test('a lost signer cannot be silently counted as a failed unsigned build', async () => {
  const store = fixture();
  const request = await reserveNightly(store, now);
  await recordSigning(store, request, { status: 'signing', run: 2 }, now);
  await assert.rejects(
    recordSigning(store, request, { status: 'failed-before-sign' }),
    /invalid signing transition/iu
  );
  assert.equal(
    (await reserveNightly(store, now)).reason,
    'signing-result-unknown'
  );
  const artifact = {
    id: 1,
    run: 2,
    created: now,
    expires: now + 60_000,
    available: true,
    zipSha256: 'a'.repeat(64),
    dmgSha256: 'b'.repeat(64),
    cipherSha256: 'c'.repeat(64),
  };
  await recordSigning(store, request, { status: 'signed', artifact }, now);
  const resumed = await reserveNightly(store, now);
  assert.equal(resumed.action, 'resume');
  assert.deepEqual(resumed.attempt.artifact, artifact);
});

test('only a reviewed terminal run with no signing or artifact clears an uncertain signer', async () => {
  const store = fixture();
  const request = await reserveNightly(store, now);
  await recordSigning(store, request, { status: 'signing', run: 2 }, now);
  const proof = {
    reviewed: true,
    reviewer: 'reader',
    author: 'writer',
    repository: 'tutur3u/platform',
    workflow: 'desktop-preview-release.yaml',
    branch: 'main',
    attempt: 1,
    run: 2,
    build: request.build,
    source,
    status: 'completed',
    certificateInvoked: false,
    artifactsComplete: true,
    artifactCount: 0,
  };
  for (const fault of [
    { status: 'in_progress' },
    { run: 3 },
    { reviewer: 'WRITER' },
    { artifactsComplete: false },
    { certificateInvoked: null },
    { artifactCount: 1 },
  ])
    await assert.rejects(
      reconcileSigning(
        store,
        request,
        async () => ({ ...proof, ...fault }),
        now
      )
    );
  await reconcileSigning(store, request, async () => proof, now);
  assert.equal((await reserveNightly(store, now)).build, '27010202');
});

test('refusal and missed checks are distinct and consume no build reservation', async () => {
  const store = fixture();
  await recordCheckOutcome(store, {
    id: '1',
    at: now,
    kind: 'refused',
    reason: 'register-red',
  });
  await recordCheckOutcome(store, {
    id: '2',
    at: now,
    kind: 'missed',
    reason: 'no-trigger',
  });
  const state = await store.read();
  assert.deepEqual(
    state.outcomes.map(({ kind }) => kind),
    ['missed', 'refused']
  );
  assert.equal(state.attempts.length, 0);
  assert.equal((await reserveNightly(store, now)).build, '27010201');
});

test('a daily budget claim rejects delayed, duplicate and sixth checks', async () => {
  const store = fixture();
  assert.equal(
    await reserveCheck(store, { id: '99', scheduledAt: now - 86_400_000 }, now),
    false
  );
  const first = { id: '1', scheduledAt: now + 11 * 60_000 };
  const duplicate = await Promise.all([
    reserveCheck(store, first, first.scheduledAt),
    reserveCheck(store, first, first.scheduledAt),
  ]);
  assert.deepEqual(duplicate.sort(), [false, true]);
  const latest = first.scheduledAt + 12 * 3_600_000;
  assert.equal(
    await reserveCheck(
      store,
      { id: '2', scheduledAt: first.scheduledAt + 3 * 3_600_000 },
      latest
    ),
    false
  );
  assert.equal(
    await reserveCheck(store, { id: '3', scheduledAt: latest }, latest),
    true
  );
  assert.equal(
    await reserveCheck(
      store,
      { id: '6', scheduledAt: latest },
      latest + 4 * 3_600_000
    ),
    false
  );
  assert.deepEqual(
    (await store.read()).outcomes.map(({ kind }) => kind),
    ['missed', 'missed']
  );
});

test('reviewed certificate use with no artifact retires the number and allows a newer commit', async () => {
  const store = fixture();
  const request = await reserveNightly(store, now);
  await recordSigning(store, request, { status: 'signing', run: 2 }, now);
  const retired = await reconcileSigning(
    store,
    request,
    async () => ({
      reviewed: true,
      reviewer: 'reader',
      author: 'writer',
      repository: 'tutur3u/platform',
      workflow: 'desktop-preview-release.yaml',
      branch: 'main',
      attempt: 1,
      run: 2,
      build: request.build,
      source,
      status: 'completed',
      certificateInvoked: true,
      artifactsComplete: true,
      artifactCount: 0,
    }),
    now
  );
  assert.equal(retired.status, 'retired-after-sign');
  const next = 'b'.repeat(40);
  store.evidence = {
    ...evidence,
    candidates: [
      {
        ...evidence.candidates[0],
        source: next,
        checkedSource: next,
        ancestors: [source],
      },
    ],
  };
  assert.equal(
    (await reserveNightly(store, now)).reason,
    'second-signing-decision-required'
  );
  assert.equal(
    (await reserveNightly(store, now + 86_400_000)).build,
    '27010301'
  );
});

test('failed CAS cannot issue a signing or a build reservation', async () => {
  const store = fixture();
  const replace = store.replace;
  store.replace = async () => false;
  assert.deepEqual(await reserveNightly(store, now), {
    action: 'skip',
    reason: 'reservation-conflict',
  });
  store.replace = replace;
  const request = await reserveNightly(store, now);
  store.replace = async () => false;
  await assert.rejects(
    recordSigning(store, request, { status: 'signing', run: 2 }, now),
    /reservation changed/iu
  );
  assert.equal((await store.read()).attempts[0].status, 'reserved');
});

test('signed receipts require both times before a successful write', async () => {
  const store = fixture();
  const request = await reserveNightly(store, now);
  await recordSigning(store, request, { status: 'signing', run: 2 }, now);
  const artifact = {
    id: 1,
    run: 2,
    created: now,
    expires: now + 60_000,
    zipSha256: source.padEnd(64, '1'),
    dmgSha256: source.padEnd(64, '2'),
    cipherSha256: source.padEnd(64, '3'),
  };
  for (const fault of [
    { created: undefined },
    { created: now + 1 },
    { zipSha256: 'bad' },
    { expires: undefined },
    { expires: now },
  ])
    await assert.rejects(
      recordSigning(
        store,
        request,
        {
          status: 'signed',
          artifact: { ...artifact, ...fault },
        },
        now
      ),
      /artifact lifetime|regular expression/u
    );
  assert.equal((await store.read()).attempts[0].status, 'signing');
});

test('unknown open reservation and an occupied signing source are fenced', async () => {
  const store = fixture();
  const request = await reserveNightly(store, now);
  const state = await store.read();
  const other = {
    ...state.attempts[0],
    build: '27010101',
    day: '270101',
    status: 'signing',
  };
  await store.replace(state.revision, {
    ...state,
    attempts: [...state.attempts, other],
  });
  await assert.rejects(
    recordSigning(store, request, { status: 'signing', run: 1 }, now),
    /Another signing/u
  );
  const next = await store.read();
  const signed = {
    ...other,
    status: 'signed',
    artifact: { expires: now + 1000 },
  };
  await store.replace(next.revision, {
    ...next,
    attempts: [next.attempts[0], signed],
  });
  await assert.rejects(
    recordSigning(store, request, { status: 'signing', run: 1 }, now),
    /already signed/u
  );
});

test('the same due time cannot reserve a second check under a different run', async () => {
  const store = fixture();
  const scheduledAt = now + 11 * 60_000;
  assert.equal(
    await reserveCheck(store, { id: '1', scheduledAt }, scheduledAt),
    true
  );
  assert.equal(
    await reserveCheck(store, { id: '2', scheduledAt }, scheduledAt),
    false
  );
  assert.equal(
    await reserveCheck(
      store,
      { id: '3', scheduledAt: scheduledAt + 60_000 },
      scheduledAt + 60_000
    ),
    false
  );
});

test('five fixed daily checks cannot exceed 300 attempted API calls', async () => {
  const store = fixture();
  let requests = 0;
  for (let index = 0; index < 5; index++) {
    const scheduledAt = now + 11 * 60_000 + index * 3 * 3_600_000;
    assert.equal(
      await reserveCheck(
        store,
        { id: String(index + 1), scheduledAt },
        scheduledAt
      ),
      true
    );
    const check = budgetedRead(() => ++requests);
    for (let count = 0; count < 60; count++) check.read('fixture');
    assert.throws(() => check.read('fixture'), /budget exhausted/u);
  }
  assert.equal(requests, 300);
});
