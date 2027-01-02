import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../desktop-publish/approval.mjs';
import { sourceTest } from './app-fixture.mjs';
import {
  oneOffText,
  publishText,
  recheckText,
  saidIn,
  sha256,
} from './fill.mjs';
import { RECHECK_LIMITS } from './contract.mjs';
import { assertApproval } from './one-off.mjs';
import { SOURCE } from './release-source.mjs';
import { TRIALS } from './signed-run.mjs';

const tools = 'b'.repeat(40);
const claim = 'stable-sample-01';
const reviewers = ['One', 'Two'];
const now = Date.parse('2027-01-02T10:00:00Z');
const hash = digest('sample');
const signing = {
  run: '10',
  dispatch_sha: 'a'.repeat(40),
  tools_sha: tools,
  claim_id: 'stable-signing-01',
  approval_id: hash,
  files: {
    release: { id: '1', tar: hash, sealed: hash },
    successor: { id: '2', tar: hash, sealed: hash },
  },
};

sourceTest('the text to sign holds only for its request and its time', () => {
  const text = oneOffText({ tools, claim, reviewers }, now);
  const request = {
    tools,
    claim,
    source: SOURCE,
    version: '1.1.2',
    build: '10102',
    approval: sha256(text),
  };
  assert.doesNotThrow(() => assertApproval(text, request, 'make', now));
  assert.throws(() => assertApproval(text, request, 'make', now - 1000));
  assert.throws(() =>
    assertApproval(text, { ...request, tools: 'c'.repeat(40) }, 'make', now)
  );
  assert.equal(JSON.parse(text).publish, false);
  for (const names of [['One'], ['One', 'one'], ['One', '']])
    assert.throws(() => oneOffText({ tools, claim, reviewers: names }, now));
  assert.throws(() => oneOffText({ tools: 'b', claim, reviewers }, now));
});

sourceTest('the text to try again binds the facts and both reviews', () => {
  const facts = {
    signing,
    tools_changed: ['desktop-stable/use.mjs'],
    failed: [TRIALS[0]],
    earlier: [{ run: '20', conclusion: 'failure' }],
    deadline: Date.parse(RECHECK_LIMITS.close) + 1000,
  };
  const given = { tools, claim, reviewers, facts };
  const reason = 'Run 20 pressed a button that has another name.';
  const text = recheckText({ ...given, reason }, now);
  const { reviews, ...rest } = JSON.parse(text);
  for (const review of reviews)
    assert.equal(review.decision_sha256, sha256(JSON.stringify(rest)));
  assert.deepEqual(rest.until, RECHECK_LIMITS);
  // The signed files go earlier, so the repetition ends earlier as well.
  const sooner = { ...facts, deadline: Date.parse('2027-01-04T05:00:30.500Z') };
  assert.deepEqual(
    JSON.parse(recheckText({ ...given, reason, facts: sooner }, now)).until,
    { try: '2027-01-04T04:00:30Z', close: '2027-01-04T05:00:30Z' }
  );
  assert.throws(() =>
    recheckText({ ...given, reason, facts: { ...facts, deadline: NaN } }, now)
  );
  // The reason has to name the last failed repetition.
  assert.throws(() =>
    recheckText({ ...given, reason: 'It pressed another button.' }, now)
  );
  // Another signing record than the one in the tools.
  assert.throws(() => recheckText({ ...given, reason }, now, hash));
});

sourceTest('the text to publish is what the publication accepts', () => {
  const found = {
    run_id: '10',
    source_completed_at: new Date(now - 1000).toISOString(),
    dispatch_sha: signing.dispatch_sha,
    signing_sha: tools,
    signing_claim: signing.claim_id,
    signing_approval: hash,
    receipt_sha256: hash,
    dmg_sha256: hash,
    zip_sha256: hash,
    signed_engine_sha256: hash,
  };
  const worker = '00000000-0000-0000-0000-000000000001';
  const write = (change = {}) =>
    JSON.parse(
      publishText({ tools, claim, worker, found: { ...found, ...change } }, now)
    );
  assert.equal(write().previous_version, '1.1.1');
  assert.equal(write({ checked_run: '20' }).checked_run, '20');
  for (const change of [
    { zip_sha256: undefined },
    { checked_run: '10' },
    { source_completed_at: new Date(now + 1000).toISOString() },
  ])
    assert.throws(() => write(change));
});

test('a value of a log is taken only if the log agrees with itself', () => {
  const log = (sum) => `2027-01-02T10:00:00Z release_tar ${sum}\n`;
  assert.equal(saidIn(log(hash) + log(hash), 'release_tar'), hash);
  assert.equal(
    saidIn(`  RELEASE_EXPECTED_SHA: ${tools}\n`, 'RELEASE_EXPECTED_SHA'),
    tools
  );
  for (const text of ['', log(hash) + log(digest('other')), log('abc')])
    assert.throws(() => saidIn(text, 'release_tar'));
});
