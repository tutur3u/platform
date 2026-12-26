import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { serving } from './web-vinext-hosted-accept.fixture.mjs';
import { MESSAGE, TAG, message } from './web-vinext-hosted-candidate.mjs';
import { publishFamilies } from './web-vinext-hosted-publish.mjs';
import { receiptFixture } from './web-vinext-hosted-receipt-chain.fixture.mjs';
import {
  deployment,
  FAMILY,
  NEXT,
  PRIOR,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  restoreWebVersion,
  rollbackPlan,
} from './web-vinext-hosted-rollback.mjs';

test('publish, restore, stop during upload, then publish only the changed family', async (t) => {
  const f = receiptFixture(t);
  const history = [structuredClone(deployment)];
  const writes = [];
  const uploads = [];
  const recorded = [];
  const full = (id) => [{ version_id: id, percentage: 100 }];
  const other = { ...f.target, family: 'web-rest' };
  const unchanged = {
    id: randomUUID(),
    annotations: { [MESSAGE]: message(other), [TAG]: other.digest },
  };
  const untouched = { id: randomUUID(), versions: full(unchanged.id) };
  let candidate = f.bottom.version;
  let recovering = false;
  let stop = false;
  const provider = {
    async snapshot(target) {
      if (target === other)
        return { sha: NEXT, version: unchanged, deployment: untouched };
      if (recovering) return f.provider.snapshot(target);
      return { sha: PRIOR, version: serving, deployment: history[0] };
    },
    active: async () => history[0],
    versionIdentity: async (_, id) =>
      id === serving.id ? PRIOR : f.bottom.sha,
    async upload(target) {
      assert.equal(target.family, FAMILY);
      uploads.push(candidate.id);
      return candidate;
    },
    async assign(target, expected, shares, mark, options) {
      assert.equal(target.family, FAMILY);
      assert.deepEqual(expected, history[0]);
      options.onSending?.();
      const next = {
        id: randomUUID(),
        annotations: { [MESSAGE]: mark },
        versions: Object.entries(shares).map(([version_id, percentage]) => ({
          version_id,
          percentage,
        })),
      };
      writes.push(mark);
      history.unshift(next);
      options.onAccepted(next.id);
      return next;
    },
    async verifyActive(target, active, version) {
      assert.deepEqual(active, target === other ? untouched : history[0]);
      assert.deepEqual(active.versions, full(version.id));
    },
    async smoke() {},
    async parity() {},
  };
  const path = (id) => join(f.directory, id + '.json');
  const run = (id, targets, runId) => {
    const directory = join(f.directory, 'run-' + id);
    mkdirSync(directory, { mode: 0o700 });
    return publishFamilies(
      { sha: targets[0].seal.sha, runId, targets },
      {
        provider,
        runIdentity: id,
        directory,
        receiptPath: path(id),
        checkPin() {
          if (stop && uploads.length === 2) throw Error('stop after upload');
        },
      }
    );
  };
  const target = (u) => ({
    family: FAMILY,
    digest: u.digest,
    seal: { sha: u.sha },
  });
  // Use the fixture clock for both archived runs, preserving every actual
  // version, phase, preimage and deployment in the publisher's receipts.
  function archive(u, result) {
    const { startedAt, finishedAt } = u.receipt;
    delete u.receipt.failed;
    Object.assign(u.receipt, result, { startedAt, finishedAt });
    if (result.verifiedAt) u.receipt.verifiedAt = finishedAt;
  }
  const first = await run('101', [target(f.bottom)], f.bottom.runId);
  archive(f.bottom, first);
  f.bottom.run.conclusion = 'success';
  await restoreWebVersion(
    rollbackPlan(first, { family: FAMILY, runId: '101' }),
    provider,
    (r) => recorded.push(r.status),
    undefined,
    async () => {}
  );
  assert.deepEqual(recorded, ['armed', 'accepted', 'verified']);
  assert.deepEqual(history[0].versions, full(serving.id));
  candidate = f.top.version;
  stop = true;
  await assert.rejects(
    run('102', [target(f.top)], f.top.runId),
    /stop after upload/u
  );
  archive(f.top, JSON.parse(readFileSync(path('102'), 'utf8')));
  assert.equal(f.top.receipt.families[FAMILY].status, 'uploaded');
  assert.equal(writes.length, 3);
  f.beforeUpload.set('deployments', { deployments: history });
  candidate = f.candidate;
  stop = false;
  recovering = true;
  const result = await run('103', [f.target, other], '104');
  const leg = result.families[FAMILY];
  assert.equal(leg.status, 'live');
  assert.deepEqual(leg.leftoverAcceptance.publishRuns, ['101', '102']);
  assert.equal(leg.leftoverAcceptance.restores[0].kind, 'operator');
  assert.equal(result.families[other.family].status, 'no-op');
  assert.equal(writes.length, 5);
  assert.deepEqual(uploads, [f.bottom.id, f.top.id, f.candidate.id]);
  assert.deepEqual(history[0].versions, full(f.candidate.id));
});
