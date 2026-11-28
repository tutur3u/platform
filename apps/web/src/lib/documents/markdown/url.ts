/** Drops ASCII control characters and spaces, which browsers ignore in URL schemes. */
function compactUrl(value: string) {
  let result = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code > 0x20 && code !== 0x7f) result += char;
  }
  return result;
}

/**
 * Returns a URL that is safe to keep as a link or image source, or null.
 * Links allow http(s), mailto, same-origin paths and fragments; images allow
 * http(s) and same-origin paths (workspace storage share URLs are relative).
 * Scripts, data URLs and protocol-relative URLs are always rejected.
 */
export function safeDocumentUrl(
  value: unknown,
  kind: 'link' | 'image'
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // oxlint-disable-next-line no-control-regex -- rejecting control characters
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  const probe = compactUrl(trimmed).toLowerCase();

  if (probe.startsWith('//') || probe.startsWith('/\\')) return null;
  if (probe.startsWith('/')) return trimmed;
  if (kind === 'link' && probe.startsWith('#')) return trimmed;
  if (/^https?:\/\//.test(probe)) return trimmed;
  if (kind === 'link' && /^mailto:[^@]+@/.test(probe)) return trimmed;
  return null;
}
