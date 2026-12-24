/** Every three bytes become four letters, so pieces of this length fit together. One call takes no more than about this many. */
const PIECE = 3 * 8_192;

/** Bytes as text for a request or a data address. Chrome has `toBase64` only since 2025, so older browsers get a way of their own. */
export function base64(bytes: Uint8Array) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const parts: string[] = [];
  for (let at = 0; at < bytes.length; at += PIECE) parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + PIECE))));
  return parts.join('');
}
