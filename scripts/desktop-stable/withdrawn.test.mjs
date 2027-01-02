// The files of the withdrawn 1.1.1 stay refused, by every path that could repeat
// their checks or publish them, also if everything else about them were right.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { checkBuild, readBuild } from '../desktop-publish/proof.mjs';
import { source } from '../desktop-publish/approval.mjs';
import { WITHDRAWN } from './contract.mjs';
import { APP_TREE } from './release-source.mjs';
import { assertRecord } from './signed-run.mjs';

const WORDS = /These files are withdrawn/u;
const recordOf = (signing) =>
  createHash('sha256')
    .update(JSON.stringify([source, signing, APP_TREE]))
    .digest('hex');

test('no record lets the withdrawn files through', () => {
  for (const run of [WITHDRAWN.signing, Number(WITHDRAWN.signing)]) {
    const signing = { run };
    assert.throws(
      () => assertRecord(source, signing, recordOf(signing)),
      WORDS
    );
  }
  const other = { run: '10' };
  assertRecord(source, other, recordOf(other));
  assert.throws(() => assertRecord(source, other), /Another signing record/u);
});

test('neither way of publishing takes the withdrawn files', async () => {
  const licence = { run_id: WITHDRAWN.signing };
  const origin = { repository: { full_name: 'tutur3u/platform' } };
  const report = { jobs: [], total_count: 0 };
  for (const checked_run of [WITHDRAWN.repetition, '10', '', undefined]) {
    const value = { licence, signing_claim: 'claim', checked_run };
    assert.throws(
      () => checkBuild(origin, report, value, { run: {}, jobs: report }),
      WORDS
    );
    await assert.rejects(
      readBuild(value, async (path) =>
        path.includes('/jobs') ? report : origin
      ),
      WORDS
    );
  }
});
