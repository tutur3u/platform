import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthorizedRequest } from '@/lib/api-auth';

const state = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  hitWindows: vi.fn(),
}));

vi.mock('@tuturuuu/utils/abuse-guard/select', () => ({
  selectAbuseGuard: () => ({
    kind: 'durable-object',
    client: { hitWindows: state.hitWindows },
  }),
}));

vi.mock('@tuturuuu/utils/workspace-helper', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@tuturuuu/utils/workspace-helper')>();
  return {
    ...actual,
    getPermissions: (...args: Parameters<typeof actual.getPermissions>) =>
      state.getPermissions(...args),
  };
});

import { authorize } from './access';

const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const PERSONAL_WS_ID = '11111111-1111-4111-8111-111111111111';

type MaybeSingleResult = { data: unknown; error: unknown };

function createFakeSupabase({
  authUser = { id: ACTOR_ID },
  membershipResult = { data: { type: 'MEMBER' }, error: null },
  personalWorkspaceResult = { data: { id: PERSONAL_WS_ID }, error: null },
}: {
  authUser?: { id: string; email?: string | null } | null;
  membershipResult?: MaybeSingleResult;
  personalWorkspaceResult?: MaybeSingleResult;
} = {}) {
  const queryChain = (result: MaybeSingleResult) => {
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => result),
    };
    return chain;
  };

  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: authUser }, error: null })),
    },
    from: vi.fn((table: string) => {
      if (table === 'workspaces') return queryChain(personalWorkspaceResult);
      if (table === 'workspace_members') return queryChain(membershipResult);
      throw new Error(`Unexpected table: ${table}`);
    }),
  } as unknown as TypedSupabaseClient;
}

function makeContext(supabase: TypedSupabaseClient): AuthorizedRequest {
  return {
    supabase,
    user: { id: ACTOR_ID } as AuthorizedRequest['user'],
  };
}

function makeRequest(wsId = 'personal') {
  return new NextRequest(
    `https://example.test/api/v1/workspaces/${wsId}/finance/bill-splits`,
    { method: 'GET' }
  );
}

describe('Finance bill splits authorize', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('ENABLE_FINANCE_BILL_SPLITS', 'true');
    state.hitWindows.mockResolvedValue({ ok: true });
    state.getPermissions.mockResolvedValue({
      containsPermission: () => true,
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('returns 422 invalid_workspace with private, no-store when personal workspace does not exist', async () => {
    const supabase = createFakeSupabase({
      personalWorkspaceResult: { data: null, error: null },
    });

    const result = await authorize(
      makeRequest('personal'),
      makeContext(supabase),
      'personal',
      'view_transactions'
    );

    expect(result.response).toBeDefined();
    expect(result.response?.status).toBe(422);
    expect(result.response?.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    await expect(result.response?.json()).resolves.toEqual({
      error: 'invalid_workspace',
    });
    expect(state.getPermissions).not.toHaveBeenCalled();
  });

  it('returns 422 invalid_workspace with private, no-store when personal workspace resolution fails', async () => {
    const supabase = createFakeSupabase({
      personalWorkspaceResult: { data: null, error: { message: 'db error' } },
    });

    const result = await authorize(
      makeRequest('personal'),
      makeContext(supabase),
      'personal',
      'view_transactions'
    );

    expect(result.response?.status).toBe(422);
    expect(result.response?.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    await expect(result.response?.json()).resolves.toEqual({
      error: 'invalid_workspace',
    });
    expect(state.getPermissions).not.toHaveBeenCalled();
  });

  it('returns 422 invalid_workspace with private, no-store when personal workspace auth principal is missing', async () => {
    const supabase = createFakeSupabase({ authUser: null });

    const result = await authorize(
      makeRequest('personal'),
      makeContext(supabase),
      'personal',
      'view_transactions'
    );

    expect(result.response?.status).toBe(422);
    expect(result.response?.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    await expect(result.response?.json()).resolves.toEqual({
      error: 'invalid_workspace',
    });
    expect(state.getPermissions).not.toHaveBeenCalled();
  });

  it('resolves a valid personal workspace and verifies membership and permissions', async () => {
    const supabase = createFakeSupabase();

    const result = await authorize(
      makeRequest('personal'),
      makeContext(supabase),
      'personal',
      'view_transactions'
    );

    expect(result.response).toBeUndefined();
    expect(result.wsId).toBe(PERSONAL_WS_ID);
    expect(result.actorId).toBe(ACTOR_ID);
    expect(state.getPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: PERSONAL_WS_ID })
    );
  });
});
