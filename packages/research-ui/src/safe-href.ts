/**
 * The only way Research turns ingested data into a link target. Ingested
 * documents, emails and evidence carry attacker-controlled strings, and a
 * `javascript:` or `data:` target would run on the shared tuturuuu.com
 * origin. Only absolute `http:` and `https:` URLs pass; everything else is
 * rendered as plain text by the caller.
 */

// Browsers strip or ignore C0 controls, DEL, C1 controls and invisible or
// blank characters inside a URL, which can hide a scheme ("java\tscript:"),
// so any of them rejects it.
const isUnsafeCodePoint = (code: number) =>
  code <= 0x20 ||
  (code >= 0x7f && code <= 0xa0) ||
  code === 0x1680 ||
  (code >= 0x2000 && code <= 0x200f) ||
  (code >= 0x2028 && code <= 0x202f) ||
  (code >= 0x205f && code <= 0x2064) ||
  code === 0x3000 ||
  code === 0xfeff;
// The scheme must be spelled literally at the start: an entity-encoded
// ("&#106;avascript:") or percent-encoded ("javascript%3A") prefix never
// matches and is refused rather than decoded.
const LITERAL_HTTP_PREFIX = /^https?:\/\/[^/\\]/iu;

export function safeExternalHref(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048)
    return null;
  if (
    Array.from(value).some((point) =>
      isUnsafeCodePoint(point.codePointAt(0) ?? 0)
    ) ||
    !LITERAL_HTTP_PREFIX.test(value)
  )
    return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname || url.username || url.password) return null;
  return url.href;
}
