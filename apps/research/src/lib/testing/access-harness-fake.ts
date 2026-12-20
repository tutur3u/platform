/**
 * Test-only world for the Research access boundary: a verified actor, the
 * `research_app` flag per workspace, the incoming request, the cookies the
 * server sets, and an admin client over tiny workspace, membership and
 * secret tables. The real access adapter (`access.server.ts`) runs on top of
 * it, so membership is decided by the same actor-joined row production reads.
 */
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { expect } from 'vitest';

export type Actor = SupabaseUser;

export const staffActor = (id: string, email: string): Actor => ({
  id,
  email,
  email_confirmed_at: '2026-12-01T00:00:00Z',
  identities: [
    {
      id,
      identity_id: id,
      user_id: id,
      provider: 'email',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
  ],
  aud: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-12-01T00:00:00.000Z',
});

export const MEMBER = staffActor(
  '11111111-1111-4111-8111-111111111111',
  'member@tuturuuu.com'
);
export const OUTSIDER = staffActor(
  '22222222-2222-4222-8222-222222222222',
  'outsider@tuturuuu.com'
);
export const WORKSPACE = {
  id: '00000000-0000-0000-0000-000000000000',
  handle: 'internal',
} as const;
export const PROJECT_ID = 'lumen';

interface SetCookie {
  name: string;
  value: string;
  options: Record<string, unknown>;
}

export const world = {
  actor: null as Actor | null,
  membershipType: 'MEMBER' as 'MEMBER' | 'GUEST',
  flags: new Map<string, boolean>(),
  members: new Map<string, string[]>(),
  permissions: [] as string[],
  request: new Request('https://tuturuuu.com/research'),
  setCookies: [] as SetCookie[],
  flagReads: [] as string[],
  workspaceReads: [] as Array<Record<string, unknown>>,
};

/** A member of WORKSPACE with Research on; each test narrows from here. */
export function resetWorld() {
  world.actor = MEMBER;
  world.membershipType = 'MEMBER';
  world.flags = new Map([[WORKSPACE.id, true]]);
  world.members = new Map([[WORKSPACE.id, [MEMBER.id]]]);
  world.permissions = [];
  world.request = new Request('https://tuturuuu.com/research');
  world.setCookies = [];
  world.flagReads = [];
  world.workspaceReads = [];
}

export function readCookie(name: string): string | undefined {
  const header = world.request.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

export async function readFlag(workspaceId: string, key: string) {
  world.flagReads.push(workspaceId);
  return key === 'research_app' && world.flags.get(workspaceId) === true;
}

type Filters = Array<[string, unknown]>;
type Result = {
  data: unknown;
  error: { code: string; details: string } | null;
};

const filter = (filters: Filters, column: string) =>
  filters.find(([name]) => name === column)?.[1];

/** The admin query surface of the access adapter: select, eq, in, order, limit. */
function queryBuilder(run: (filters: Filters) => Promise<Result>) {
  const filters: Filters = [];
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq(column: string, value: unknown) {
      filters.push([column, value]);
      return builder;
    },
    in(column: string, value: unknown) {
      filters.push([column, value]);
      return builder;
    },
    single: () => run(filters),
    maybeSingle: () => run(filters),
    then<T>(resolve: (value: Result) => T, reject?: (reason: unknown) => T) {
      return run(filters).then(resolve, reject);
    },
  };
  return builder;
}

/** The workspace id row when the actor's own membership row joins, else none. */
async function workspaceRows(filters: Filters): Promise<Result> {
  world.workspaceReads.push(Object.fromEntries(filters));
  const userId = filter(filters, 'workspace_members.user_id');
  const id = filter(filters, 'id');
  const handle = filter(filters, 'handle');
  const named =
    filter(filters, 'personal') === undefined &&
    (id === WORKSPACE.id || handle === WORKSPACE.handle);
  const type = filter(filters, 'workspace_members.type');
  const joined =
    (type === undefined || type === world.membershipType) &&
    (world.members.get(WORKSPACE.id) ?? []).includes(String(userId));
  return { data: named && joined ? [{ id: WORKSPACE.id }] : [], error: null };
}

/** The research_app row of the named workspace, and only rows named in `name`. */
async function secretRows(filters: Filters): Promise<Result> {
  const wsId = String(filter(filters, 'ws_id'));
  const names = filter(filters, 'name') as readonly string[] | undefined;
  if (!names?.includes('research_app')) return { data: [], error: null };
  const on = await readFlag(wsId, 'research_app');
  return {
    data: [{ name: 'research_app', value: on ? 'true' : 'false' }],
    error: null,
  };
}

async function memberRows(filters: Filters): Promise<Result> {
  const userId = filter(filters, 'user_id');
  const type = filter(filters, 'type');
  const ws = filter(filters, 'ws_id');
  const data = [...world.members.entries()]
    .filter(
      ([id]) =>
        (ws === undefined || ws === id) &&
        (type === undefined || type === world.membershipType)
    )
    .filter(([, users]) => users.includes(String(userId)))
    .map(([ws_id]) => ({ ws_id }));
  return { data, error: null };
}

const TABLES: Record<string, (filters: Filters) => Promise<Result>> = {
  workspaces: workspaceRows,
  workspace_secrets: secretRows,
  workspace_members: memberRows,
};

/** The admin client surface the access adapter uses, over the test world. */
export function fakeAdminClient() {
  return {
    rpc: async () => ({ data: null, error: null }),
    from(table: string) {
      return queryBuilder(
        TABLES[table] ??
          (async () => ({
            data: null,
            error: { code: 'unexpected-table', details: table },
          }))
      );
    },
  };
}

/** Membership and flag stand-ins in the shape of the shared helpers. */
export interface LookupStandIns {
  getWorkspace: (
    id: string,
    options: { useAdmin: true; user: { id: string } }
  ) => Promise<{ id: string; joined?: boolean } | null | undefined>;
  getFeatureFlag: (wsId: string, flag: 'research_app') => Promise<boolean>;
}

/**
 * An admin client that answers the access adapter's membership and flag
 * queries from stand-ins (the workspace is named by its resolved id, handle
 * or `personal`), and sends every other table to `fallback`.
 */
export function lookupAdminClient(
  lookups: LookupStandIns,
  fallback?: { from: (table: string) => unknown }
) {
  const answer = async (read: () => Promise<unknown>) => {
    try {
      return { data: await read(), error: null };
    } catch {
      return { data: null, error: { code: 'XX000', details: 'stand-in' } };
    }
  };
  return {
    from(table: string): unknown {
      if (table === 'workspaces')
        return queryBuilder((filters) =>
          answer(async () => {
            const id =
              filter(filters, 'personal') !== undefined
                ? 'personal'
                : String(filter(filters, 'id') ?? filter(filters, 'handle'));
            const userId = String(filter(filters, 'workspace_members.user_id'));
            const workspace = await lookups.getWorkspace(id, {
              useAdmin: true,
              user: { id: userId },
            });
            return workspace?.joined === true ? [{ id: workspace.id }] : [];
          })
        );
      if (table === 'workspace_secrets')
        return queryBuilder(async (filters) => {
          const names = filter(filters, 'name') as readonly string[];
          if (!names?.includes('research_app'))
            return { data: [], error: null };
          const result = await answer(() =>
            lookups.getFeatureFlag(
              String(filter(filters, 'ws_id')),
              'research_app'
            )
          );
          if (result.error) return result;
          return {
            data: [
              { name: 'research_app', value: result.data ? 'true' : 'false' },
            ],
            error: null,
          };
        });
      if (fallback) return fallback.from(table);
      throw new Error(`unexpected table ${table}`);
    },
  };
}

export function fakePermissions() {
  return {
    membershipType: world.membershipType,
    containsPermission: (permission: string) =>
      world.permissions.includes(permission),
  };
}

/** Asserts `run` rejects with TanStack's not-found. */
export async function expectNotFound(run: () => Promise<unknown>) {
  const error = await run().then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error, 'expected not-found').toMatchObject({ isNotFound: true });
}

/** Asserts `run` rejects with a redirect and returns its target. */
export async function redirectTarget(run: () => unknown): Promise<URL> {
  const error = await Promise.resolve()
    .then(run)
    .then(
      () => null,
      (caught: unknown) => caught
    );
  const href = (error as { options?: { href?: string } } | null)?.options?.href;
  expect(href, 'expected a redirect').toBeTypeOf('string');
  return new URL(href as string);
}

/** The only sign-in target a Research page may send a visitor to. */
export function expectSafeSignIn(target: URL, returnPath: string) {
  expect(target.origin).toBe('https://tuturuuu.com');
  expect(target.pathname).toBe('/login');
  expect([...target.searchParams.keys()]).toEqual(['returnUrl']);
  const verify = new URL(target.searchParams.get('returnUrl') ?? '');
  expect(verify.origin).toBe('https://tuturuuu.com');
  expect(verify.pathname).toBe('/verify-token');
  expect(verify.searchParams.get('nextUrl')).toBe(returnPath);
}
