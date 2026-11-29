import { parseWikiLink } from '../urls';
import { trimEndChar } from './scan';

const appPath =
  /^\/[A-Za-z0-9._~\-/%]*(?:\?[A-Za-z0-9._~\-=&%]*)?(?:#[\p{L}\p{M}\p{N}_\-%]*)?$/u;

function matchesInternalPath(value: string, prefixes: readonly string[]) {
  const path = value.split(/[?#]/, 1)[0] ?? '';
  if (
    !appPath.test(value) ||
    path.startsWith('//') ||
    /%(?:2f|5c|25)/i.test(path)
  )
    return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return false;
  }
  if (/(^|\/)\.\.?(\/|$)/.test(decoded)) return false;
  return prefixes.some((prefix) => {
    const base = trimEndChar(prefix, '/');
    return Boolean(base) && (path === base || path.startsWith(`${base}/`));
  });
}

/**
 * Href guard for rendered Markdown-source pages. It reuses W1's hardened
 * `parseWikiLink` (https/mailto/canonical /wiki paths/fragments) and also
 * admits app-internal paths under `internalPrefixes` (for example the
 * rewritten [[wikilink]] targets `/en/<ws>/wiki/...`). Anything else
 * (javascript:, data:, protocol-relative, backslashes, controls) returns
 * null and must render as plain text.
 */
export function safeWikiRenderHref(
  value: string | null | undefined,
  internalPrefixes: readonly string[] = []
): string | null {
  if (!value) return null;
  if (value.startsWith('/') && matchesInternalPath(value, internalPrefixes))
    return value;
  const parsed = parseWikiLink(value);
  return parsed?.protocol === 'https:' || parsed?.protocol === 'mailto:'
    ? value
    : null;
}

/**
 * App path serving a space's uploaded images: `<prefix>/<sha256>`. Renderers
 * add it to `internalPrefixes` so stored images pass `safeWikiRenderHref`.
 */
export function wikiAssetPathPrefix(wsId: string, spaceSlug: string) {
  return `/api/v1/workspaces/${encodeURIComponent(wsId)}/wiki/spaces/${encodeURIComponent(spaceSlug)}/assets`;
}
