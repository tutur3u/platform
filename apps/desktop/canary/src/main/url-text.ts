const MAX_PROTOCOL_URL_LENGTH = 4096;

/**
 * Text the URL parser would keep as written. It silently drops tabs and
 * newlines and turns backslashes into slashes, which hides a different URL.
 */
export function isCleanUrlText(raw: string): boolean {
  return (
    raw.length > 0 &&
    raw.length <= MAX_PROTOCOL_URL_LENGTH &&
    !/[\u0000-\u0020\u007F-\u00A0\u2028\u2029\\]/.test(raw)
  );
}

/** Percent-decodes until stable; null when malformed or nested too deeply. */
export function fullyDecode(value: string): string | null {
  let current = value;
  for (let depth = 0; depth < 4; depth += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) return current;
    current = decoded;
  }
  return null;
}
