/**
 * Imports `MOUNT_ACCEPTANCE_SIGNING_KEY`: a PKCS#8 PEM Ed25519 private key.
 * The key is imported non-extractable for `sign` only, once per distinct
 * secret value in an isolate. A malformed value, a non-Ed25519 key or an
 * absent secret yields null, which answers `misconfigured`; the value is
 * never logged.
 */
import { type Bytes, decodeBase64Url } from './key-set';

const PEM =
  /^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END PRIVATE KEY-----$/u;
/** The fixed PKCS#8 prefix of an Ed25519 private key: 48 bytes in all. */
const ED25519_PKCS8_PREFIX = '302e020100300506032b657004220420';

function pemBody(pem: string): Bytes | null {
  const match = PEM.exec(pem.trim());
  if (!match?.[1]) return null;
  const base64 = match[1].replace(/\s+/gu, '');
  const url = base64
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
  return decodeBase64Url(url, 128);
}

function hex(bytes: Bytes): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function importSigningKey(
  raw: unknown
): Promise<CryptoKey | null> {
  if (typeof raw !== 'string' || raw.length > 400) return null;
  const der = pemBody(raw);
  if (!der || der.length !== 48 || !hex(der).startsWith(ED25519_PKCS8_PREFIX)) {
    return null;
  }
  try {
    return await crypto.subtle.importKey(
      'pkcs8',
      der,
      { name: 'Ed25519' },
      false,
      ['sign']
    );
  } catch {
    return null;
  }
}

export function toStandardBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
