import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetedRead, dailySlot, vietnamDay } from './daily-slot.mjs';

const now = Date.parse('2027-01-02T01:00:00Z');
const source = 'a'.repeat(40);
const candidate = {
  source,
  position: 0,
  checkedSource: source,
  committed: now - 1000,
  green: true,
  advances: true,
};
const ledger = {
  complete: true,
  revision: 'etag',
  offersComplete: true,
  offers: [],
  attempts: [],
  withdrawn: [],
};
const input = { now, enabled: true, candidates: [candidate], ledger };
const choose = (attempts, time = now, extra = {}) =>
  dailySlot({ ...input, now: time, ledger: { ...ledger, attempts }, ...extra });
const beforeSign = (number) => ({
  source,
  build: '2701020' + number,
  status: 'failed-before-sign',
});
const signed = {
  ...beforeSign(1),
  status: 'signed',
  artifact: {
    id: 4,
    created: now - 1000,
    expires: now + 1_000,
    available: true,
    zipSha256: 'a'.repeat(64),
    dmgSha256: 'b'.repeat(64),
    cipherSha256: 'c'.repeat(64),
  },
};

test('late checks use only the current Vietnamese calendar day', () => {
  assert.equal(vietnamDay(Date.parse('2027-01-01T16:59:59Z')), '270101');
  assert.equal(vietnamDay(Date.parse('2027-01-01T17:00:00Z')), '270102');
  assert.equal(choose([]).build, '27010201');
  assert.equal(choose([beforeSign(1)]).build, '27010202');
  assert.equal(choose([1, 2, 3].map(beforeSign)).reason, 'attempt-limit');
  assert.equal(
    choose([{ ...beforeSign(1), status: 'signing' }]).reason,
    'signing-result-unknown'
  );
});

test('only exact recent source evidence is eligible and a published source is unchanged', () => {
  for (const bad of [
    { checkedSource: 'b'.repeat(40) },
    { advances: false },
    { committed: now - 8 * 86_400_000 },
    { green: false },
  ])
    assert.equal(
      choose([], now, { candidates: [{ ...candidate, ...bad }] }).reason,
      'no-green-source'
    );
  assert.equal(
    choose([], now, {
      lastOffered: { source, build: '27010101' },
      candidates: [{ ...candidate, advances: false }],
    }).reason,
    'unchanged'
  );
});

test('delivery resumes with exact artifacts and replacement uses a new source and number', () => {
  const resume = choose([signed]);
  assert.equal(resume.action, 'resume');
  assert.deepEqual(resume.attempt.artifact, signed.artifact);
  assert.equal(
    choose([signed], now + 1000).reason,
    'second-signing-decision-required'
  );
  assert.equal(choose([signed], now + 86_400_000).build, '27010301');
  const next = 'b'.repeat(40);
  assert.equal(
    choose([signed], now + 1000, {
      candidates: [
        {
          ...candidate,
          source: next,
          checkedSource: next,
          ancestors: [source],
        },
      ],
    }).reason,
    'second-signing-decision-required'
  );
  assert.equal(
    choose([signed], now, {
      ledger: { ...ledger, attempts: [signed], withdrawn: [signed.build] },
      candidates: [
        {
          ...candidate,
          source: next,
          checkedSource: next,
          ancestors: [source],
        },
      ],
    }).reason,
    'second-signing-decision-required'
  );
  assert.equal(
    choose([signed], now + 86_400_000, {
      candidates: [
        {
          ...candidate,
          source: next,
          checkedSource: next,
          ancestors: [source],
        },
      ],
    }).build,
    '27010301'
  );
  assert.equal(choose([signed], now, { enabled: false }).reason, 'stopped');
});

test('the API request budget counts failures, and request 61 never leaves the process', () => {
  let sent = 0;
  const budget = budgetedRead(() => {
    sent++;
    throw new Error('provider fault');
  });
  for (let n = 0; n < 60; n++)
    assert.throws(() => budget.read('fixture'), /provider fault/u);
  assert.throws(() => budget.read('fixture'), /budget exhausted/u);
  assert.equal(sent, 60);
});

test('a replacement cannot go backwards and input order does not select the source', () => {
  const older = {
    ...candidate,
    source: 'b'.repeat(40),
    checkedSource: 'b'.repeat(40),
    position: 2,
  };
  const newer = {
    ...candidate,
    source: 'c'.repeat(40),
    checkedSource: 'c'.repeat(40),
    ancestors: [source],
  };
  assert.equal(
    choose([], now, { candidates: [older, newer] }).source,
    newer.source
  );
  const retired = { ...ledger, attempts: [signed], withdrawn: [signed.build] };
  assert.equal(
    choose([], now, { ledger: retired, candidates: [older, candidate] }).reason,
    'withdrawn-source-needs-successor'
  );
  assert.equal(
    choose([], now, { ledger: retired, candidates: [older, newer] }).reason,
    'second-signing-decision-required'
  );
  assert.equal(
    choose([signed], now + 1000, { candidates: [older] }).reason,
    'signed-artifact-expired'
  );
});

test('an already published signature keeps the day closed even after artifact expiry', () => {
  const next = 'b'.repeat(40);
  const ledgerWithOffer = {
    ...ledger,
    attempts: [signed],
    offers: [{ source, build: signed.build }],
  };
  assert.equal(
    choose([], now + 1000, {
      ledger: ledgerWithOffer,
      candidates: [
        {
          ...candidate,
          source: next,
          checkedSource: next,
          ancestors: [source],
        },
      ],
    }).reason,
    'day-already-signed'
  );
});

test('ledger admission needs both inventories and refuses unavailable assets and future sources', () => {
  for (const missing of [{ complete: false }, { offersComplete: false }])
    assert.throws(() => choose([], now, { ledger: { ...ledger, ...missing } }));
  assert.equal(
    choose([{ ...signed, artifact: { ...signed.artifact, available: false } }])
      .reason,
    'artifact-unavailable'
  );
  assert.equal(
    choose([], now, { candidates: [{ ...candidate, committed: now + 1 }] })
      .reason,
    'no-green-source'
  );
  assert.equal(
    choose([], now, { ledger: { ...ledger, withdrawn: ['27010204'] } }).build,
    '27010205'
  );
  const retired = { ...signed, status: 'retired-after-sign' };
  const older = {
    ...candidate,
    source: 'b'.repeat(40),
    checkedSource: 'b'.repeat(40),
  };
  assert.equal(
    choose([retired], now + 86400000, { candidates: [older] }).reason,
    'no-green-source'
  );
});

test('same-day replacement names the exact second signature in a separate decision', () => {
  const nowAfter = now + 1000;
  const decision = {
    action: 'second-signing',
    reviewed: true,
    reviewPR: 42,
    source,
    build: '27010202',
    day: '270102',
    until: nowAfter + 1000,
  };
  assert.equal(
    choose([signed], nowAfter, { additionalSigning: decision }).build,
    '27010202'
  );
  for (const changes of [
    { source: 'b'.repeat(40) },
    { build: '27010203' },
    { reviewed: false },
    { until: nowAfter },
  ])
    assert.equal(
      choose([signed], nowAfter, {
        additionalSigning: { ...decision, ...changes },
      }).reason,
      'second-signing-decision-required'
    );
});
