import { CLOUDFLARE_ACCESS_REQUEST_HEADERS } from '@tuturuuu/utils/cloudflare-access';
import {
  cookieEntries,
  decodeCookiePart,
  isLoginCookiePiece,
  readLoginCookie,
  VERIFIED_PAGE_SESSION,
  type VerifiedPageSession,
} from '@tuturuuu/utils/verified-page-session';
import { maybeBridgeRequest } from '../core/request-context';
import { isCapabilityParameter } from './page-events';

export interface PageScope {
  session: string;
  capability?: string;
  /**
   * What the verified person may do here: assurance level, membership,
   * workspace permissions and class assignments. Kept apart from `session`, because a change of
   * rights is not a new login. Absent when the proxy verified nobody.
   */
  access?: string;
  workspace: string | null;
}

// Keep the function request and the page proxy's effective credentials in
// the partition. Never promote proxy overrides to ambient server authority.
export const PAGE_PROXY_HEADERS = Symbol.for(
  'tuturuuu.start-bridge.page-proxy-headers'
);

// The session the page proxy verified on a function request. The request's own
// proxy pass leaves its session under `VERIFIED_PAGE_SESSION`.
export const PAGE_PROXY_SESSION = Symbol.for(
  'tuturuuu.start-bridge.page-proxy-session'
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

// Only known presentation preferences are safe to disregard. Keep unknown
// cookies, malformed names, every chunk and the relative order of duplicates.
function partitionCookies(headers: Headers) {
  return cookieEntries(headers.get('cookie'))
    .filter(([name]) => !PREFERENCE_COOKIES.has(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function sessionInputs(headers: Headers) {
  return [
    partitionCookies(headers),
    ...['authorization', ...CLOUDFLARE_ACCESS_REQUEST_HEADERS].map((name) =>
      headers.get(name)
    ),
  ];
}

/**
 * The session both proxy passes verified, if the page still receives exactly
 * the credentials they verified or issued. Any other login cookie or
 * `Authorization`, a missing one, or two passes that name different sessions
 * give nothing, and the credentials themselves partition the page.
 */
function verifiedSession(
  sources: readonly [Headers, Headers, Headers],
  request: VerifiedPageSession | undefined,
  page: VerifiedPageSession | undefined
) {
  if (!page) return;
  const passes = request ? [request, page] : [page];
  if (
    passes.some(
      ({ login, sessionId, userId }) =>
        login.name !== page.login.name ||
        sessionId !== page.sessionId ||
        userId !== page.userId
    )
  )
    return;
  const logins = new Set(passes.flatMap(({ login }) => login.values));
  const issued = new Set(passes.map(({ authorization }) => authorization));
  const known = sources.every((headers) => {
    const login = readLoginCookie(headers.get('cookie'), page.login.name);
    const authorization = headers.get('authorization');
    return (
      login !== null &&
      logins.has(login) &&
      (authorization === null || issued.has(authorization))
    );
  });
  // What the page proxy issued must be on the headers the page is given.
  if (!known || (page.authorization && !sources[2].has('authorization')))
    return;
  return page;
}

/** Every other credential and cookie, in one spelling. */
function remainingInputs(headers: Headers, login: string) {
  return [
    partitionCookies(headers)
      .filter(([name]) => !isLoginCookiePiece(name, login))
      .map(([name, value]) => [name, decodeCookiePart(value)]),
    ...CLOUDFLARE_ACCESS_REQUEST_HEADERS.map((name) => headers.get(name)),
  ];
}

/** The verified person's rights in a workspace; `null` when unknown. */
async function workspaceGrants(wsId: string, userId: string) {
  try {
    const { getPermissions } = await import('@tuturuuu/utils/workspace-helper');
    const grants = await getPermissions({ user: { id: userId }, wsId });
    const { getOutsiderWorkspaceId, getUserGroupRoles } =
      await import('@tuturuuu/utils/workspace-user-link');
    if (!grants) {
      // No rights is also the answer of a failed lookup, so confirm it first.
      const outside = await getOutsiderWorkspaceId(wsId, userId);
      if (!outside) return null;
      return [
        outside,
        'outside',
        false,
        [],
        await getUserGroupRoles(outside, userId),
      ];
    }
    return [
      grants.wsId,
      grants.membershipType,
      grants.isWorkspaceAdmin ?? false,
      [...grants.permissions].sort(),
      await getUserGroupRoles(grants.wsId, userId),
    ];
  } catch {
    return null;
  }
}

async function accessLabel(
  session: string,
  { assurance, userId }: VerifiedPageSession,
  workspace: string | null
) {
  const grants = workspace && (await workspaceGrants(workspace, userId));
  // Unknown rights may have changed, so they never match an earlier page.
  if (workspace && !grants) return crypto.randomUUID();
  return digest(['bridge-access', session, assurance, grants]);
}

// The app proxy still decides access. Only the opaque, domain-separated
// equality label reaches the browser. A new credential of the verified session
// keeps its label; without a verified one, rotation can discard a valid shell.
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
  const sources = [
    context.request.headers,
    context.cookieSource,
    forwarded ?? context.cookieSource,
  ] as const;
  const requestSession = context.locals.get(VERIFIED_PAGE_SESSION) as
    | VerifiedPageSession
    | undefined;
  const verified = verifiedSession(
    sources,
    requestSession,
    forwarded
      ? (context.locals.get(PAGE_PROXY_SESSION) as
          | VerifiedPageSession
          | undefined)
      : requestSession
  );
  const session = await digest(
    verified
      ? [
          'bridge-page-session',
          verified.userId,
          verified.sessionId,
          ...sources.map((headers) =>
            remainingInputs(headers, verified.login.name)
          ),
        ]
      : ['bridge-page', ...sources.map(sessionInputs)]
  );
  const access = verified && {
    access: await accessLabel(session, verified, workspace),
  };
  // A changed resource must never look like a new login to the retirement
  // guard. Keep its equality label separate and bound to this session.
  const grants = [...query].filter(([name]) => isCapabilityParameter(name));
  if (!grants.length) return { session, workspace, ...access };
  return {
    session,
    workspace,
    ...access,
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
