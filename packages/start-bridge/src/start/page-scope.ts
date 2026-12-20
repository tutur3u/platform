import { CLOUDFLARE_ACCESS_REQUEST_HEADERS } from '@tuturuuu/utils/cloudflare-access';
import { maybeBridgeRequest } from '../core/request-context';
import { isCapabilityParameter } from './page-events';

export interface PageScope {
  session: string;
  capability?: string;
  workspace: string | null;
}

// Keep the function request and the page proxy's effective credentials in
// the partition. Never promote proxy overrides to ambient server authority.
export const PAGE_PROXY_HEADERS = Symbol.for(
  'tuturuuu.start-bridge.page-proxy-headers'
);

// Exact names only. Unknown cookies, including future access credentials,
// must continue to partition sessions. These preferences mirror the
// satellite and Web sidebar constants. Cloudflare Access stays in scope.
const PREFERENCE_COOKIES = new Set([
  'NEXT_LOCALE',
  'NEXT_THEME',
  'theme',
  'sidebar_state',
  'sidebar-collapsed',
  'NEXT_SIDEBAR_COLLAPSED',
  'NEXT_SIDEBAR_SIZE',
  'sidebar-size',
  'sidebar-behavior',
  'sidebar-behavior-updated-at',
  'main-content-size',
  'ws-setup-attempted',
  '__cf_bm',
  '__cfseq',
  '_cfuvid',
]);

function sessionInputs(headers: Headers) {
  const cookies: [string, string][] = [];
  for (const part of headers.get('cookie')?.split(';') ?? []) {
    const entry = part.trim();
    if (!entry) continue;
    const equal = entry.indexOf('=');
    let name = equal < 0 ? entry : entry.slice(0, equal).trim();
    try {
      name = decodeURIComponent(name);
    } catch {
      /* Keep malformed names distinct. */
    }
    // Only known presentation preferences are safe to disregard. Keep
    // unknown cookies, every chunk and the relative order of duplicates.
    if (PREFERENCE_COOKIES.has(name)) continue;
    cookies.push([name, equal < 0 ? '' : entry.slice(equal + 1)]);
  }
  cookies.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return [
    cookies,
    ...['authorization', ...CLOUDFLARE_ACCESS_REQUEST_HEADERS].map((name) =>
      headers.get(name)
    ),
  ];
}

// The app proxy still decides access. Only the opaque, domain-separated
// equality label reaches the browser. Rotation can discard a valid shell.
export async function resolvePageScope(
  wsId: string | string[] | undefined,
  query = new URLSearchParams()
): Promise<PageScope> {
  const context = maybeBridgeRequest();
  const workspace = typeof wsId === 'string' ? wsId : null;
  if (!context) return { workspace, session: crypto.randomUUID() };
  const forwarded = context.locals.get(PAGE_PROXY_HEADERS) as
    | Headers
    | undefined;
  const session = await digest([
    'bridge-page',
    sessionInputs(context.request.headers),
    sessionInputs(context.cookieSource),
    sessionInputs(forwarded ?? context.cookieSource),
  ]);
  // A changed resource must never look like a new login to the retirement
  // guard. Keep its equality label separate and bound to this session.
  const grants = [...query].filter(([name]) => isCapabilityParameter(name));
  if (!grants.length) return { session, workspace };
  return {
    session,
    workspace,
    capability: await digest(['bridge-capability', session, grants]),
  };
}

async function digest(values: unknown[]) {
  const input = JSON.stringify(values);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}
