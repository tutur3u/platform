// The operator token is never stored; only its SHA-256 digest is configured
// and compared in constant time.
const BEARER = /^Bearer ([\x21-\x7e]{32,512})$/;

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqualHex(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function bearerDigest(header: string | null) {
  const match = BEARER.exec(header ?? '');
  return match ? sha256Hex(match[1]) : null;
}
