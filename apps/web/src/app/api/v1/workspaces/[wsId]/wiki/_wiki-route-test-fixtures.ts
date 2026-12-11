import {
  APP_LOGOUT_COOKIE_NAME,
  APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';
import { createClient as createSupabase } from '@supabase/supabase-js';
import { beforeEach, vi } from 'vitest';

export const supabaseAuthCookie = 'sb-wiki-fixture-auth-token';

const mocks = vi.hoisted(() => ({
  checkSuspension: vi.fn(),
  isCurrentlySuspended: vi.fn(),
  createClient: vi.fn(),
  featureFlag: vi.fn(),
  getMembership: vi.fn(),
  getPermissions: vi.fn(),
  transport: vi.fn<typeof fetch>(),
}));

export function wikiFixtureMocks() {
  return mocks;
}

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: async (client: { signedIn: boolean }) => ({
    user: client.signedIn ? { id: 'actor' } : null,
    authError: null,
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', async (importOriginal) => ({
  getBearerAccessToken: (
    await importOriginal<typeof import('@tuturuuu/supabase/next/server')>()
  ).getBearerAccessToken,
  createClient: mocks.createClient,
  createAdminClient: async () =>
    createSupabase('https://wiki-db.example', 'service-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: mocks.transport },
    }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  WorkspaceNotFoundError: class WorkspaceNotFoundError extends Error {},
  normalizeWorkspaceId: async (id: string) =>
    id === 'internal' ? '00000000-0000-0000-0000-000000000000' : id,
  verifyWorkspaceMembershipType: mocks.getMembership,
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.featureFlag,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: mocks.checkSuspension,
  isUserCurrentlySuspended: mocks.isCurrentlySuspended,
}));

export const wsId = 'ab104281-a1d3-48c7-ac77-052904f728ed';
export const rootId = '00000000-0000-0000-0000-000000000000';
export const created = '2026-11-29T00:00:00Z';
const spaces = [
  {
    id: 'visible',
    slug: 'guide',
    title: 'Workspace handbook',
    visibility: 'workspace',
  },
  {
    id: 'secret',
    slug: 'secret',
    title: 'Restricted handbook',
    visibility: 'restricted',
  },
].map((space) => ({
  ...space,
  ws_id: wsId,
  icon: null,
  description: '',
  share_token: null as string | null,
  archived_at: null,
  updated_at: created,
}));
export const page = {
  id: 'page-id',
  space_id: 'visible',
  path: 'overview',
  title: 'Kịch bản',
  body_md: 'Background '.repeat(40) + 'Kịch bản sự kiện',
  archived_at: null,
  position: 0,
  revision: 2,
  icon: null as string | null,
  excerpt: '',
  updated_at: created,
  created_at: created,
  updated_by: null,
};
const hiddenPage = {
  ...page,
  id: 'hidden-id',
  space_id: 'secret',
  title: 'Hidden title',
};
let roles: { space_id: string; role: string }[];
let storedPages: (Omit<typeof page, 'archived_at'> & {
  archived_at: string | null;
})[];
let rpcStatus: string[];
let storedSpaces: typeof spaces;

export function setWikiFixture(options: {
  roles?: typeof roles;
  spaces?: typeof spaces;
  pages?: typeof storedPages;
  rpcStatus?: string[];
}) {
  if (options.spaces) storedSpaces = options.spaces;
  if (options.roles) roles = options.roles;
  if (options.pages) storedPages = options.pages;
  if (options.rpcStatus) rpcStatus = options.rpcStatus;
}

export const defaultPut = {
  path: 'overview',
  title: 'Kịch bản',
  body: page.body_md,
};

export function request(
  path: string,
  {
    method = 'GET',
    auth = true,
    body,
    workspace = wsId,
    shareToken,
  }: {
    method?: string;
    auth?: boolean;
    body?: unknown;
    workspace?: string;
    shareToken?: string;
  } = {}
) {
  return new Request(
    `https://example.test/api/v1/workspaces/${workspace}/wiki/${path}`,
    {
      method,
      headers: {
        ...(shareToken && { 'X-Wiki-Share-Token': shareToken }),
        ...(auth && { Authorization: 'Bearer fixture' }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }
  );
}
export const context = (space = 'guide', workspace = wsId) => ({
  params: Promise.resolve({ wsId: workspace, space, revision: '1' }),
});
export const rpcRequests = () =>
  mocks.transport.mock.calls.filter(([url]) => String(url).includes('/rpc/'));
export const queryFor = (table: string) =>
  mocks.transport.mock.calls
    .map(([url]) => new URL(String(url)))
    .find((url) => url.pathname === `/rest/v1/${table}`)?.searchParams;

function matches(query: URLSearchParams, key: string, value: string) {
  const filter = query.get(key);
  if (!filter) return true;
  if (filter.startsWith('gt.')) return value > filter.slice(3);
  if (filter.startsWith('eq.')) return filter.slice(3) === value;
  if (filter.startsWith('in.('))
    return filter.slice(4, -1).split(',').includes(value);
  throw new Error(`Unexpected filter ${key}=${filter}`);
}

beforeEach(() => {
  vi.resetAllMocks();
  roles = [];
  storedSpaces = spaces;
  storedPages = [page, hiddenPage];
  rpcStatus = [];
  mocks.checkSuspension.mockResolvedValue({ suspended: false });
  mocks.isCurrentlySuspended.mockResolvedValue(false);
  mocks.createClient.mockImplementation(async (req: Request) => {
    const bearer = req.headers.get('authorization');
    const cookies = (req.headers.get('cookie') ?? '')
      .split(';')
      .map((part) => part.trim());
    const isolated =
      bearer?.startsWith('Bearer ttr_app_') ||
      cookies.includes(`${APP_LOGOUT_COOKIE_NAME}=1`) ||
      cookies.some((cookie) =>
        cookie.startsWith(`${APP_SESSION_COOKIE_NAME}=`)
      );
    return {
      signedIn:
        !isolated &&
        (bearer === 'Bearer fixture' ||
          bearer === 'Bearer eyJ.supabase.fixture' ||
          cookies.includes(`${supabaseAuthCookie}=session`)),
      // Session-scoped display-name lookups (user_private_details).
      from: () => ({
        select: () => ({
          in: async (_column: string, ids: string[]) => ({
            data: ids.map((user_id) => ({
              user_id,
              full_name: `Name ${user_id}`,
            })),
            error: null,
          }),
        }),
      }),
    };
  });
  mocks.getMembership.mockResolvedValue({ ok: true });
  mocks.getPermissions.mockResolvedValue({ containsPermission: () => false });
  mocks.featureFlag.mockResolvedValue(true);
  mocks.transport.mockImplementation(async (raw, init) => {
    const url = new URL(String(raw));
    const q = url.searchParams;
    switch (url.pathname.split('/').at(-1)) {
      case 'wiki_spaces': {
        const offset = Number(q.get('offset') ?? 0);
        const limit = Number(q.get('limit') ?? storedSpaces.length);
        return Response.json(
          storedSpaces
            .filter(
              (space) =>
                matches(q, 'ws_id', space.ws_id) &&
                matches(q, 'slug', space.slug) &&
                (q.get('archived_at') !== 'is.null' ||
                  space.archived_at === null)
            )
            .slice(offset, offset + limit)
        );
      }
      case 'wiki_space_members':
        return Response.json(
          roles.filter((role) => matches(q, 'space_id', role.space_id))
        );
      case 'wiki_pages':
        return Response.json(
          storedPages
            .filter(
              (row) =>
                matches(q, 'space_id', row.space_id) &&
                matches(q, 'path', row.path) &&
                (q.get('archived_at') !== 'is.null' || row.archived_at === null)
            )
            .slice(0, Number(q.get('limit') ?? storedPages.length))
        );
      case 'wiki_put_page': {
        const args = JSON.parse(String(init?.body));
        const status = rpcStatus.shift() ?? 'unchanged';
        return Response.json([
          {
            status,
            page_id: args.p_path === 'overview' ? page.id : null,
            revision: page.revision,
          },
        ]);
      }
      case 'wiki_move_page':
        return Response.json([{ status: 'moved', path: 'renamed' }]);
      case 'wiki_page_revisions':
        return Response.json(
          q.get('wiki_pages.space_id') === 'eq.visible'
            ? [
                {
                  revision: 1,
                  title: page.title,
                  body_md: page.body_md,
                  page_id: page.id,
                },
              ]
            : []
        );
      case 'wiki_page_stars':
        return Response.json([]);
      case 'wiki_page_comments': {
        const comment = {
          id: 'comment-id',
          page_id: page.id,
          author_id: 'member',
          body_md: 'A note',
          created_at: created,
          updated_at: created,
          resolved_at: null,
        };
        if (init?.method === 'POST') return Response.json(comment);
        return Response.json(
          Array.from(
            { length: Math.min(201, Number(q.get('limit') ?? 201)) },
            (_, index) => ({ ...comment, id: String(index) })
          )
        );
      }
      case 'wiki_page_links':
        return Response.json(
          q.get('wiki_pages.wiki_spaces.ws_id') === `eq.${wsId}` &&
            q.get('wiki_pages.space_id') === 'in.(visible)' &&
            q.get('wiki_pages.archived_at') === 'is.null'
            ? [
                {
                  page_id: page.id,
                  wiki_pages: {
                    space_id: page.space_id,
                    path: 'related',
                    title: 'Related',
                  },
                },
              ]
            : [
                {
                  page_id: hiddenPage.id,
                  wiki_pages: {
                    space_id: hiddenPage.space_id,
                    path: 'secret',
                    title: 'Hidden title',
                  },
                },
              ]
        );
      default:
        throw new Error(`Unexpected Wiki DB request ${url.pathname}`);
    }
  });
});
