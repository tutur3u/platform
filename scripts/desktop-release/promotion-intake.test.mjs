import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { stageInput, takeInput, validateInputs } from './promotion-intake.mjs';
import { context, open, checkPrevious } from './promotion-packet.mjs';

const origin = 'https://example.invalid';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const env = {
  GITHUB_REPOSITORY: 'tutur3u/platform',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_EVENT_NAME: 'schedule',
  GITHUB_RUN_ID: '123',
  GITHUB_SHA: 'a'.repeat(40),
  STABLE_PHASE: 'prepare',
  STABLE_EVIDENCE_PUBLIC_KEY: publicKey.export({ format: 'pem', type: 'spki' }),
};
const ctx = context(env);
const reservation = {
  active: true,
  run: ctx.run,
  id: 'e'.repeat(64),
  expiresAt: 1100,
};
const now = 100;
const claims = {
  iss: 'https://token.actions.githubusercontent.com',
  aud: origin,
  repository: env.GITHUB_REPOSITORY,
  ref: env.GITHUB_REF,
  sha: ctx.toolsSha,
  workflow_sha: ctx.toolsSha,
  workflow_ref:
    'tutur3u/platform/.github/workflows/desktop-stable-promotion.yaml@refs/heads/main',
  event_name: 'schedule',
  run_id: ctx.run,
  run_attempt: '1',
  environment: 'desktop-stable-check',
};

test('signed evidence expires and cannot move between attempts, phases or commits', () => {
  const raw = Buffer.from(
    JSON.stringify({
      context: ctx,
      pin: 'a'.repeat(64),
      refresh: false,
      issuedAt: now,
      expiresAt: now + 300000,
      packet: { ok: true },
    })
  );
  const signature = sign(null, raw, privateKey).toString('base64');
  assert.deepEqual(open(raw, signature, env, now), { ok: true });
  for (const change of [
    { GITHUB_SHA: 'b'.repeat(40) },
    { GITHUB_RUN_ID: '234' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { STABLE_PHASE: 'sign' },
    { GITHUB_EVENT_NAME: 'pull_request' },
  ])
    assert.throws(() => open(raw, signature, { ...env, ...change }, now));
  assert.throws(() => open(raw, signature, env, now + 300000));
  assert.throws(() => open(raw, signature, env, now - 1));
  assert.throws(() =>
    open(Buffer.concat([raw, Buffer.from(' ')]), signature, env, now)
  );
});

test('encrypted handoff is bound to the reservation, role, bytes and authenticated caller', async () => {
  const objects = new Map();
  const services = {
    clock: () => now,
    verifyOidc: async () => claims,
    readApproved: async () => Buffer.from('fixture'),
    encrypt: async (bytes, recipient) =>
      Buffer.concat([Buffer.from(recipient), bytes]),
    createOnly: async (path, bytes) => {
      if (objects.has(path)) return false;
      objects.set(path, bytes);
      return true;
    },
    takeOnce: async (path) => {
      const bytes = objects.get(path);
      assert.ok(objects.delete(path));
      return bytes;
    },
  };
  const args = {
    context: ctx,
    role: 'checkpoint',
    origin,
    reservation,
    expiresAt: 1000,
  };
  const item = await stageInput(args, services);
  const path = new URL(item.url).pathname;
  const request = { ...args, path, item, token: 'fixture' };
  const validate = (entry) =>
    validateInputs({ checkpoint: entry }, origin, {}, ctx, reservation, now);
  validate(item);
  for (const change of [
    { phase: 'sign' },
    { role: 'engine' },
    { expiresAt: now },
    { run: '2' },
    { reservationId: 'a'.repeat(64) },
    { target: 'other' },
    { size: -1 },
    { url: origin + '/other' },
  ])
    assert.throws(() => validate({ ...item, ...change }));
  await assert.rejects(stageInput(args, services));
  await assert.rejects(stageInput({ ...args, role: 'source' }, services));
  for (const change of [
    { environment: 'desktop-beta' },
    { event_name: 'pull_request' },
    { run_attempt: '2' },
    { aud: 'foreign' },
  ])
    await assert.rejects(
      takeInput(request, {
        ...services,
        verifyOidc: async () => ({ ...claims, ...change }),
      })
    );
  await assert.rejects(
    takeInput(request, {
      ...services,
      takeOnce: async () => Buffer.alloc(item.size),
    })
  );
  assert.equal((await takeInput(request, services)).length, item.size);
  await assert.rejects(takeInput(request, services));
});

test('the previous published build and verified ZIP must agree', () => {
  const previous = {
    version: '1.1.1',
    build: '10101',
    size: 177698607,
    sha256: '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a',
  };
  const history = {
    lastPublished: { ...previous, artifactSha256: previous.sha256 },
  };
  checkPrevious({ previous, history });
  history.lastPublished.artifactSha256 = 'b'.repeat(64);
  assert.throws(() => checkPrevious({ previous, history }));
});

test(
  'protected scheduler issues one authenticated empty-catalog decision for this revision',
  { skip: !process.env.STABLE_CHECKPOINT_DIR },
  async () => {
    const { checkpoint, release, checkpointSha256 } =
      await import('./stable-checkpoint.mjs');
    const { schedulerResponse, assemble } =
      await import('./promotion-packet.mjs');
    const at = Date.UTC(2027, 0, 6, 3);
    const settings = {
      ...env,
      STABLE_CHECKPOINT_DIR: process.env.STABLE_CHECKPOINT_DIR,
      STABLE_INPUT_ORIGIN: origin,
      STABLE_SCHEDULER_ORIGIN: origin,
    };
    const { target } = checkpoint(settings.STABLE_CHECKPOINT_DIR);
    const lease = { ...reservation, expiresAt: at + 120000 };
    const item = await stageInput(
      {
        context: ctx,
        reservation: lease,
        role: 'checkpoint',
        origin,
        expiresAt: at + 60000,
      },
      {
        clock: () => at,
        readApproved: async () => Buffer.from('input'),
        encrypt: async () => Buffer.from('synthetic ciphertext'),
        createOnly: async () => true,
      }
    );
    const packet = {
      stable: {
        ...release,
        checkpointSha256,
        os: target.os,
        arch: target.arch,
        channel: 'stable',
        version: '1.1.2',
        build: '10102',
        sha: target.sha,
        engineSha256: target.engineSha256,
      },
      facts: {
        scheduledAt: at,
        clockOwner: true,
        enabled: true,
        targetReady: true,
        identityVerified: true,
        pinVerified: true,
        catalog: { complete: true, items: [] },
        inputs: { checkpoint: item },
        reservation: lease,
      },
    };
    const request = new Request(origin + '/v1/stable/123/prepare', {
      headers: { authorization: 'Bearer fixture' },
    });
    const used = new Set();
    let grant,
      claimsMade = 0;
    const services = {
      key: privateKey,
      clock: () => at,
      verifyOidc: async () => claims,
      readSnapshot: async () => ({
        context: ctx,
        at,
        packet,
        revision: 'a'.repeat(64),
      }),
      readGrant: async () => grant,
      claimPhase: async (_, revision, time, pin) => {
        claimsMade++;
        if (used.has(revision)) return false;
        used.add(revision);
        grant = { pin, revision, expiresAt: time + 10000, active: true };
        return true;
      },
    };
    const response = await schedulerResponse(request, settings, services);
    const original = Buffer.from(await response.arrayBuffer());
    assert.throws(() =>
      open(
        original,
        response.headers.get('x-stable-signature'),
        settings,
        grant.expiresAt
      )
    );
    const input = open(
      original,
      response.headers.get('x-stable-signature'),
      settings,
      at
    );
    assert.equal(assemble(input, settings, at).toolsSha, ctx.toolsSha);
    const refresh = new Request(request.url + '/refresh', {
      headers: { authorization: 'Bearer fixture', 'x-stable-grant': grant.pin },
    });
    for (let i = 1; i <= 3; i++) {
      const renewed = await schedulerResponse(refresh, settings, {
        ...services,
        clock: () => at + i,
      });
      const bytes = Buffer.from(await renewed.arrayBuffer());
      const sig = renewed.headers.get('x-stable-signature');
      assert.deepEqual(open(bytes, sig, settings, at + i, grant.pin), input);
      assert.throws(() =>
        open(bytes, sig, settings, grant.expiresAt, grant.pin)
      );
      assert.throws(() => open(bytes, sig, settings, at + i));
      assert.throws(() => open(bytes, sig, settings, at + i, '0'.repeat(64)));
    }
    for (const delta of [110000, 5000]) {
      const renewed = await schedulerResponse(refresh, settings, {
        ...services,
        readSnapshot: async () => {
          const next = structuredClone(await services.readSnapshot());
          next.packet.facts.inputs.checkpoint.expiresAt = at + delta;
          return next;
        },
      });
      const fresh = open(
        Buffer.from(await renewed.arrayBuffer()),
        renewed.headers.get('x-stable-signature'),
        settings,
        at,
        grant.pin
      );
      assert.equal(fresh.facts.inputs.checkpoint.expiresAt, at + delta);
      assert.equal(
        fresh.facts.inputs.checkpoint.sha256,
        input.facts.inputs.checkpoint.sha256
      );
    }
    for (const override of [
      { readGrant: async () => null },
      { readGrant: async () => ({ ...grant, active: false }) },
      { readGrant: async () => ({ ...grant, pin: '0'.repeat(64) }) },
      { clock: () => grant.expiresAt },
      { verifyOidc: async () => ({ ...claims, run_id: '456' }) },
      {
        readSnapshot: async () => ({
          ...(await services.readSnapshot()),
          revision: 'b'.repeat(64),
        }),
      },
      {
        readSnapshot: async () => {
          const changed = structuredClone(await services.readSnapshot());
          changed.packet.facts.reservation.signer = 'm4';
          return changed;
        },
      },
    ])
      await assert.rejects(
        schedulerResponse(refresh, settings, { ...services, ...override })
      );
    assert.equal(claimsMade, 1);
    await assert.rejects(schedulerResponse(request, settings, services));
    await assert.rejects(
      schedulerResponse(request, settings, {
        ...services,
        clock: () => at + 60000,
      })
    );
  }
);

test('local package requires exact protected identity, checks and plaintext', async () => {
  const { UNSIGNED_BUNDLE } =
    await import('../desktop-deployment/macos-bundle.mjs');
  const context = { ...ctx, phase: 'package' };
  const stage = (role) =>
    stageInput(
      { context, role, origin, reservation, expiresAt: 1000 },
      {
        clock: () => now,
        readApproved: async () => Buffer.from(role),
        encrypt: async (bytes) => Buffer.concat([Buffer.from('cipher'), bytes]),
        createOnly: async () => true,
      }
    );
  const inputs = {
    checkpoint: await stage('checkpoint'),
    unsigned: await stage('unsigned'),
  };
  const target = {
    tree: 'tree',
    engineSource: 'source',
    toolchain: { node: 'verified' },
  };
  const stable = {
    channel: 'stable',
    engineSha256: 'e'.repeat(64),
    build: '1047',
  };
  const local = {
    ...stable,
    ...target,
    filename: UNSIGNED_BUNDLE,
    buildChecks: true,
    sha256: inputs.unsigned.plainSha256,
    size: inputs.unsigned.plainSize,
  };
  const check = (proof, items = inputs) =>
    validateInputs(
      items,
      origin,
      target,
      context,
      reservation,
      now,
      proof,
      stable
    );
  check(local);
  for (const field of Object.keys(local))
    assert.throws(() => check({ ...local, [field]: null }));
  assert.throws(() => check(undefined));
  assert.throws(() => check(local, { ...inputs, source: inputs.unsigned }));
});

test('signer cannot move between Macs or to hosted within a reservation', async () => {
  const { signerRoute } = await import('./stable-route.mjs');
  for (const signer of ['m3-pro', 'm4', 'hosted']) {
    const facts = {
      reservation: {
        ...reservation,
        signer,
        hostSha256: 'a'.repeat(64),
        certificateSha256: 'F'.repeat(64),
      },
    };
    assert.equal(signerRoute(facts, signer, now).host, signer);
    for (const host of ['m3-pro', 'm4', 'hosted', 'unknown'])
      if (host !== signer) assert.throws(() => signerRoute(facts, host, now));
    assert.throws(() => signerRoute(facts, signer, 1100));
  }
});

test('local signers match the enrollment keychain, physical Mac and notary profile', async () => {
  const { enrolledMac } =
    await import('../desktop-deployment/signing-identity.mjs');
  const { createHash } = await import('node:crypto');
  const id = 'AAAAAAAA-1111-2222-3333-444444444444';
  const registry = '"IOPlatformUUID" = "' + id + '"';
  const hostSha256 = createHash('sha256').update(id).digest('hex');
  for (const [host, profile] of [
    ['m3-pro', 'Tuturuuu-M3'],
    ['m4', 'Tuturuuu-M4'],
  ]) {
    const route = { host, hostSha256 };
    assert.deepEqual(enrolledMac(route, registry), {
      keychain: '/private/var/db/appsign/signing.keychain-db',
      profile,
    });
    for (const wrong of [
      '',
      registry + registry,
      registry.replace('1111', '2222'),
    ])
      assert.throws(() => enrolledMac(route, wrong));
  }
  assert.throws(() => enrolledMac({ host: 'hosted', hostSha256 }, registry));
});
