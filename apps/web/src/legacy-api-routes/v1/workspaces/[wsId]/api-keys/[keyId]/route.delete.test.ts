import { inspect } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY_ID = '5a000000-0000-4000-8000-0000000000b1';
const WS_ID = '5a000000-0000-4000-8000-0000000000a1';

type DbError = { code: string; message: string; details?: string } | null;

const mocks = vi.hoisted(() => ({
  assertAccess: vi.fn(),
  createAdminClient: vi.fn(),
  deleteResult: { data: null, error: null } as {
    data: { id: string } | null;
    error: DbError;
  },
  updateResult: { error: null } as { error: DbError },
  deleteCalls: [] as unknown[],
  deleteFilters: [] as string[],
  updateCalls: [] as { values: Record<string, unknown>; filters: string[] }[],
}));

vi.mock('@/lib/api-auth', () => ({
  // Pass the handler through with a fixed session so the route logic runs.
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    async (req: unknown, ctx: { params: Promise<unknown> }) =>
      handler(req, { user: { id: 'user-1' }, supabase: {} }, await ctx.params),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (wsId: string) => wsId,
}));

vi.mock('../shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../shared')>()),
  assertWorkspaceApiKeysAccess: mocks.assertAccess,
}));

import { DELETE } from './route';

// What a log drain would see: strings as-is, everything else fully inspected
// (an Error prints its message and stack, which JSON.stringify hides).
function loggedText() {
  return vi
    .mocked(console.error)
    .mock.calls.flat()
    .map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 6 })))
    .join('\n');
}

function fakeAdmin() {
  return {
    from: () => ({
      delete: () => {
        mocks.deleteCalls.push(true);
        const chain = {
          select: () => chain,
          eq: (column: string, value: string) => {
            mocks.deleteFilters.push(`${column}=${value}`);
            return chain;
          },
          maybeSingle: async () => mocks.deleteResult,
        };
        return chain;
      },
      update: (values: Record<string, unknown>) => {
        const call = { values, filters: [] as string[] };
        mocks.updateCalls.push(call);
        const chain = {
          eq: (column: string, value: string) => {
            call.filters.push(`${column}=${value}`);
            return chain;
          },
          or: (filter: string) => {
            call.filters.push(`or:${filter}`);
            return chain;
          },
          then: (resolve: (value: { error: DbError }) => unknown) =>
            resolve(mocks.updateResult),
        };
        return chain;
      },
    }),
  };
}

async function callDelete(keyId = KEY_ID) {
  return DELETE({} as never, {
    params: Promise.resolve({ wsId: WS_ID, keyId }),
  });
}

describe('DELETE /api/v1/workspaces/[wsId]/api-keys/[keyId]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.deleteCalls.length = 0;
    mocks.deleteFilters.length = 0;
    mocks.updateCalls.length = 0;
    mocks.assertAccess.mockResolvedValue(null);
    mocks.createAdminClient.mockImplementation(async () => fakeAdmin());
    mocks.deleteResult = { data: { id: KEY_ID }, error: null };
    mocks.updateResult = { error: null };
  });

  it('path 1, delete ok: answers 200 success and does not touch expires_at', async () => {
    const response = await callDelete();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'success' });
    expect(mocks.updateCalls).toHaveLength(0);
  });

  it('returns 404 when the key does not exist in the workspace', async () => {
    mocks.deleteResult = { data: null, error: null };
    const response = await callDelete();
    expect(response.status).toBe(404);
  });

  it('returns the access denial without touching the database', async () => {
    const { NextResponse } = await import('next/server');
    mocks.assertAccess.mockResolvedValue(
      NextResponse.json({ message: 'no' }, { status: 403 })
    );
    const response = await callDelete();
    expect(response.status).toBe(403);
    expect(mocks.deleteCalls).toHaveLength(0);
    expect(mocks.updateCalls).toHaveLength(0);
  });

  it('rejects a malformed key id with 400 before any database call', async () => {
    const response = await callDelete('not-a-uuid');
    expect(response.status).toBe(400);
    expect(mocks.deleteCalls).toHaveLength(0);
  });

  it('path 2, delete fails and revoke ok: expires the key and answers 202 revoked:true deleted:false', async () => {
    mocks.deleteResult = {
      data: null,
      error: {
        code: '57014',
        message: 'canceling statement due to statement timeout',
      },
    };
    const before = Date.now();
    const response = await callDelete();

    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toMatchObject({ revoked: true, deleted: false });

    expect(mocks.updateCalls).toHaveLength(1);
    const [update] = mocks.updateCalls;
    if (!update) throw new Error('expected one update call');
    const { values, filters } = update;
    expect(Object.keys(values)).toEqual(['expires_at']);
    expect(
      new Date(String(values.expires_at)).getTime()
    ).toBeGreaterThanOrEqual(before - 1);
    expect(new Date(String(values.expires_at)).getTime()).toBeLessThanOrEqual(
      Date.now() + 1
    );
    expect(filters).toContain(`id=${KEY_ID}`);
    expect(filters).toContain(`ws_id=${WS_ID}`);
  });

  it('binds the revoke write to the same key id and workspace as the delete', async () => {
    mocks.deleteResult = {
      data: null,
      error: { code: '57014', message: 'canceling statement' },
    };
    await callDelete();
    const bound = (filters: string[]) =>
      filters.filter((f) => !f.startsWith('or:')).sort();
    expect(bound(mocks.deleteFilters)).toEqual(
      [`id=${KEY_ID}`, `ws_id=${WS_ID}`].sort()
    );
    expect(bound(mocks.updateCalls[0]?.filters ?? [])).toEqual(
      bound(mocks.deleteFilters)
    );
  });

  it('path 3, both fail (transient): answers 503 revoked:false with Retry-After, never 202', async () => {
    mocks.deleteResult = {
      data: null,
      error: { code: '57014', message: 'canceling statement due to timeout' },
    };
    mocks.updateResult = {
      error: { code: '57014', message: 'canceling statement due to timeout' },
    };
    const response = await callDelete();
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('5');
    const body = await response.json();
    expect(body.revoked).toBe(false);
    const text = JSON.stringify(body);
    expect(text).not.toContain('57014');
    expect(text).not.toContain('statement');
  });

  it('path 3, both fail (other error): answers a generic 500 revoked:false that does not leak database internals', async () => {
    mocks.deleteResult = {
      data: null,
      error: {
        code: 'XX000',
        message: 'insert or update on table "secret_table" violates fk_secret',
        details: 'Key (id)=(5a000000) is still referenced',
      },
    };
    mocks.updateResult = { error: { code: 'XX000', message: 'boom' } };
    const response = await callDelete();
    expect(response.status).toBe(500);
    const text = JSON.stringify(await response.json());
    expect(text).toBe(
      JSON.stringify({
        message: 'Error deleting workspace API key',
        revoked: false,
      })
    );
  });

  it('logs only the SQLSTATE and a coarse kind, never message, details or ids', async () => {
    mocks.deleteResult = {
      data: null,
      error: {
        code: '23503',
        message: 'violates constraint for SECRET-VALUE-123',
        details: 'Key (id)=(SECRET-VALUE-123) is still referenced',
      },
    };
    mocks.updateResult = {
      error: { code: '57014', message: 'timeout SECRET-VALUE-123' },
    };
    await callDelete();
    const logged = loggedText();
    expect(logged).toContain('23503');
    expect(logged).toContain('57014');
    expect(logged).not.toContain('SECRET-VALUE-123');
    expect(logged).not.toContain(KEY_ID);
  });

  it('an unexpected exception answers 500 revoked:false and logs only the error type', async () => {
    mocks.createAdminClient.mockImplementation(async () => {
      throw new Error('boom SECRET-VALUE-123');
    });
    const response = await callDelete();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      message: 'Internal server error',
      revoked: false,
    });
    const logged = loggedText();
    expect(logged).toContain('Error');
    expect(logged).not.toContain('SECRET-VALUE-123');
  });
});
