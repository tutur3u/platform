import { isAppMounted, SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';
import { isOneOriginDocumentNavigation } from '@tuturuuu/utils/one-origin-routing';
import {
  isReservedWorkspaceHandle,
  WORKSPACE_HANDLE_REGEX,
} from '@tuturuuu/utils/workspace-handle';
import { type Locale, supportedLocales } from '@/i18n/routing';

export function wikiLegacyRedirectPath(pathname: string): string | null {
  if (!pathname.startsWith('/')) return null;
  let end = pathname.length;
  while (end > 1 && pathname[end - 1] === '/') end--;
  const segments = pathname.slice(1, end).split('/');
  // Reject separators and traversal before URL parsing can normalize them.
  for (const segment of segments) {
    try {
      // Match the gateway's checks before forwarding the original spelling.
      for (const [escape] of segment.matchAll(/%[0-9a-f]{2}/giu)) {
        const byte = Number.parseInt(escape.slice(1), 16);
        if (/^[A-Za-z0-9._~-]$/u.test(String.fromCharCode(byte))) return null;
      }
      const decoded = decodeURIComponent(segment).normalize('NFKC');
      if (
        !decoded ||
        /[/\\;\p{Cc}?#]|[. ]$|%(?:[0-9a-f]{2}|u[0-9a-f]{4})/iu.test(decoded)
      )
        return null;
    } catch {
      return null;
    }
  }
  if (supportedLocales.includes(segments[0] as Locale)) segments.shift();
  const [workspace = '', section, ...tail] = segments;
  if (section !== 'wiki') return null;
  const handle = workspace.toLowerCase();
  // Workspace slugs are ASCII. Escaped unreserved bytes are rejected at
  // the gateway, even when they decode to a valid handle.
  if (!WORKSPACE_HANDLE_REGEX.test(handle)) return null;
  if (
    handle !== 'personal' &&
    handle !== 'internal' &&
    isReservedWorkspaceHandle(handle)
  )
    return null;
  // Wiki removes locale prefixes. Never send a workspace to a public reader.
  if (
    ['assets', 'services', 'lumen', 'tuturuuu', 'outsourcing'].includes(handle)
  )
    return null;
  return ['', 'wiki', workspace, ...tail].join('/');
}

export function getLegacyWikiRedirect(request: Request) {
  const url = new URL(request.url);
  if (
    url.origin !== SHARED_APP_ORIGIN ||
    !isAppMounted('wiki') ||
    !isOneOriginDocumentNavigation(request, true) ||
    request.headers.has('rsc') ||
    request.headers.has('next-router-state-tree') ||
    request.headers.has('next-router-prefetch') ||
    url.searchParams.has('_rsc')
  )
    return null;
  const target = wikiLegacyRedirectPath(url.pathname);
  if (!target) return null;
  const location = new URL(target, SHARED_APP_ORIGIN);
  location.search = url.search;
  return location;
}

/**
 * `/{locale?}/{ws}/documents/{tail}` to the Docs mount at
 * `/docs/{locale?}/{ws}/{tail}`. The tail is the document ID, so Web's
 * public `/documents/{id}` share page never matches.
 */
export function docsLegacyRedirectPath(pathname: string): string | null {
  const segments = pathname.slice(1).split('/');
  const locale = supportedLocales.includes(segments[0] as Locale)
    ? segments.shift()
    : undefined;
  const [workspace = '', section, ...tail] = segments;
  if (section !== 'documents') return null;
  let handle: string;
  try {
    handle = decodeURIComponent(workspace).toLowerCase();
  } catch {
    return null;
  }
  if (!WORKSPACE_HANDLE_REGEX.test(handle) || handle === 'api') return null;
  return [
    '',
    'docs',
    ...(locale ? [locale] : []),
    workspace,
    ...tail.filter((segment, index) => segment || index < tail.length - 1),
  ].join('/');
}

export function getLegacyDocsRedirect(url: URL, method: string) {
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    url.origin !== SHARED_APP_ORIGIN ||
    !isAppMounted('docs-app')
  )
    return null;
  const target = docsLegacyRedirectPath(url.pathname);
  if (!target) return null;
  const location = new URL(url);
  location.pathname = target;
  return location;
}

const OFFICE_APP_SEGMENTS = { slides: 'slides', sheets: 'sheets' } as const;
type OfficeAppMount = keyof typeof OFFICE_APP_SEGMENTS;

/**
 * Maps `/{locale?}/{wsId}/office/{slides|sheets}/**` to the app mount
 * `/{app}/{locale?}/{wsId}/**`, keeping the tail (`new`, an item and its
 * `present` view). Returns the app the target belongs to.
 */
export function officeLegacyRedirectPath(
  pathname: string
): { app: OfficeAppMount; path: string } | null {
  const segments = pathname.slice(1).split('/');
  const locale = supportedLocales.includes(segments[0] as Locale)
    ? segments.shift()
    : undefined;
  const [workspace = '', section, product = '', ...tail] = segments;
  if (section !== 'office' || !Object.hasOwn(OFFICE_APP_SEGMENTS, product))
    return null;
  let handle: string;
  try {
    handle = decodeURIComponent(workspace).toLowerCase();
  } catch {
    return null;
  }
  if (!WORKSPACE_HANDLE_REGEX.test(handle) || handle === 'api') return null;
  const app = product as OfficeAppMount;
  const path = [
    '',
    OFFICE_APP_SEGMENTS[app],
    ...(locale ? [locale] : []),
    workspace,
    ...tail,
  ]
    .join('/')
    .replace(/\/$/u, '');
  return { app, path };
}

export function getLegacyOfficeRedirect(url: URL, method: string) {
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    url.origin !== SHARED_APP_ORIGIN
  )
    return null;
  const target = officeLegacyRedirectPath(url.pathname);
  if (!target || !isAppMounted(target.app)) return null;
  const location = new URL(url);
  location.pathname = target.path;
  return location;
}
