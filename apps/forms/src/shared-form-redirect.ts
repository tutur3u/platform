import { SHARE_CODE_PATTERN } from './features/forms/share-link';

/**
 * `/shared/forms/<code>` and `/<locale>/shared/forms/<code>` are legacy link
 * shapes for a form's public page, which lives at `/f/<code>`. Returns the
 * app-relative `/f/<code>` target for exactly those shapes, otherwise `null`.
 * The target is rebuilt from the validated code alone, so no part of the
 * request (host, query, extra segments) can steer the redirect.
 */
export function getLegacySharedFormTarget(
  pathname: string,
  method: string,
  locales: readonly string[]
): string | null {
  const upperMethod = method.toUpperCase();
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') return null;

  const parts = pathname.split('/');
  if (parts[0] !== '') return null;
  let segments = parts.slice(1);
  if (segments.length === 4 && locales.includes(segments[0] as string)) {
    segments = segments.slice(1);
  }
  if (segments.length !== 3) return null;

  const [first, second, code] = segments as [string, string, string];
  if (first !== 'shared' || second !== 'forms') return null;
  return SHARE_CODE_PATTERN.test(code) ? `/f/${code}` : null;
}
