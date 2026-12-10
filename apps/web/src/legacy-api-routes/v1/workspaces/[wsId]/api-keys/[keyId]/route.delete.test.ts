import { inspect } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY_ID = '5a000000-0000-4000-8000-0000000000b1';
const WS_ID = '5a000000-0000-4000-8000-0000000000a1';

const ABSENT_BODY = {
  message: 'API key not found',
  code: 'WORKSPACE_API_KEY_NOT_FOUND',
};

type DbError = { code: string; message: string; details?: string } | null;
type KeyResult = {
  data: { id: string; key_hash: string | null } | null;
  error: DbError;
};

const mocks = vi.hoisted(() => ({
  normalizeWorkspaceId: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
  rpc: vi.fn(),
  createAdminClient: vi.fn(),
  deleteResult: { data: null, error: null } as {
    data: { id: string } | null;
    error: DbError;
  },
  updateResult: { data: null, error: null } as KeyResult,
  readResult: { data: null, error: null } as KeyResult,
  readCalls: [] as { filters: string[] }[],
  deleteCalls: [] as unknown[],
  deleteFilters: [] as string[],
  updateCalls: [] as { values: Record<string, unknown>; filters: string[] }[],
}));

vi.mock('@/lib/api-auth', () => ({
  // Pass the handler through with a fixed session so the route logic runs.
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    async (req: unknown, ctx: { params: Promise<unknown> }) =>
      handler(
        req,
        { user: { id: 'user-1' }, supabase: { rpc: mocks.rpc } },
        await ctx.params
      ),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: (wsId: string) => wsId === WS_ID,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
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
          select: () => chain,
          eq: (column: string, value: string) => {
            call.filters.push(`${column}=${value}`);
            return chain;
          },
          maybeSingle: async () => mocks.updateResult,
        };
        return chain;
      },
      select: () => {
        const call = { filters: [] as string[] };
        mocks.readCalls.push(call);
        const chain = {
          eq: (column: string, value: string) => {
            call.filters.push(`${column}=${value}`);
            return chain;
          },
          maybeSingle: async () => mocks.readResult,
        };
        return chain;
      },
    }),
  };
}

async function callDelete(keyId = KEY_ID, wsId = WS_ID) {
  return DELETE({} as never, {
    params: Promise.resolve({ wsId, keyId }),
  });
}

describe('DELETE /api/v1/workspaces/[wsId]/api-keys/[keyId]', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.deleteCalls.length = 0;
    mocks.deleteFilters.length = 0;
    mocks.updateCalls.length = 0;
    mocks.readCalls.length = 0;
    mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) => wsId);
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.createAdminClient.mockImplementation(async () => fakeAdmin());
    mocks.deleteResult = { data: { id: KEY_ID }, error: null };
    mocks.updateResult = {
      data: { id: KEY_ID, key_hash: null },
      error: null,
    };
    mocks.readResult = { data: null, error: null };
  });

  it('path 1, delete ok: answers 200 success and writes nothing else', async () => {
    mocks.normalizeWorkspaceId.mockResolvedValue(WS_ID);
    const response = await callDelete(KEY_ID, 'member-workspace');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'success' });
    expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_user_id: 'user-1',
      p_ws_id: WS_ID,
      p_permission: 'manage_api_keys',
    });
    expect(mocks.deleteFilters).toEqual([`id=${KEY_ID}`, `ws_id=${WS_ID}`]);
    expect(mocks.updateCalls).toHaveLength(0);
  });

  it('returns 404 with the absence code when the key does not exist in the workspace', async () => {
    mocks.deleteResult = { data: null, error: null };
    const response = await callDelete();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual(ABSENT_BODY);
  });

  it('returns the same refusal for unresolved and resolved handles without membership', async () => {
    mocks.normalizeWorkspaceId.mockImplementation(async (wsId: string) =>
      wsId === 'other-workspace' ? WS_ID : wsId
    );
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({
      ok: false,
      error: 'membership_missing',
    });

    const unresolved = await callDelete(KEY_ID, 'unknown-workspace');
    const resolved = await callDelete(KEY_ID, 'other-workspace');

    expect(unresolved.status).toBe(403);
    expect(resolved.status).toBe(403);
    expect([...unresolved.headers]).toEqual([...resolved.headers]);
    const refusal = await resolved.text();
    expect(refusal).toBe(
      JSON.stringify({ message: "You don't have access to this workspace" })
    );
    expect(await unresolved.text()).toBe(refusal);
    expect(mocks.verifyWorkspaceMembershipType).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ wsId: WS_ID, userId: 'user-1' })
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('rejects a malformed key id with 400 before any database call', async () => {
    const response = await callDelete('not-a-uuid');
    expect(response.status).toBe(400);
    expect(mocks.deleteCalls).toHaveLength(0);
  });

  it('path 2, delete fails and revoke ok: destroys the credential and answers 202 revoked:true deleted:false', async () => {
    mocks.deleteResult = {
      data: null,
      error: {
        code: '57014',
        message: 'canceling statement due to statement timeout',
      },
    };
    const response = await callDelete();

    expect(response.status).toBe(202);
    const body = await response.json();
    expect(body).toEqual({
      message: 'API key revoked. Removal is still pending; retry the delete.',
      revoked: true,
      deleted: false,
    });

    expect(mocks.updateCalls).toHaveLength(1);
    // A cleared hash and a fixed past expiry: neither depends on a clock.
    expect(mocks.updateCalls[0]?.values).toEqual({
      key_hash: null,
      expires_at: '1970-01-01T00:00:00.000Z',
    });
    expect(mocks.readCalls).toHaveLength(0);
  });

  it('binds the revoke write to the same key id and workspace as the delete', async () => {
    mocks.deleteResult = {
      data: null,
      error: { code: '57014', message: 'canceling statement' },
    };
    await callDelete();
    const expected = [`id=${KEY_ID}`, `ws_id=${WS_ID}`].sort();
    expect([...mocks.deleteFilters].sort()).toEqual(expected);
    expect([...(mocks.updateCalls[0]?.filters ?? [])].sort()).toEqual(expected);
  });

  it('does not answer 202 when the revoke write returns a row that still has its hash', async () => {
    mocks.deleteResult = {
      data: null,
      error: { code: '57014', message: 'canceling statement' },
    };
    const stillUsable = {
      data: { id: KEY_ID, key_hash: 'salt:hash' },
      error: null,
    };
    mocks.updateResult = stillUsable;
    mocks.readResult = stillUsable;

    const response = await callDelete();

    expect(response.status).toBe(503);
    expect((await response.json()).revoked).toBe(false);
  });

  describe('when the revoke write matches no row', () => {
    beforeEach(() => {
      mocks.deleteResult = {
        data: null,
        error: { code: '57014', message: 'canceling statement' },
      };
      mocks.updateResult = { data: null, error: null };
    });

    it('answers 404 without claiming revocation when the row is gone', async () => {
      const response = await callDelete();
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(ABSENT_BODY);
      expect([...(mocks.readCalls[0]?.filters ?? [])].sort()).toEqual(
        [`id=${KEY_ID}`, `ws_id=${WS_ID}`].sort()
      );
    });

    it('answers 202 when the row is read back without a hash', async () => {
      mocks.readResult = {
        data: { id: KEY_ID, key_hash: null },
        error: null,
      };
      const response = await callDelete();
      expect(response.status).toBe(202);
      expect(await response.json()).toMatchObject({
        revoked: true,
        deleted: false,
      });
    });

    it('answers revoked:false when the row still has its hash', async () => {
      mocks.readResult = {
        data: { id: KEY_ID, key_hash: 'salt:hash' },
        error: null,
      };
      const response = await callDelete();
      expect(response.status).toBe(503);
      expect((await response.json()).revoked).toBe(false);
    });

    it('answers revoked:false when the row cannot be read back', async () => {
      mocks.readResult = {
        data: null,
        error: { code: '57014', message: 'timeout SECRET-VALUE-123' },
      };
      const response = await callDelete();
      expect(response.status).toBe(503);
      expect((await response.json()).revoked).toBe(false);
      expect(loggedText()).not.toContain('SECRET-VALUE-123');
    });
  });

  it('path 3, both fail (transient): answers 503 revoked:false with Retry-After, never 202', async () => {
    mocks.deleteResult = {
      data: null,
      error: { code: '57014', message: 'canceling statement due to timeout' },
    };
    mocks.updateResult = {
      data: null,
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
    mocks.updateResult = {
      data: null,
      error: { code: 'XX000', message: 'boom' },
    };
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
      data: null,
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
