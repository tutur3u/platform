import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { captureBefore, settingsPlan } from './cf-worker-settings.mjs';
import { liveWorker } from './cf-worker-settings-transition.fixture.mjs';

const coordinator = JSON.parse(
  readFileSync(
    new URL(
      './fixtures/cf-worker-parity/deploy-coordinator.json',
      import.meta.url
    ),
    'utf8'
  )
);
// An additive secrets transition on the coordinator identity: the reviewed
// shortener readback token is the only added name.
const ADDED = 'DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN';
const plan = settingsPlan({
  identity: coordinator.identity,
  previousIdentity: {
    ...coordinator.identity,
    secrets: coordinator.identity.secrets.filter((name) => name !== ADDED),
  },
  transition: {
    decision: 'SECRET-STAGE-1: additive coordinator readback secret fixture',
    fields: ['secrets'],
  },
});
// The live coordinator serves its recorded custom domain in production.
const credentials = (identity) => ({
  accountId: coordinator.identity.accountId,
  token: 'disposable-fixture',
  fetchImpl: liveWorker(identity, {
    domains: identity.routes.map(({ pattern }) => ({
      service: identity.name,
      hostname: pattern,
      environment: 'production',
    })),
  }).fetchImpl,
});
const withSecrets = (identity, secrets) => ({ ...identity, secrets });

test('the fixture transition adds one secret and nothing else', () => {
  assert.deepEqual(plan.transition.fields, ['secrets']);
  const added = plan.target.secrets.filter(
    (name) => !plan.previous.secrets.includes(name)
  );
  assert.deepEqual(added, [ADDED]);
});

test('the recorded coordinator target reads as the target stage', async () => {
  const recorded = settingsPlan(coordinator);
  const before = await captureBefore({
    plan: recorded,
    ...credentials(recorded.target),
  });
  assert.equal(before.stage, 'target');
});

test('a live Worker holding every target secret reads as the target stage', async () => {
  const before = await captureBefore({
    plan,
    ...credentials(plan.target),
  });
  assert.equal(before.stage, 'target');
});

test('a live Worker holding only the previous secrets reads as the previous stage', async () => {
  const before = await captureBefore({
    plan,
    ...credentials(plan.previous),
  });
  assert.equal(before.stage, 'previous');
});

test('a removal transition reads the mirror stages', async () => {
  const removal = {
    ...plan,
    previous: plan.target,
    target: plan.previous,
  };
  const target = await captureBefore({
    plan: removal,
    ...credentials(plan.previous),
  });
  assert.equal(target.stage, 'target');
  const previous = await captureBefore({
    plan: removal,
    ...credentials(plan.target),
  });
  assert.equal(previous.stage, 'previous');
});

for (const [label, secrets] of [
  ['an extra unknown secret', [...plan.target.secrets, 'UNREVIEWED_SECRET']],
  [
    'a partial transition',
    plan.target.secrets.filter(
      (name) => name !== 'DEPLOY_COORDINATOR_SATELLITE_CF_READ_TOKEN'
    ),
  ],
]) {
  test(`${label} matches no stage and does not echo secret names`, async () => {
    await assert.rejects(
      captureBefore({
        plan,
        ...credentials(withSecrets(plan.target, secrets)),
      }),
      (error) => {
        assert.match(error.message, /match no recorded transition stage/);
        assert.doesNotMatch(error.message, /UNREVIEWED_SECRET/);
        return true;
      }
    );
  });
}

test('a plan whose stages both match the live Worker fails closed', async () => {
  const ambiguous = { ...plan, previous: plan.target };
  await assert.rejects(
    captureBefore({ plan: ambiguous, ...credentials(plan.target) }),
    /match more than one recorded transition stage/
  );
});
