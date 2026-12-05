/**
 * Test-only world for the Research access boundary: a verified actor, the
 * `research_app` flag per workspace, the incoming request, the cookies the
 * server sets, and an admin client over a tiny workspace table. The real
 * access adapter (`access.server.ts`) and the real `getWorkspace` run on top
 * of it, so membership is decided by the same `joined` read production uses.
 */
import type { SupabaseUser } from '@tuturuuu/supabase/next/user';
import { expect } from 'vitest';

export type Actor = SupabaseUser;

const actor = (id: string, email: string): Actor => ({
  id,
  email,
  aud: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-12-01T00:00:00.000Z',
});

export const MEMBER = actor(
  '11111111-1111-4111-8111-111111111111',
  'member@example.invalid'
);
export const OUTSIDER = actor(
  '22222222-2222-4222-8222-222222222222',
  'outsider@example.invalid'
);
export const WORKSPACE = {
  id: '33333333-3333-4333-8333-333333333333',
  handle: 'labs',
} as const;
export const PROJECT_ID = 'lumen';

interface SetCookie {
  name: string;
  value: string;
  options: Record<string, unknown>;
}

export const world = {
  actor: null as Actor | null,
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

function workspaceRow(filters: Filters) {
  if (filters.some(([column]) => column === 'personal')) return null;
  const match = filters.every(
    ([column, value]) =>
      (column === 'id' && value === WORKSPACE.id) ||
      (column === 'handle' && value === WORKSPACE.handle)
  );
  if (!match) return null;
  return {
    id: WORKSPACE.id,
    handle: WORKSPACE.handle,
    name: 'Labs',
    personal: false,
    workspace_members: (world.members.get(WORKSPACE.id) ?? []).map(
      (user_id) => ({ user_id })
    ),
  };
}

function rows(table: string, filters: Filters) {
  if (table === 'workspaces') {
    world.workspaceReads.push(Object.fromEntries(filters));
    const row = workspaceRow(filters);
    return row
      ? { data: row, error: null }
      : { data: null, error: { code: 'PGRST116', details: 'no rows' } };
  }
  if (table === 'workspace_members') {
    const userId = filters.find(([column]) => column === 'user_id')?.[1];
    const data = [...world.members.entries()]
      .filter(([, users]) => users.includes(String(userId)))
      .map(([ws_id]) => ({ ws_id }));
    return { data, error: null };
  }
  return { data: null, error: { code: 'unexpected-table', details: table } };
}

/** The admin client surface the access adapter and getWorkspace use. */
export function fakeAdminClient() {
  return {
    rpc: async () => ({ data: null, error: null }),
    from(table: string) {
      const filters: Filters = [];
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        single: async () => rows(table, filters),
        maybeSingle: async () => rows(table, filters),
        then<T>(resolve: (value: ReturnType<typeof rows>) => T) {
          return Promise.resolve(rows(table, filters)).then(resolve);
        },
      };
      return builder;
    },
  };
}

export function fakePermissions() {
  return {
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
