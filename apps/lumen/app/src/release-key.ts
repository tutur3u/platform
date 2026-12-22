import { createPublicKey, verify } from 'node:crypto';
import pinned from '../desktop/release-key.json';

/**
 * Whether the release key signed these checksums for exactly this version. The
 * private key is not kept on GitHub, so changing a release is not enough to
 * pass, and the checksums of one version never vouch for another.
 */
export function signedRelease(version: string, sums: string, signature: string, key = pinned.ed25519): boolean {
  try {
    return verify(
      null,
      Buffer.from(`lumen ${version}\n${sums}`),
      createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' }),
      Buffer.from(signature, 'base64'),
    );
  } catch {
    return false;
  }
}
