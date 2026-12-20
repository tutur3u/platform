/**
 * Shared-origin mounting for apps moving from `<app>.tuturuuu.com` to
 * `tuturuuu.com/<app>` (docs: platform/architecture/one-origin-super-app).
 *
 * One Worker artifact serves both hosts during migration: the Start bridge
 * resolves the base per request (root on the subdomain, `/<app>` on the
 * shared origin). This module only decides whether to serve a request
 * unchanged, redirect a subdomain navigation to the shared origin, or refuse
 * it; it never rewrites URLs.
 *
 * Portable: no framework or runtime imports. The caller passes the request and
 * resolved configuration, then applies the decision.
 */

/** `off`: subdomain canonical, shared origin refused. `shadow`: both served,
 * shared origin noindex. `on`: shared origin canonical, subdomain navigations
 * redirect. Anything else is `off`. */
export type OneOriginMode = 'off' | 'shadow' | 'on';

export type OneOriginRedirectStatus = 301 | 302 | 307;

export interface OneOriginConfig {
  /** Mount path on the shared origin, e.g. `/meet`. */
  basePath: string;
  /** Shared origin, e.g. `https://tuturuuu.com`. */
  sharedOrigin: string;
  /** Legacy app origin, e.g. `https://meet.tuturuuu.com`. */
  subdomainOrigin: string;
  mode: OneOriginMode;
  redirectStatus: OneOriginRedirectStatus;
  /**
   * Whether the deployed build can serve under `basePath` (the Start bridge
   * build). Until it can, the shared origin is refused in every mode and the
   * subdomain never redirects.
   */
  basePathReady: boolean;
  /**
   * Subdomain path prefixes that machines call: webhooks, OAuth callbacks,
   * WebSockets, server functions. They are always served and never
   * redirected. `/api`, `/assets`, `/.well-known` and `/_serverFn` are always
   * included.
   */
  machinePathPrefixes?: readonly string[];
  machinePaths?: ReadonlySet<string>;
  /** RegExp patterns tested against the normalized machine path (never redirected). */
  machinePathPatterns?: readonly RegExp[];
  /** Match machine paths and prefixes case-insensitively. */
  caseInsensitiveMachinePaths?: boolean;
  /** Match the downstream Worker's path handling without changing the URL. */
  normalizeMachinePath?: (path: string) => string;
  /** Require document navigation and honor media preferences before redirecting. */
  requireDocumentNavigation?: boolean | 'strict';
  preserveTrailingSlash?: boolean;
  preserveRequestPath?: boolean;
  /** Preserve the raw query string byte-for-byte, including a bare `?`. */
  preserveRawQuery?: boolean;
}

export type OneOriginDecision =
  | { action: 'serve'; request: Request; noindex: boolean }
  | { action: 'redirect'; response: Response }
  | { action: 'refuse'; response: Response };

const ALWAYS_MACHINE_PREFIXES = [
  '/api',
  '/assets',
  '/.well-known',
  '/_serverFn',
] as const;

export const ONE_ORIGIN_MODES: readonly OneOriginMode[] = [
  'off',
  'shadow',
  'on',
];

/** Parse a mode variable; anything unrecognised fails closed to `off`. */
export function parseOneOriginMode(value: string | undefined): OneOriginMode {
  const normalized = value?.trim().toLowerCase();
  return ONE_ORIGIN_MODES.includes(normalized as OneOriginMode)
    ? (normalized as OneOriginMode)
    : 'off';
}

/** `301` only when explicitly requested; the observation default is `307`. */
export function parseOneOriginRedirectStatus(
  value: string | undefined
): OneOriginRedirectStatus {
  return value?.trim() === '301' ? 301 : 307;
}

function hasPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * A browser document navigation: GET/HEAD without an upgrade, by Fetch
 * Metadata, or by an HTML `Accept` for clients that send none. Only these
 * move between hosts; fetches, prefetches and other methods stay served.
 */
const PREFETCH_PURPOSE =
  /(?:^|[\s,;])(?:prefetch|prerender|preview)(?:[\s,;]|$)/iu;

/**
 * Shared strict machine-path prefixes that legacy subdomain and alias hosts
 * must never redirect. Imported by both the gateway redirect Worker and app
 * alias handlers so classification stays identical across layers.
 */
export const CANONICAL_MACHINE_PATH_PREFIXES = [
  '/api',
  '/assets',
  '/.well-known',
  '/_fn',
  '/_serverFn',
  '/_next',
  '/_rum',
  '/auth',
  '/verify-token',
  '/apple-app-site-association',
  '/media',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico',
  '/serwist',
  '/offline.html',
  '/site.webmanifest',
] as const;

/**
 * Every request header inspected by `isStrictDocumentNavigation`.
 * Two-response contract: strict hosts must emit this full set in `Vary` on
 * both redirect responses (alongside `Cache-Control: no-store`) and
 * pass-through responses returned by the app binding (merged
 * case-insensitively without dropping upstream tokens, preserving `Vary: *`),
 * so caches never mix a pass-through response with a document navigation
 * redirect on the same URL.
 */
export const STRICT_NAVIGATION_VARY = [
  'Accept',
  'Sec-Fetch-Mode',
  'Sec-Fetch-Dest',
  'Sec-Fetch-Site',
  'Sec-Fetch-User',
  'Purpose',
  'Sec-Purpose',
  'X-Purpose',
  'X-Moz',
  'X-Requested-With',
  'RSC',
  'Next-Action',
  'Next-Router-Prefetch',
  'Next-Router-State-Tree',
  'X-Middleware-Prefetch',
  'X-TSR-ServerFn',
  'X-Start-Server-Fn',
  'Upgrade',
] as const;

export const STRICT_NAVIGATION_VARY_HEADER = STRICT_NAVIGATION_VARY.join(', ');

/**
 * Merges `STRICT_NAVIGATION_VARY` into an existing `Vary` header value for
 * pass-through responses on strict hosts: preserves existing tokens in order,
 * de-duplicates case-insensitively, appends missing navigation tokens, and
 * keeps `Vary: *` unchanged.
 */
export function mergeStrictNavigationVary(existing: string | null): string {
  if (!existing || !existing.trim()) return STRICT_NAVIGATION_VARY_HEADER;
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const part of existing.split(',')) {
    const token = part.trim();
    if (!token) continue;
    if (token === '*') return '*';
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    tokens.push(token);
  }
  for (const token of STRICT_NAVIGATION_VARY) {
    const lower = token.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    tokens.push(token);
  }
  return tokens.join(', ');
}

const STRICT_FETCH_METADATA_HEADERS = [
  'sec-fetch-mode',
  'sec-fetch-dest',
  'sec-fetch-site',
  'sec-fetch-user',
] as const;

const STRICT_NON_NAV_HEADERS = [
  'rsc',
  'next-action',
  'next-router-state-tree',
  'x-tsr-serverfn',
  'x-start-server-fn',
] as const;

const RAW_AMBIGUOUS_PATH = /\\|\0|%2f|%5c|%00/iu;
const DECODED_AMBIGUOUS_PATH = /\\|\0|%[0-9a-f]{2}/iu;
const DOT_SEGMENT_PATH = /(?:^|\/)\.\.?(?:\/|$)/u;

function isTruthyHeader(value: string | null) {
  if (value === null) return false;
  const normalized = value.trim().toLowerCase();
  return normalized !== '' && normalized !== '0' && normalized !== 'false';
}

/** Prefetch, prerender and framework router-prefetch requests never redirect. */
export function isOneOriginPrefetch(request: Request) {
  const { headers } = request;
  for (const name of ['sec-purpose', 'purpose', 'x-purpose', 'x-moz']) {
    const value = headers.get(name);
    if (value && PREFETCH_PURPOSE.test(value)) return true;
  }
  return (
    isTruthyHeader(headers.get('next-router-prefetch')) ||
    isTruthyHeader(headers.get('x-middleware-prefetch'))
  );
}

export interface MachinePathClassification {
  machine: boolean;
  reason:
    | 'ambiguous-encoding'
    | 'invalid-encoding'
    | 'dot-segment'
    | 'prefix'
    | 'asset'
    | 'pattern'
    | 'document';
  normalizedPath: string | null;
}

export interface ClassifyMachinePathOptions {
  publicAssets?: ReadonlySet<string>;
  patterns?: readonly RegExp[];
  locales?: readonly string[];
}

function matchesMachineBoundary(candidate: string, target: string) {
  if (candidate === target) return true;
  if (!candidate.startsWith(target)) return false;
  const next = candidate[target.length];
  return next === '/' || next === '.';
}

/**
 * Shared strict machine-path classifier.
 *
 * - Decodes percent-encoding once; fails closed (treats as machine) on raw or
 *   decoded `%2f`, `%5c`, `%00`, `\`, double-encoded separators, invalid `%`,
 *   or decoded dot segments (`/.` / `/..`).
 * - Collapses repeated slashes FOR CLASSIFICATION ONLY (callers build redirect
 *   destinations from the original pathname).
 * - Matches case-insensitively on both the bare path and localized (`/en`, `/vi`)
 *   variants, where `/prefix`, `/prefix/`, and `/prefix.` are machine while
 *   `/prefixx` is not.
 */
export function classifyMachinePath(
  pathname: string,
  prefixes: readonly string[],
  options: ClassifyMachinePathOptions = {}
): MachinePathClassification {
  if (RAW_AMBIGUOUS_PATH.test(pathname)) {
    return {
      machine: true,
      reason: 'ambiguous-encoding',
      normalizedPath: null,
    };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { machine: true, reason: 'invalid-encoding', normalizedPath: null };
  }
  if (DECODED_AMBIGUOUS_PATH.test(decoded)) {
    return {
      machine: true,
      reason: 'ambiguous-encoding',
      normalizedPath: null,
    };
  }
  const collapsed = decoded.replace(/\/{2,}/gu, '/');
  if (DOT_SEGMENT_PATH.test(collapsed)) {
    return { machine: true, reason: 'dot-segment', normalizedPath: null };
  }
  const lower = collapsed.toLowerCase();
  const locales = options.locales ?? ['en', 'vi'];
  const localePattern =
    locales.length > 0
      ? new RegExp(
          `^/(?:${locales.map((l) => l.toLowerCase()).join('|')})(?=/|$)`,
          'u'
        )
      : null;
  const unlocalized = localePattern
    ? lower.replace(localePattern, '') || '/'
    : lower;
  const candidates = unlocalized === lower ? [lower] : [lower, unlocalized];

  for (const prefix of prefixes) {
    const target = prefix.toLowerCase();
    if (
      candidates.some((candidate) => matchesMachineBoundary(candidate, target))
    ) {
      return { machine: true, reason: 'prefix', normalizedPath: lower };
    }
  }
  if (options.publicAssets) {
    for (const asset of options.publicAssets) {
      const target = asset.toLowerCase();
      if (
        candidates.some((candidate) =>
          matchesMachineBoundary(candidate, target)
        )
      ) {
        return { machine: true, reason: 'asset', normalizedPath: lower };
      }
    }
  }
  if (options.patterns) {
    for (const pattern of options.patterns) {
      if (candidates.some((candidate) => pattern.test(candidate))) {
        return { machine: true, reason: 'pattern', normalizedPath: lower };
      }
    }
  }
  return { machine: false, reason: 'document', normalizedPath: lower };
}

export function isOneOriginNavigation(request: Request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  if (request.headers.get('upgrade')) return false;
  const mode = request.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  // Clients without Fetch Metadata (crawlers, older browsers) ask for HTML.
  return (request.headers.get('accept') ?? '').includes('text/html');
}

interface AcceptRange {
  type: string;
  quality: number;
  parameters: ReadonlyMap<string, string>;
}

function splitAccept(value: string, delimiter: ',' | ';') {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (quoted && char === '\\') index++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === delimiter) {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  if (quoted) return null;
  parts.push(value.slice(start));
  return parts;
}

function parseAccept(accept: string): AcceptRange[] | null {
  const entries = splitAccept(accept, ',');
  if (!entries) return null;
  const ranges: AcceptRange[] = [];
  for (const entry of entries) {
    const [media, ...attributes] = splitAccept(entry, ';') ?? [];
    const type = media?.trim().toLowerCase();
    if (!type) continue;
    const parameters = new Map<string, string>();
    let quality = 1;
    let weighted = false;
    for (const attribute of attributes) {
      if (!attribute.trim()) continue;
      const pair = /^([^=]+)=(.*)$/u.exec(attribute);
      if (!pair) return null;
      const name = (pair[1] ?? '').trim().toLowerCase();
      const rawValue = (pair[2] ?? '').trim();
      if (name === 'q') {
        if (weighted || !/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/u.test(rawValue))
          return null;
        quality = Number(rawValue);
        weighted = true;
        continue;
      }
      if (parameters.has(name)) return null;
      const quoted = /^"((?:[^"\\]|\\.)*)"$/u.exec(rawValue);
      const value = quoted
        ? (quoted[1] ?? '').replace(/\\(.)/gu, '$1')
        : rawValue;
      parameters.set(name, name === 'charset' ? value.toLowerCase() : value);
    }
    ranges.push({ type, quality, parameters });
  }
  return ranges;
}

function representationQuality(
  ranges: readonly AcceptRange[],
  type: string,
  charset?: string
) {
  const wildcard = `${type.split('/')[0]}/*`;
  let specificity = -1;
  let parameterCount = -1;
  let quality: number | undefined = 0;
  for (const range of ranges) {
    const rank = range.type === type ? 2 : range.type === wildcard ? 1 : 0;
    if (rank === 0 && range.type !== '*/*') continue;
    if (
      [...range.parameters].some(
        ([name, value]) => name !== 'charset' || charset !== value
      )
    )
      continue;
    const count = range.parameters.size;
    if (
      rank > specificity ||
      (rank === specificity && count > parameterCount)
    ) {
      specificity = rank;
      parameterCount = count;
      quality = range.quality;
    } else if (
      rank === specificity &&
      count === parameterCount &&
      quality !== range.quality
    ) {
      quality = undefined;
    }
  }
  return quality;
}

/** A page request whose Accept header permits and prefers HTML. */
export function isOneOriginDocumentNavigation(
  request: Request,
  strict = false
) {
  const { headers, method } = request;
  const mode = headers.get('sec-fetch-mode');
  const dest = headers.get('sec-fetch-dest');
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    headers.has('upgrade') ||
    ((strict || mode !== null) && mode !== 'navigate') ||
    (dest !== null && dest !== 'document')
  ) {
    return false;
  }

  const accept = headers.get('accept');
  if (accept === null) return false;
  const ranges = parseAccept(accept);
  if (!ranges) return false;
  // Start declares the HTML charset. Workerd's Response.json has no parameter.
  const html = representationQuality(
    strict ? ranges.filter((range) => range.type === 'text/html') : ranges,
    'text/html',
    'utf-8'
  );
  const json = representationQuality(ranges, 'application/json');
  return (
    html !== undefined &&
    json !== undefined &&
    html > 0 &&
    html > json &&
    (!strict ||
      ranges.every(
        ({ type, quality }) =>
          type === 'text/html' || type.includes('*') || quality <= html
      ))
  );
}

/**
 * Shared strict document-navigation predicate:
 * - GET and HEAD only, never upgrades.
 * - Refuses Purpose/Sec-Purpose/X-Purpose/X-Moz prefetch/prerender,
 *   X-Requested-With, RSC, Next-Action, Next-Router-Prefetch,
 *   Next-Router-State-Tree, X-Middleware-Prefetch, X-TSR-ServerFn,
 *   X-Start-Server-Fn, and `Accept: text/x-component` (q > 0).
 * - When `Sec-Fetch-Mode` is sent, requires `navigate`; when `Sec-Fetch-Dest`
 *   is sent, requires `document` (a missing `Sec-Fetch-Dest` in `navigate`
 *   mode is accepted for alias-gate parity).
 * - Always requires an `Accept` header with explicit `text/html` (q > 0)
 *   strictly preferred over the wildcard media range and `application/json`, and at least as
 *   preferred as every other concrete media type (so HTML-only clients without
 *   Fetch Metadata are admitted, while wildcard, JSON and RSC fetches are refused).
 */
export function isStrictDocumentNavigation(request: Request): boolean {
  const { headers, method } = request;
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (headers.has('upgrade')) return false;
  if (isOneOriginPrefetch(request)) return false;
  if (headers.get('x-requested-with')?.trim()) return false;
  for (const name of STRICT_NON_NAV_HEADERS) {
    if (headers.has(name)) return false;
  }

  const mode = headers.get('sec-fetch-mode');
  const dest = headers.get('sec-fetch-dest');
  const hasFetchMetadata = STRICT_FETCH_METADATA_HEADERS.some((name) =>
    headers.has(name)
  );
  if (hasFetchMetadata && mode !== 'navigate') return false;
  if (dest !== null && dest !== 'document') return false;

  const accept = headers.get('accept');
  if (accept === null) return false;
  const ranges = parseAccept(accept);
  if (!ranges) return false;
  if (
    ranges.some(
      ({ type, quality }) => type === 'text/x-component' && quality > 0
    )
  ) {
    return false;
  }
  const html = representationQuality(
    ranges.filter((range) => range.type === 'text/html'),
    'text/html',
    'utf-8'
  );
  const json = representationQuality(ranges, 'application/json');
  const wildcard = representationQuality(
    ranges.filter((range) => range.type === '*/*'),
    '*/*'
  );
  return (
    html !== undefined &&
    json !== undefined &&
    wildcard !== undefined &&
    html > 0 &&
    html > json &&
    html > wildcard &&
    ranges.every(
      ({ type, quality }) =>
        type === 'text/html' || type.includes('*') || quality <= html
    )
  );
}

function refuse() {
  return new Response('Not Found', {
    status: 404,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export function decideOneOriginRequest(
  request: Request,
  config: OneOriginConfig
): OneOriginDecision {
  const url = new URL(request.url);
  const { basePath } = config;

  if (url.origin === new URL(config.sharedOrigin).origin) {
    if (
      config.mode === 'off' ||
      !config.basePathReady ||
      !hasPrefix(url.pathname, basePath)
    )
      return { action: 'refuse', response: refuse() };
    return { action: 'serve', request, noindex: config.mode === 'shadow' };
  }

  if (url.origin !== new URL(config.subdomainOrigin).origin)
    // Staging, workers.dev and local hosts keep their current behaviour.
    return { action: 'serve', request, noindex: false };

  // The subdomain serves the app at its root, so its path is the app path.
  const appPath = url.pathname;
  const machinePath = config.normalizeMachinePath?.(appPath) ?? appPath;
  const machineCandidate = config.caseInsensitiveMachinePaths
    ? machinePath.toLowerCase()
    : machinePath;
  const matchesMachinePrefix = (prefix: string) =>
    hasPrefix(
      machineCandidate,
      config.caseInsensitiveMachinePaths ? prefix.toLowerCase() : prefix
    );
  const matchesMachinePathSet = () => {
    if (!config.machinePaths) return false;
    if (config.machinePaths.has(machinePath)) return true;
    if (!config.caseInsensitiveMachinePaths) return false;
    for (const entry of config.machinePaths) {
      if (entry.toLowerCase() === machineCandidate) return true;
    }
    return false;
  };
  const machine =
    [...ALWAYS_MACHINE_PREFIXES, ...(config.machinePathPrefixes ?? [])].some(
      matchesMachinePrefix
    ) ||
    matchesMachinePathSet() ||
    (config.machinePathPatterns ?? []).some((pattern) =>
      pattern.test(machineCandidate)
    );

  if (config.mode === 'on' && config.basePathReady && !machine) {
    const navigation = config.requireDocumentNavigation
      ? isOneOriginDocumentNavigation(
          request,
          config.requireDocumentNavigation === 'strict'
        )
      : isOneOriginNavigation(request);
    if (navigation) {
      // The subdomain root maps to the bare mount in one hop. Apps may retain
      // the spelling of nested paths for existing links.
      const keepTrailingSlash =
        config.preserveTrailingSlash ?? Boolean(config.preserveRequestPath);
      const suffix =
        keepTrailingSlash && appPath !== '/'
          ? appPath
          : appPath.replace(/\/+$/u, '');
      const query =
        (config.preserveRawQuery ?? config.preserveRequestPath)
          ? (url.href.split('#', 1)[0]?.match(/\?.*$/u)?.[0] ?? '')
          : url.search;
      const location = `${new URL(config.sharedOrigin).origin}${basePath}${suffix}${query}`;
      return {
        action: 'redirect',
        response: new Response(null, {
          status: config.redirectStatus,
          headers: {
            Location: location,
            'Cache-Control': 'no-store',
            Vary: config.requireDocumentNavigation
              ? 'Accept, Sec-Fetch-Mode, Sec-Fetch-Dest, Upgrade'
              : 'Accept, Sec-Fetch-Mode, Upgrade',
          },
        }),
      };
    }
  }

  return { action: 'serve', request, noindex: false };
}

/** Mark a shadow-mode response as not indexable without touching its body. */
export function applyOneOriginNoindex(response: Response): Response {
  // A WebSocket upgrade cannot be re-wrapped without losing its socket.
  if (response.status === 101) return response;
  const result = new Response(response.body, response);
  result.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return result;
}

/**
 * Read the per-app variables `TTR_ONE_ORIGIN_<APP>` (mode) and
 * `TTR_ONE_ORIGIN_<APP>_REDIRECT_STATUS` (`307` or `301`).
 */
export function readOneOriginEnv(
  env: Record<string, unknown>,
  app: string
): Pick<OneOriginConfig, 'mode' | 'redirectStatus'> {
  const key = `TTR_ONE_ORIGIN_${app.toUpperCase()}`;
  const read = (name: string) =>
    typeof env[name] === 'string' ? (env[name] as string) : undefined;
  return {
    mode: parseOneOriginMode(read(key)),
    redirectStatus: parseOneOriginRedirectStatus(
      read(`${key}_REDIRECT_STATUS`)
    ),
  };
}

/** Public SEO moves only in the same mode that issues a permanent redirect. */
export function permanentOneOriginMode({
  mode = 'shadow',
  redirectStatus,
  noindex,
}: {
  mode?: string;
  redirectStatus?: string;
  noindex?: string;
}): OneOriginMode {
  if (
    !['off', 'shadow', 'on'].includes(mode) ||
    (redirectStatus !== undefined && redirectStatus !== '301') ||
    (mode === 'on' && noindex === '1')
  ) {
    throw new Error('Conflicting permanent one-origin cutover bindings');
  }
  return parseOneOriginMode(mode);
}

export function applyLegacyCanonicalRedirect(
  response: Response,
  apexBase: string
): Response {
  const canonical = response.headers.get('Location');
  if (response.status !== 301 || !canonical || !URL.canParse(canonical))
    return response;
  const url = new URL(canonical);
  const mount = new URL(apexBase);
  if (url.origin !== mount.origin || !hasPrefix(url.pathname, mount.pathname))
    return response;
  const redirected = applyOneOriginNoindex(response);
  url.search = '';
  url.hash = '';
  redirected.headers.set('Link', `<${url.href}>; rel="canonical"`);
  return redirected;
}
