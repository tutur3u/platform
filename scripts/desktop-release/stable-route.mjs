import { digest } from './stable-checkpoint.mjs';
import assert from 'node:assert/strict';

// The protected ledger owns the choice for the entire reservation. A signer
// cannot switch hosts on retry or fall back after an uncertain submission.
export function signerRoute(facts, host, now) {
  const r = facts.reservation;
  assert.equal(r.active, true);
  assert.ok(Number.isSafeInteger(r.expiresAt) && r.expiresAt > now);
  assert.match(r.id, /^[a-f0-9]{64}$/u);
  assert.match(r.run, /^[1-9]\d*$/u);
  assert.ok(['hosted', 'm3-pro', 'm4'].includes(host));
  assert.equal(r.signer ?? 'hosted', host);
  const result = { host, id: r.id, run: r.run };
  if (host !== 'hosted') {
    assert.match(r.certificateSha256, /^[A-F0-9]{64}$/u);
    assert.match(r.hostSha256, /^[a-f0-9]{64}$/u);
    result.hostSha256 = r.hostSha256;
    result.certificateSha256 = r.certificateSha256;
  }
  return result;
}

export function binding(selection, reservation) {
  assert.match(reservation.id, /^[a-f0-9]{64}$/u);
  const { stable, slot, nightly } = selection;
  return digest(
    JSON.stringify([
      reservation.run,
      reservation.id,
      reservation.signer ?? 'hosted',
      reservation.certificateSha256 ?? null,
      reservation.hostSha256 ?? null,
      slot,
      stable.sha,
      stable.build,
      stable.version,
      stable.checkpointSha256,
      stable.engineSha256,
      nightly.version,
      nightly.artifactSha256,
    ])
  );
}
