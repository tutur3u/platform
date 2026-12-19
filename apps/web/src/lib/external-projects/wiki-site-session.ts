import { verifyAppSessionRequest } from '@tuturuuu/auth/app-session';
import { verifyCmsOrCliSession } from './root-access';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * Workspace site operations that the Wiki "Website" area performs. A Wiki
 * app session reaches only these; setup, sync, schema, members, imports and
 * every other external-project route keep the CMS and CLI audiences.
 */
const WIKI_SITE_OPERATIONS: ReadonlyArray<{
  methods: ReadonlySet<string>;
  path: RegExp;
  query?: (params: URLSearchParams) => boolean;
}> = [
  {
    methods: new Set(['GET']),
    path: /^$/,
    // Only the content view: the full studio read adds publish events and
    // import jobs that the Website area never shows.
    query: (params) => params.getAll('view').join() === 'content',
  },
  { methods: new Set(['GET']), path: /^\/summary$/ },
  { methods: new Set(['GET', 'POST']), path: /^\/entries$/ },
  {
    methods: new Set(['PATCH', 'DELETE']),
    path: new RegExp(`^/entries/${UUID}$`),
  },
  {
    methods: new Set(['POST']),
    path: new RegExp(`^/entries/${UUID}/publish$`),
  },
  { methods: new Set(['POST']), path: /^\/blocks$/ },
  { methods: new Set(['PATCH']), path: new RegExp(`^/blocks/${UUID}$`) },
  { methods: new Set(['POST']), path: /^\/assets(?:\/upload-url)?$/ },
];

const SITE_ROUTE_PREFIX =
  /^\/api\/v1\/workspaces\/(?<ws>[^/]+)\/external-projects(?<rest>(?:\/[^/]+)*)$/;

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Whether a request is one of the Wiki site operations on workspace `wsId`.
 * The path must match exactly, as Web routes it: no trailing or doubled
 * slash, no case folding, and the workspace in the path must be the one the
 * caller authorizes.
 */
export function isWikiSiteOperation(request: Request, wsId: string) {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  const groups = SITE_ROUTE_PREFIX.exec(url.pathname)?.groups;
  if (!groups?.ws || groups.rest === undefined) return false;
  if (decodeSegment(groups.ws) !== wsId) return false;
  const { rest } = groups;
  return WIKI_SITE_OPERATIONS.some(
    (operation) =>
      operation.methods.has(request.method) &&
      operation.path.test(rest) &&
      (operation.query?.(url.searchParams) ?? true)
  );
}

/**
 * Verifies the app session behind a workspace-scoped external-project
 * request. CMS and CLI sessions keep every operation; a Wiki session is
 * admitted only for the site operations above. Workspace membership and the
 * `manage_external_projects` permission are checked by the caller for all
 * audiences alike.
 */
export function verifyWorkspaceExternalProjectSession(
  request: Request,
  wsId: string
) {
  const cmsOrCli = verifyCmsOrCliSession(request);
  if (cmsOrCli.ok || !isWikiSiteOperation(request, wsId)) return cmsOrCli;
  return verifyAppSessionRequest(request, { targetApp: 'wiki' });
}
