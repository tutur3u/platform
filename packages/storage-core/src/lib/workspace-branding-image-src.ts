const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;

/**
 * Values suitable for `next/image` `src` without server-side Storage signing:
 * an `https://` URL or a single-leading-`/` app-relative path (never `//`).
 */
export function isUsableNextImageSrc(
  value: string | null | undefined
): boolean {
  if (!value?.trim() || CONTROL_CHAR_PATTERN.test(value)) return false;
  const s = value.trim();
  if (s.startsWith('//')) return false;
  if (/^https:\/\//i.test(s)) return true;
  return s.startsWith('/') && !s.includes('..') && !s.includes('\\');
}
