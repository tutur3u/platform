import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { metadataStringIsSafe } from './release-cf-queue-payload.mjs';
import { cfQueueJob, submitCfJob } from './release-cf-queue.mjs';
import {
  record,
  input,
  authority,
  job,
  run,
} from './release-cf-queue-test-helper.mjs';

for (const shape of ['host-label', 'dot-segment'])
  test(`2000 artifact URLs reject ${shape} before every authority boundary`, async () => {
    const valid = job();
    let contacts = 0;
    const port = authority();
    port.submit = port.beginPhase = async () => {
      contacts++;
      throw new Error('Unexpected authority contact');
    };
    for (let sample = 0; sample < 2000; sample++) {
      const secret = randomBytes(19).toString('hex').slice(0, 37),
        digest = randomBytes(32).toString('hex');
      const value =
        shape === 'host-label'
          ? `https://${secret}.tuturuuu.com/sealed/${digest}`
          : `https://finance.tuturuuu.com/${secret}/../sealed/${digest}`;
      const values = input();
      values.artifact.id = value;
      assert.throws(() => cfQueueJob(structuredClone(record), values));
      const payload = structuredClone(valid);
      payload.artifact.id = value;
      await assert.rejects(() => submitCfJob(port, payload));
      await assert.rejects(() =>
        run(
          port,
          async () => {
            contacts++;
          },
          payload
        )
      );
    }
    assert.equal(contacts, 0);
  });
test('artifact URLs require canonical bytes and the app canonical host', async () => {
  const digest = randomBytes(32).toString('hex');
  for (const value of [
    `https://finance.tuturuuu.com/./sealed/${digest}`,
    `https://finance.tuturuuu.com:443/sealed/${digest}`,
    `https://finance.tuturuuu.com:8443/sealed/${digest}`,
    `https://FINANCE.tuturuuu.com/sealed/${digest}`,
    `https://finance.tuturuuu.com/%73ealed/${digest}`,
    `https://finance.tuturuuu.com/sealed/%61${digest.slice(1)}`,
    `https://owner@finance.tuturuuu.com/sealed/${digest}`,
    `https://finance.tuturuuu.com/sealed/${digest}?x=1`,
    `https://finance.tuturuuu.com/sealed/${digest}#x`,
    `https://mail.tuturuuu.com/sealed/${digest}`,
    `https://artifacts.tuturuuu.com/sealed/${digest}`,
    `https://tuturuuu.com/sealed/${digest}`,
    `http://finance.tuturuuu.com/sealed/${digest}`,
  ]) {
    const values = input();
    values.artifact.id = value;
    assert.throws(() => cfQueueJob(structuredClone(record), values));
  }
  const values = input();
  values.artifact.id = `https://finance.tuturuuu.com/sealed/${digest}`;
  const payload = cfQueueJob(structuredClone(record), values);
  const port = authority();
  await submitCfJob(port, payload);
  assert.equal((await run(port, undefined, payload)).status, 'succeeded');
  assert.equal([...port.state.jobs.values()].length, 1);
});
const slugs = [
  'cf-wave1-finance-production-publish',
  'cf-wave1-finance-camelCase-production',
  'release-2026-11-17-finance-production-publish',
  'cloudflare-workers-deploy-wave1',
  'cf-wave1/tuturuuu-finance/version-readback/latest',
  'operation-finance-publish-attempt-0002',
  'tuturuuu-finance-production-2026',
  'wave1-native-finance-cutover-packet-v2',
  'thread/d363-lead/d401-cf-release-recipe',
  'releaseRecipeFinanceProductionPublish',
  'ProductionPublicationPolicyCheckpoint',
  'finance-production-deploy-approval-ref-0001',
  'github:tutur3u/platform/actions/runs/19234567890',
];
test('readable digit-bearing and camelCase slugs pass all metadata positions', async () => {
  for (const value of slugs) {
    for (const field of [
      'unreviewed',
      'authorizationRefs',
      'verificationRefs',
      'providerOperationId',
      'actor',
      'owningThread',
    ])
      assert.equal(metadataStringIsSafe(value, field), true, value);
    const values = input();
    values.authorizationRefs = [value];
    values.provenance = { actor: value, owningThread: value };
    const payload = cfQueueJob(structuredClone(record), values);
    const result = await run(
      authority(),
      async () => ({ providerOperationId: value, verificationRefs: [value] }),
      payload
    );
    assert.equal(result.status, 'succeeded', value);
  }
});
// The opaque-segment matcher is a heuristic: about one random letter run in a
// million reads as camelCase words. A fixed default seed keeps CI
// deterministic; set RELEASE_SLUG_SEED to explore other samples, and every
// failure prints the seed and value to reproduce it.
const slugSeed =
  process.env.RELEASE_SLUG_SEED || 'release-cf-queue-url-slugs-v1';
function seededBytes(seed) {
  let counter = 0;
  return (length) => {
    const out = Buffer.alloc(length);
    for (let offset = 0; offset < length; offset += 32)
      createHash('sha256')
        .update(`${seed}:${counter++}`)
        .digest()
        .copy(out, offset, 0, Math.min(32, length - offset));
    return out;
  };
}
function seededUuid(bytes) {
  const raw = bytes(16);
  raw[6] = (raw[6] & 0x0f) | 0x40;
  raw[8] = (raw[8] & 0x3f) | 0x80;
  const hex = raw.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
test('2000 wrapper and chained slug cases keep opaque segments refused', () => {
  const bytes = seededBytes(slugSeed);
  for (let sample = 0; sample < 2000; sample++) {
    const uuid = seededUuid(bytes),
      secret = bytes(20).toString('hex');
    const mixed = bytes(24).toString('base64url');
    for (const slug of slugs) {
      for (const wrapper of [
        `${slug}:${uuid}`,
        `job-${uuid}/${slug}`,
        `${uuid}-${uuid}/${slug}`,
      ])
        assert.equal(
          metadataStringIsSafe(wrapper, 'verificationRefs'),
          true,
          `seed ${slugSeed}: ${wrapper}`
        );
      for (const value of [
        `${slug}:${secret}`,
        `${uuid}-${secret}`,
        `${slug}/${mixed}`,
        `job-${uuid}-${mixed}`,
        `${mixed}/${slug}`,
      ])
        assert.equal(
          metadataStringIsSafe(value, 'verificationRefs'),
          false,
          `seed ${slugSeed}: ${value}`
        );
    }
  }
});

test('random case-alternating letter runs are not read as camelCase words', () => {
  // A 24-byte base64url value whose first half splits into short vowel-less
  // humps ("vx", "Jwm", "Sn", "Sj") and is refused rather than read as camelCase.
  const opaque = 'vxJwmFoVeEgSnSj-aluwVweVkuygYsXg';
  for (const value of [
    opaque,
    `cf-wave1-finance-production-publish/${opaque}`,
    `${opaque}/cf-wave1-finance-production-publish`,
    `job-05b4cc42-bd29-461a-b99e-f423ea2ae15b-${opaque}`,
  ])
    assert.equal(metadataStringIsSafe(value, 'verificationRefs'), false, value);
  // One short acronym hump stays readable in a long token and in a long slug.
  for (const value of [
    'bridgeRpcSigningStringProductionTarget',
    'maxDbPoolSizeForReleaseWorkerBridge',
    'cf-wave1-finance-production-publish/bridgeRpcSigningString',
    'cf-wave1-finance-production-publish/maxDbPoolSize',
  ])
    assert.equal(metadataStringIsSafe(value, 'verificationRefs'), true, value);
});

test('mixed thirty-character opaque segments and chained hex are refused', () => {
  for (const value of [
    'aB3dE5gH7jK9mN2pQ4sT6vW8yZ0cF1',
    'ab3de5gh7jk9mn2pq4st6vw8yz0cf1x',
    '1234abcdef12-3456abcdef78-90abcdef1234',
  ]) {
    for (const wrapper of [value, `job-${value}`, `refs/${value}/latest`])
      assert.equal(metadataStringIsSafe(wrapper, 'verificationRefs'), false);
  }
});
