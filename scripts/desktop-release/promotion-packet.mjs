import { signerRoute } from './stable-route.mjs';
import assert from 'node:assert/strict';
import { createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkpoint,
  checkpointSha256,
  digest,
  release,
} from './stable-checkpoint.mjs';
import { validateInputs, requireCaller } from './promotion-intake.mjs';
import { authorize, plan } from './stable-package.mjs';

const phases = ['prepare', 'package', 'sign', 'installed', 'publish'];

export function context(env) {
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_REF_PROTECTED, 'true');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.GITHUB_EVENT_NAME, 'schedule');
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/u);
  assert.match(env.GITHUB_SHA, /^[a-f0-9]{40}$/u);
  assert.ok(phases.includes(env.STABLE_PHASE));
  return {
    schema: 'desktop-stable-promotion-v1',
    repository: env.GITHUB_REPOSITORY,
    run: env.GITHUB_RUN_ID,
    toolsSha: env.GITHUB_SHA,
    phase: env.STABLE_PHASE,
    checkpointSha256,
    ...release,
  };
}

// Only the protected scheduler signs. Consumers receive the public key.
function seal(packet, env, key, now, pin, refresh, deadline) {
  assert.equal(key.type, 'private');
  assert.equal(key.asymmetricKeyType, 'ed25519');
  const raw = Buffer.from(
    JSON.stringify({
      context: context(env),
      pin,
      refresh,
      issuedAt: now,
      expiresAt: Math.min(deadline, now + 300_000),
      packet,
    })
  );
  return { raw, signature: sign(null, raw, key).toString('base64') };
}

export function open(raw, signature, env, now, grant = null) {
  const key = createPublicKey(env.STABLE_EVIDENCE_PUBLIC_KEY);
  assert.equal(key.asymmetricKeyType, 'ed25519');
  assert.ok(verify(null, raw, key, Buffer.from(signature, 'base64')));
  const item = JSON.parse(raw);
  assert.deepEqual(item.context, context(env));
  assert.ok(Number.isSafeInteger(item.issuedAt) && item.issuedAt <= now);
  assert.ok(
    Number.isSafeInteger(item.expiresAt) &&
      item.expiresAt <= item.issuedAt + 300_000
  );
  assert.ok(now < item.expiresAt);
  assert.match(item.pin, /^[a-f0-9]{64}$/u);
  assert.equal(item.refresh, grant !== null);
  if (grant !== null) assert.equal(item.pin, grant);
  return item.packet;
}

export function assemble(input, env, now) {
  const { target, dev } = checkpoint(env.STABLE_CHECKPOINT_DIR);
  const { stable, facts, canary, nightly } = input;
  assert.equal(target.target, 'darwin-arm64');
  const identity = {
    ...release,
    checkpointSha256,
    sha: target.sha,
    engineSha256: target.engineSha256,
    os: target.os,
    arch: target.arch,
  };
  for (const [field, value] of Object.entries(identity))
    assert.equal(stable[field], value);
  const evidence = { ...facts, checkpoint: { ...identity, verified: true } };
  delete evidence.manifest;
  if (facts.catalog.items.length) {
    for (const [channel, proof] of [
      ['canary', canary],
      ['nightly', nightly],
    ]) {
      assert.equal(proof.channel, channel);
      assert.equal(proof.verified, true);
      assert.equal(proof.installedUpdate, true);
      assert.equal(proof.published, true);
      assert.equal(proof.compatible, true);
      for (const [field, value] of Object.entries(identity))
        assert.equal(proof[field], value);
    }
    assert.equal(canary.privateDelivery, true);
    assert.equal(nightly.optInOnly, true);
    evidence.manifest = {
      verified: true,
      target: target.target,
      sha: target.sha,
      engineCommit: target.engineSource,
      engineSha256: target.engineSha256,
      devBuild: release.releaseBuild,
      devAsarSha256: dev.appAsarSha256,
      devSignedEngineSha256: dev.signedEngineSha256,
      dev: {
        ...identity,
        verified: true,
        signedEngineSha256: dev.signedEngineSha256,
        engineCDHash: dev.engineCDHash,
        artifactSha256: dev.appAsarSha256,
      },
      canary,
      nightly,
      canaryVerified: true,
      compatible: true,
      canaryArtifactSha256: canary.artifactSha256,
      nightlyArtifactSha256: nightly.artifactSha256,
    };
  }
  const packet = { toolsSha: env.GITHUB_SHA, stable, facts: evidence };
  validateInputs(
    facts.inputs,
    env.STABLE_INPUT_ORIGIN,
    target,
    context(env),
    facts.reservation,
    now,
    facts.localPackage,
    stable
  );
  const selection = plan(packet, now);
  if (selection.decision === 'skip') {
    assert.equal(env.STABLE_PHASE, 'prepare');
    return packet;
  }
  checkPrevious(facts);
  assert.equal(selection.nightly.version, nightly.version);
  assert.equal(selection.nightly.build, nightly.build);
  assert.equal(
    selection.nightly.signedEngineSha256,
    nightly.signedEngineSha256
  );
  assert.equal(selection.nightly.engineCDHash, nightly.engineCDHash);
  const r = facts.reservation;
  if (env.STABLE_PHASE === 'sign') signerRoute(facts, 'hosted', now);
  assert.equal(r.active, true);
  assert.equal(r.run, env.GITHUB_RUN_ID);
  for (const field of ['slot', 'versionKey', 'sourceKey'])
    assert.equal(r[field], selection[field]);
  if (['sign', 'publish'].includes(env.STABLE_PHASE))
    authorize(env.STABLE_PHASE, selection, evidence, now);
  return packet;
}

export function checkPrevious({ previous, history }) {
  const expected = {
    version: '1.1.1',
    build: '10101',
    size: 177698607,
    sha256: '9b0e65177e6ac929a57a396dd534a3058e6c1d98f4c690fc94878d38fa85ea3a',
  };
  assert.deepEqual(previous, expected);
  const last = history.lastPublished;
  assert.equal(last.version, previous.version);
  assert.equal(last.build, previous.build);
  assert.equal(last.artifactSha256, previous.sha256);
  assert.equal(last.size, previous.size);
}

// The scheduler supplies a single consistent snapshot from its protected
// ledger. No release fields are accepted from the requesting workflow.
export async function issue(
  env,
  {
    readSnapshot,
    key,
    clock = Date.now,
    verifyOidc,
    token,
    claimPhase,
    readGrant,
  },
  grant = null
) {
  const request = context(env);
  const audience = env.STABLE_SCHEDULER_ORIGIN;
  assert.equal(new URL(audience).origin, audience);
  assert.equal(new URL(audience).protocol, 'https:');
  requireCaller(await verifyOidc(token, audience), request, audience);
  const snapshot = structuredClone(await readSnapshot(request));
  assert.deepEqual(snapshot.context, request);
  const now = clock();
  assert.ok(Number.isSafeInteger(snapshot.at) && snapshot.at <= now);
  assert.ok(now - snapshot.at < 60_000);
  assert.match(snapshot.revision, /^[a-f0-9]{64}$/u);
  const { revision, packet } = snapshot;
  const lease = packet.facts.reservation;
  assert.ok(Number.isSafeInteger(lease.expiresAt) && lease.expiresAt > now);
  // Input delivery leases may renew, but their object identities cannot change.
  const pinned = structuredClone(packet);
  for (const input of Object.values(pinned.facts.inputs))
    delete input.expiresAt;
  const pin = digest(JSON.stringify([request, revision, pinned]));

  assemble(packet, env, now);
  if (grant === null) {
    assert.equal(await claimPhase(request, revision, now, pin), true);
  } else assert.equal(grant, pin);
  const current = await readGrant(request);
  assert.equal(current?.active, true);
  assert.equal(current.revision, revision);
  assert.equal(current.pin, pin);
  assert.ok(
    Number.isSafeInteger(current.expiresAt) && current.expiresAt > clock()
  );
  const deadline = Math.min(lease.expiresAt, current.expiresAt);
  return seal(packet, env, key, now, pin, grant !== null, deadline);
}

export async function schedulerResponse(request, env, services) {
  const route = context(env);
  const path = '/v1/stable/' + route.run + '/' + route.phase;
  assert.equal(request.method, 'GET');
  const url = env.STABLE_SCHEDULER_ORIGIN + path;
  const grant = request.headers.get('x-stable-grant');
  if (grant !== null) assert.match(grant, /^[a-f0-9]{64}$/u);
  assert.equal(request.url, grant === null ? url : url + '/refresh');
  const header = request.headers.get('authorization');
  assert.match(header, /^Bearer [^\s]+$/u);
  const { raw, signature } = await issue(
    env,
    {
      ...services,
      token: header.slice(7),
    },
    grant
  );
  assert.ok(raw.length <= 1048576);
  return new Response(raw, {
    headers: {
      'cache-control': 'private, no-store',
      'content-type': 'application/json',
      'x-stable-signature': signature,
    },
  });
}

if (import.meta.main) {
  try {
    const env = process.env;
    const { phase } = context(env);
    const dir = env.STABLE_CHECKPOINT_DIR;
    const file = join(dir, phase);
    const now = Date.now();
    const packet = assemble(
      open(
        readFileSync(file + '.json'),
        readFileSync(file + '.sig', 'utf8'),
        env,
        now,
        readFileSync(file + '.grant', 'utf8')
      ),
      env,
      now
    );
    const tmp = join(dir, '.promotion-' + process.pid);
    writeFileSync(tmp, JSON.stringify(packet), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, join(dir, 'promotion.json'));
  } catch {
    console.error('Protected promotion evidence rejected');
    process.exitCode = 1;
  }
}
