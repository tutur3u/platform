import { createPublicKey, verify } from 'node:crypto';
import type { UpdateFault } from '../../shared/updates.ts';
import { build, type Pin, pin } from './policy.ts';

export const CHUNK = 64 * 1024 * 1024;
const LIMIT = 512 * 1024 * 1024;

export type Approval = {
  schema: 1;
  audience: 'owner';
  channel: 'desktop-canary';
  target: 'darwin-arm64';
  source: string;
  minimumBuild: string;
  expires: number;
  size: number;
  archive: string;
  pin: Pin;
  cipher: { size: number; sha256: string; chunks: string[] };
};

/**
 * The offer is ours in every point, but its time is over. It is thrown, so no
 * caller can take it for an offer that still counts.
 */
export class OfferExpired extends Error {
  readonly endedAt: number;
  constructor(endedAt: number) {
    super('Private update expired');
    this.endedAt = endedAt;
  }
}

/** Why a check failed. Only this word is shown and logged. */
export class CheckFault extends Error {
  readonly why: UpdateFault;
  constructor(why: UpdateFault) {
    super('Private update unavailable');
    this.why = why;
  }
}

export function requireUpdate(ok: unknown): asserts ok {
  if (!ok) throw new Error('Private update unavailable');
}

const digest = (s: unknown) =>
  typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const size = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= LIMIT;
const exact = (value: object, fields: string) =>
  Object.keys(value).sort().join(' ') === fields;

export function approved(
  bytes: Buffer,
  signature: Buffer,
  publicKey: string,
  arch: string,
  now: number
): Approval {
  const key = createPublicKey(publicKey);
  requireUpdate(
    bytes.length <= 4096 &&
      key.asymmetricKeyType === 'ed25519' &&
      signature.length === 64 &&
      verify(null, bytes, key, signature)
  );
  const record: Approval = JSON.parse(bytes.toString('utf8'));
  const { cipher } = record;
  requireUpdate(
    bytes.equals(Buffer.from(JSON.stringify(record))) &&
      exact(
        record,
        'archive audience channel cipher expires minimumBuild pin schema size source target'
      ) &&
      record.schema === 1 &&
      record.audience === 'owner' &&
      record.channel === 'desktop-canary' &&
      arch === 'arm64' &&
      record.target === 'darwin-arm64' &&
      typeof record.source === 'string' &&
      /^[a-f0-9]{40}$/.test(record.source) &&
      exact(record.pin, 'arch build cdHash sha256') &&
      Number(build(record.minimumBuild)) < Number(build(record.pin.build)) &&
      Number.isSafeInteger(record.expires) &&
      record.expires > 0 &&
      record.expires <= now + 86400000 &&
      size(record.size) &&
      digest(record.archive) &&
      exact(cipher, 'chunks sha256 size') &&
      size(cipher.size) &&
      cipher.size > record.size &&
      digest(cipher.sha256) &&
      Array.isArray(cipher.chunks) &&
      cipher.chunks.length === Math.ceil(cipher.size / CHUNK) &&
      cipher.chunks.every(digest)
  );
  const offered = { ...record, pin: pin(record.pin, arch) };
  // Last of all: anything else that is wrong is never called expired.
  if (record.expires <= now) throw new OfferExpired(record.expires);
  return offered;
}

export function eligible(record: Approval, current: unknown) {
  const installed = Number(build(current));
  if (Number(record.pin.build) <= installed) return false;
  requireUpdate(installed >= Number(record.minimumBuild));
  return true;
}
