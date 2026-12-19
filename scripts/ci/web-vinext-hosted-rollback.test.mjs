import assert from 'node:assert/strict';
import test from 'node:test';
import {
  restoreWebVersion,
  rollbackInput,
  rollbackPlan,
} from './web-vinext-hosted-rollback.mjs';

const prior = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const deployed = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const promotion = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const restoration = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const sha = 'e'.repeat(40);
const previousSha = 'f'.repeat(40);
const input = { family: 'api-core', runId: '123' };
const receipt = {
  runIdentity: input.runId,
  sha,
  verifiedAt: '2026-12-04T00:00:00.000Z',
  families: {
    'api-core': {
      status: 'live',
      preimage: { version: prior },
      candidateVersion: deployed,
      promoteDeployment: promotion,
    },
  },
};

test('a rollback requires protected main dispatch and one exact CI rollout', () => {
  const env = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF: 'refs/heads/main',
    VINEXT_FAMILIES: input.family,
    VINEXT_ROLLBACK_RUN_ID: input.runId,
  };
  assert.deepEqual(rollbackInput(env), input);
  assert.throws(() =>
    rollbackInput({ ...env, VINEXT_INDEPENDENT_RELEASE: 'true' })
  );
  assert.throws(() =>
    rollbackInput({ ...env, VINEXT_FAMILIES: 'api-core,api-ops' })
  );
  assert.throws(() => rollbackPlan({ ...receipt, failed: true }, input));
  assert.throws(() => rollbackPlan(receipt, { ...input, runId: '222' }));
  assert.equal(rollbackPlan(receipt, input).priorVersion, prior);
});

test('rollback refuses a later active deployment before moving traffic', async () => {
  const plan = rollbackPlan(receipt, input);
  await assert.rejects(
    restoreWebVersion(
      plan,
      {
        active: async () => ({ id: restoration }),
        assign: () => assert.fail('unexpected write'),
      },
      () => {}
    ),
    /rollout changed/
  );
});

test('rollback restores the recorded version and verifies its exact full rollout', async () => {
  const plan = rollbackPlan(receipt, input);
  const records = [];
  const current = {
    id: promotion,
    versions: [{ version_id: deployed, percentage: 100 }],
  };
  const restored = {
    id: restoration,
    versions: [{ version_id: prior, percentage: 100 }],
  };
  let active = current;
  await restoreWebVersion(
    plan,
    {
      active: async () => active,
      versionIdentity: async (_family, version) =>
        version === prior ? previousSha : sha,
      assign: async (
        target,
        expected,
        shares,
        message,
        { rollback, onAccepted }
      ) => {
        assert.equal(target.seal.sha, previousSha);
        assert.equal(expected, current);
        assert.deepEqual(shares, { [prior]: 100 });
        assert.equal(message, `hosted vinext rollback 123 api-core ${sha}`);
        assert.ok(rollback);
        active = restored;
        onAccepted(restored.id);
        return restored;
      },
      smoke: async (target) => assert.equal(target.seal.sha, previousSha),
    },
    (record) => records.push(record),
    undefined,
    async () => {}
  );
  assert.deepEqual(
    records.map(({ status }) => status),
    ['armed', 'accepted', 'verified']
  );
});
