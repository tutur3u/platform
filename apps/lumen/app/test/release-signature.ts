import { generateKeyPairSync, sign } from 'node:crypto';

const pair = generateKeyPairSync('ed25519');
export const testKey = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

/** Answers for SHA256SUMS.sig of any version that has checksums, unless the test sets its own. */
export function releaseFile(files: Map<string, string>, key: string): string | undefined {
  const version = /^download\/lumen-v([\d.]+)\/SHA256SUMS\.sig$/.exec(key)?.[1];
  const sums = version && files.get(key.slice(0, -4));
  if (files.has(key) || !sums) return files.get(key);
  return `${sign(null, Buffer.from(`lumen ${version}\n${sums}`), pair.privateKey).toString('base64')}\n`;
}
