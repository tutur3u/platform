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

const db = vi.hoisted(() => ({
  rows: [] as unknown[],
  // Runs as an update reaches the table, after any earlier read by the route.
  beforeUpdate: null as null | (() => void),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    async (req: unknown, ctx: { params: Promise<unknown> }) =>
      handler(req, { user: { id: 'user-1' }, supabase: {} }, await ctx.params),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: (wsId: string) => wsId === WS_ID,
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
import { POST as ROTATE } from './rotate/route';

// An in-memory key table whose row delete is always blocked, so every DELETE
// takes the fallback. The route and the real verifier read the same rows.
function fakeAdmin() {
  const keys = () => db.rows as Row[];

  function query(
    operation: 'select' | 'update' | 'delete',
    values: Partial<Row> = {}
  ) {
    const filters: [keyof Row, unknown][] = [];
    const present: (keyof Row)[] = [];
    let activeOnly = false;

    const run = () => {
      if (operation === 'delete') {
        return {
          data: null,
          error: { code: '57014', message: 'canceling statement' },
        };
      }
      if (operation === 'update') db.beforeUpdate?.();
      const matched = keys().filter(
        (row) =>
          filters.every(([column, value]) => row[column] === value) &&
          present.every((column) => row[column] !== null) &&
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
      not: (column: keyof Row, operator: string, value: unknown) => {
        if (operator !== 'is' || value !== null) {
          throw new Error(`Unexpected negation: ${operator}`);
        }
        present.push(column);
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

const remove = () => DELETE({} as never, { params: params() });
const edit = (body: Record<string, unknown>) =>
  PUT({ json: async () => body } as never, { params: params() });
const rotate = () => ROTATE({} as never, { params: params() });

const REVOKED_BODY = {
  message:
    'This API key no longer works and cannot be changed. Create a new key to replace it.',
  code: 'WORKSPACE_API_KEY_REVOKED',
};
const STALE_EXPIRIES: [string, string | null][] = [
  ['no expiry', null],
  ['a future expiry', '2099-01-01T00:00:00.000Z'],
];

const { key, prefix } = generateApiKey();

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db.beforeUpdate = null;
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

async function expectRefusedAsRevoked(response: Response) {
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual(REVOKED_BODY);
}

describe('a key revoked through the delete fallback', () => {
  it('authenticates before the delete is attempted', async () => {
    await expect(validateApiKey(key)).resolves.toMatchObject({ keyId: KEY_ID });
  });

  it.each(STALE_EXPIRIES)(
    'stays refused after a stale edit restores %s',
    async (_label, stale) => {
      storedKey().expires_at = stale;

      expect((await remove()).status).toBe(202);
      await expect(validateApiKey(key)).resolves.toBeNull();

      // An edit form loaded before the delete submits the expiry it loaded.
      await expectRefusedAsRevoked(
        await edit({ name: 'renamed', expires_at: stale })
      );
      expect(storedKey()).toMatchObject({
        name: 'server key',
        key_hash: null,
        expires_at: '1970-01-01T00:00:00.000Z',
      });
      await expect(validateApiKey(key)).resolves.toBeNull();
    }
  );

  it('cannot get its hash back through an edit', async () => {
    await remove();
    const original = await hashApiKey(key);

    await expectRefusedAsRevoked(
      await edit({ name: 'renamed', key_hash: original })
    );
    expect(storedKey().key_hash).toBeNull();
  });

  it('cannot be rotated while its removal is pending', async () => {
    await remove();

    await expectRefusedAsRevoked(await rotate());
    expect(storedKey().key_hash).toBeNull();
  });

  it.each(STALE_EXPIRIES)(
    'cannot be reactivated by a stale edit with %s, then a rotation',
    async (_label, stale) => {
      await remove();

      await expectRefusedAsRevoked(await edit({ expires_at: stale }));
      await expectRefusedAsRevoked(await rotate());
      expect(storedKey().key_hash).toBeNull();
    }
  );

  it.each(STALE_EXPIRIES)(
    'cannot be reactivated by a rotation, then a stale edit with %s',
    async (_label, stale) => {
      await remove();

      await expectRefusedAsRevoked(await rotate());
      await expectRefusedAsRevoked(await edit({ expires_at: stale }));
      expect(storedKey().key_hash).toBeNull();
    }
  );
});

describe('a key revoked while a request is in flight', () => {
  beforeEach(() => {
    db.beforeUpdate = () => {
      storedKey().key_hash = null;
    };
  });

  it('refuses an edit when the key is revoked just before the write', async () => {
    await expectRefusedAsRevoked(await edit({ name: 'renamed' }));
    expect(storedKey().name).toBe('server key');
  });

  it('refuses a rotation when the key is revoked just before the write', async () => {
    await expectRefusedAsRevoked(await rotate());
    expect(storedKey().key_hash).toBeNull();
  });
});

describe('edit and rotation of other keys', () => {
  it('edits a working key', async () => {
    expect((await edit({ name: 'renamed' })).status).toBe(200);
    expect(storedKey().name).toBe('renamed');
  });

  it('rotates a working key to a new secret', async () => {
    const response = await rotate();
    expect(response.status).toBe(200);
    const rotated = (await response.json()) as { key: string };

    await expect(validateApiKey(rotated.key)).resolves.toMatchObject({
      keyId: KEY_ID,
    });
    await expect(validateApiKey(key)).resolves.toBeNull();
  });

  it.each([
    ['an edit', () => edit({ name: 'renamed' })],
    ['a rotation', () => rotate()],
  ])('answers 404 to %s of a missing key', async (_label, send) => {
    db.rows = [];

    const response = await send();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ message: 'API key not found' });
  });
});
