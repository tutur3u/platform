import assert from 'node:assert/strict';
import { context, assemble } from './promotion-packet.mjs';
import { requireCaller } from './promotion-intake.mjs';
import { plan } from './stable-package.mjs';
import { digest } from './stable-checkpoint.mjs';

const hash = /^[a-f0-9]{64}$/u;

export function validateProof(phase, proof, { stable, facts }) {
  assert.match(proof.sha256, hash);
  if (phase === 'package' || phase === 'sign') {
    assert.match(proof.artifactId, /^[1-9]\d*$/u);
    assert.match(proof.cipherSha256, hash);
    assert.notEqual(proof.sha256, proof.cipherSha256);
    assert.ok(Number.isSafeInteger(proof.size) && proof.size > 0);
    if (phase === 'package') {
      if (facts.localPackage) {
        assert.equal(proof.sha256, facts.localPackage.sha256);
        assert.equal(proof.size, facts.localPackage.size);
      }
      return;
    }
    assert.notEqual(proof.sha256, facts.artifact.sha256);
    const receipt = proof.engineReceipt;
    assert.equal(receipt.source, stable.sha);
    assert.equal(receipt.inputSha256, stable.engineSha256);
    assert.equal(receipt.build, stable.build);
    assert.match(receipt.sha256, hash);
    assert.notEqual(receipt.sha256, receipt.inputSha256);
    assert.match(receipt.cdHash, /^[0-9a-f]{40}$/u);
    return;
  }
  assert.equal(proof.sha256, facts.artifact.sha256);
  if (phase === 'installed') {
    assert.equal(proof.installedUpdate, true);
    assert.equal(proof.rollbackTested, true);
    assert.equal(proof.previousSha256, facts.previous.sha256);
    assert.equal(
      proof.previousSha256,
      facts.history.lastPublished.artifactSha256
    );
    return;
  }
  assert.equal(phase, 'publish');
  assert.match(proof.currentPointerSha256, hash);
  assert.equal(proof.currentPointerSha256, facts.currentPointerSha256);
}

// A publish receipt authorizes the separate publisher. Only that publisher's
// readback can advance lastPublished.
export async function record(request, env, services) {
  const route = context(env);
  const origin = env.STABLE_SCHEDULER_ORIGIN;
  assert.equal(new URL(origin).protocol, 'https:');
  assert.equal(new URL(origin).origin, origin);
  assert.equal(request.method, 'POST');
  assert.equal(
    request.url,
    origin + '/v1/stable/' + route.run + '/' + route.phase + '/receipt'
  );
  const auth = request.headers.get('authorization');
  assert.match(auth, /^Bearer [^\s]+$/u);
  requireCaller(
    await services.verifyOidc(auth.slice(7), origin),
    route,
    origin
  );
  const length = Number(request.headers.get('content-length'));
  assert.ok(Number.isSafeInteger(length) && length > 0 && length <= 16384);
  const bytes = await request.arrayBuffer();
  assert.equal(bytes.byteLength, length);
  const { selection, proof } = JSON.parse(new TextDecoder().decode(bytes));
  const snapshot = await services.readSnapshot(route);
  assert.deepEqual(snapshot.context, route);
  const now = services.clock();
  assert.ok(
    Number.isSafeInteger(snapshot.at) &&
      snapshot.at <= now &&
      now - snapshot.at < 60000
  );
  const packet = assemble(snapshot.packet, env, now);
  const { stable, slot, nightly, decision } = plan(packet, now);
  assert.equal(decision, 'build');
  const { reservation } = packet.facts;
  assert.equal(
    selection,
    digest(
      JSON.stringify([
        route.run,
        reservation.id,
        slot,
        stable.sha,
        stable.build,
        stable.version,
        stable.checkpointSha256,
        stable.engineSha256,
        nightly.version,
        nightly.artifactSha256,
      ])
    )
  );
  validateProof(route.phase, proof, packet);
  assert.match(snapshot.revision, hash);
  assert.equal(
    await services.recordOnce({
      route,
      revision: snapshot.revision,
      selection,
      proof,
    }),
    true
  );
  return Response.json(
    { recorded: true, selection, sha256: proof.sha256 },
    { status: 201 }
  );
}
