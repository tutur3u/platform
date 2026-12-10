import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY_ID = '5a000000-0000-4000-8000-0000000000b1';
const WS_ID = '5a000000-0000-4000-8000-0000000000a1';

type Row = {
  id: string;
  ws_id: string;
  name: string;
  key_prefix: string;
  key_hash: string | null;
  role_id: string | null;
  expires_at: string | null;
};

const db = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    async (req: unknown, ctx: { params: Promise<unknown> }) =>
      handler(req, { user: { id: 'user-1' }, supabase: {} }, await ctx.params),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
}));

vi.mock('../shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared')>()),
  assertWorkspaceApiKeysAccess: async () => null,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => fakeAdmin(),
}));

import {
  generateApiKey,
  hashApiKey,
  validateApiKey,
} from '@tuturuuu/auth/api-keys';
import { DELETE, PUT } from './route';

// An in-memory key table whose row delete is always blocked, so every DELETE
// takes the fallback. The route and the real verifier read the same rows.
function fakeAdmin() {
  const keys = () => db.rows as Row[];

  function query(
    operation: 'select' | 'update' | 'delete',
    values: Partial<Row> = {}
  ) {
    const filters: [keyof Row, unknown][] = [];
    let activeOnly = false;

    const run = () => {
      if (operation === 'delete') {
        return {
          data: null,
          error: { code: '57014', message: 'canceling statement' },
        };
      }
      const matched = keys().filter(
        (row) =>
          filters.every(([column, value]) => row[column] === value) &&
          (!activeOnly ||
            row.expires_at === null ||
            Date.parse(row.expires_at) > Date.now())
      );
      if (operation === 'update') {
        for (const row of matched) Object.assign(row, values);
      }
      return { data: matched.map((row) => ({ ...row })), error: null };
    };

    const builder = {
      select: () => builder,
      eq: (column: keyof Row, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      or: (filter: string) => {
        if (filter !== 'expires_at.is.null,expires_at.gt.now') {
          throw new Error(`Unexpected filter: ${filter}`);
        }
        activeOnly = true;
        return builder;
      },
      maybeSingle: async () => {
        const result = run();
        return { data: result.data?.[0] ?? null, error: result.error };
      },
      then: (resolve: (value: ReturnType<typeof run>) => unknown) =>
        resolve(run()),
    };
    return builder;
  }

  const noDefaultPermissions = {
    select: () => noDefaultPermissions,
    eq: () => noDefaultPermissions,
    then: (resolve: (value: { data: never[]; error: null }) => unknown) =>
      resolve({ data: [], error: null }),
  };

  return {
    from: (table: string) =>
      table === 'workspace_default_permissions'
        ? noDefaultPermissions
        : {
            select: () => query('select'),
            update: (values: Partial<Row>) => query('update', values),
            delete: () => query('delete'),
          },
  };
}

const params = () => Promise.resolve({ wsId: WS_ID, keyId: KEY_ID });

function storedKey() {
  const row = (db.rows as Row[])[0];
  if (!row) throw new Error('expected a stored key');
  return row;
}

describe('a key revoked through the delete fallback', () => {
  const { key, prefix } = generateApiKey();

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.rows = [
      {
        id: KEY_ID,
        ws_id: WS_ID,
        name: 'server key',
        key_prefix: prefix,
        key_hash: await hashApiKey(key),
        role_id: null,
        expires_at: null,
      } satisfies Row,
    ];
  });

  it('authenticates before the delete is attempted', async () => {
    await expect(validateApiKey(key)).resolves.toMatchObject({ keyId: KEY_ID });
  });

  it.each<[string, string | null]>([
    ['no expiry', null],
    ['a future expiry', '2099-01-01T00:00:00.000Z'],
  ])('stays refused after a stale edit restores %s', async (_label, stale) => {
    storedKey().expires_at = stale;

    const deleted = await DELETE({} as never, { params: params() });
    expect(deleted.status).toBe(202);
    await expect(validateApiKey(key)).resolves.toBeNull();

    // An edit form loaded before the delete submits the expiry it loaded.
    const edited = await PUT(
      { json: async () => ({ name: 'renamed', expires_at: stale }) } as never,
      { params: params() }
    );
    expect(edited.status).toBe(200);
    expect(storedKey()).toMatchObject({
      name: 'renamed',
      expires_at: stale,
    });

    await expect(validateApiKey(key)).resolves.toBeNull();
  });

  it('cannot get its hash back through an edit', async () => {
    await DELETE({} as never, { params: params() });
    const original = await hashApiKey(key);

    await PUT(
      { json: async () => ({ name: 'renamed', key_hash: original }) } as never,
      { params: params() }
    );

    expect(storedKey().key_hash).toBeNull();
  });
});
