import {
  createWorkspaceTierFixture,
  tierCases,
  tierFixtureTime,
} from './workspace-tier-fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreateAdminClient, mockCreateClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockCreateClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
  createClient: mockCreateClient,
}));

import {
  getWorkspace,
  getWorkspaces,
  isPersonalWorkspace,
  isWorkspaceUuidLiteral,
  normalizeWorkspaceId,
  WorkspaceAuthError,
  WorkspaceNotFoundError,
  WorkspaceResolutionError,
} from '../workspace-helper';

describe('isWorkspaceUuidLiteral', () => {
  it('accepts Postgres UUID literals that are not RFC-versioned UUIDs', () => {
    expect(isWorkspaceUuidLiteral('00000000-0000-0000-0000-000000000003')).toBe(
      true
    );
    expect(isWorkspaceUuidLiteral('11111111-1111-4111-8111-111111111111')).toBe(
      true
    );
    expect(isWorkspaceUuidLiteral('workspace-slug')).toBe(false);
  });
});

describe('isPersonalWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns false for non-UUID literals without querying or logging', async () => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: {
        code: '22P02',
        message: 'invalid input syntax for type uuid',
      },
    });

    const fromMock = vi.fn(() => query);
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    mockCreateClient.mockResolvedValue({
      from: fromMock,
    });

    try {
      for (const workspaceId of [
        '[locale]',
        '~',
        'personal',
        'workspace-slug',
      ]) {
        await expect(isPersonalWorkspace(workspaceId)).resolves.toBe(false);
      }

      expect(mockCreateClient).not.toHaveBeenCalled();
      expect(fromMock).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('queries the personal flag for valid workspace UUID literals', async () => {
    const workspaceId = '11111111-1111-4111-8111-111111111111';
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.maybeSingle.mockResolvedValue({
      data: { personal: true },
      error: null,
    });

    const fromMock = vi.fn((table: string) => {
      if (table !== 'workspaces') {
        throw new Error(`Unexpected table lookup: ${table}`);
      }

      return query;
    });

    mockCreateClient.mockResolvedValue({
      from: fromMock,
    });

    await expect(isPersonalWorkspace(workspaceId)).resolves.toBe(true);

    expect(mockCreateClient).toHaveBeenCalledTimes(1);
    expect(fromMock).toHaveBeenCalledWith('workspaces');
    expect(query.select).toHaveBeenCalledWith('personal');
    expect(query.eq).toHaveBeenCalledWith('id', workspaceId);
    expect(query.maybeSingle).toHaveBeenCalledTimes(1);
  });
});

describe('workspace-helper tier lookup', () => {
  const workspaceOneId = '11111111-1111-4111-8111-111111111111';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resolves a member workspace through the effective tier RPC', async () => {
    const workspaceQuery = createSingleWorkspaceQuery({
      id: workspaceOneId,
      name: 'Workspace One',
      personal: false,
      actor_membership: [{ user_id: 'user-1' }],
    });
    const rpc = vi.fn().mockResolvedValue({ data: 'PRO', error: null });
    mockCreateClient.mockResolvedValue(
      createUserClient({ userId: 'user-1', workspaceQuery })
    );
    mockCreateAdminClient.mockResolvedValue({ rpc });

    expect(await getWorkspace(workspaceOneId)).toMatchObject({
      id: workspaceOneId,
      joined: true,
      tier: 'PRO',
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('_resolve_workspace_tier', {
      p_ws_id: workspaceOneId,
    });
  });

  it('filters the actor membership without filtering the populated workspace join', async () => {
    const query = createSingleWorkspaceQuery({
      id: workspaceOneId,
      actor_membership: [{ user_id: 'user-1' }],
    });
    mockCreateAdminClient.mockResolvedValue({
      from: () => query,
      rpc: vi.fn().mockResolvedValue({ data: 'FREE', error: null }),
    });
    const workspace = await getWorkspace(workspaceOneId, {
      user: { id: 'user-1' },
    });
    expect(query.select).toHaveBeenCalledWith(
      '*, populated:workspace_members!inner(), actor_membership:workspace_members(user_id)'
    );
    expect(query.eq).toHaveBeenCalledWith('actor_membership.user_id', 'user-1');
    expect(query.eq).not.toHaveBeenCalledWith(
      'workspace_members.user_id',
      'user-1'
    );
    expect(workspace).toMatchObject({ id: workspaceOneId, joined: true });
    expect(workspace).not.toHaveProperty('actor_membership');
  });

  it('requires the current actor in the personal workspace join', async () => {
    const query = createSingleWorkspaceQuery({
      id: workspaceOneId,
      personal: true,
      actor_membership: [{ user_id: 'user-1' }],
    });
    mockCreateAdminClient.mockResolvedValue({
      from: () => query,
      rpc: vi.fn().mockResolvedValue({ data: 'FREE', error: null }),
    });
    expect(
      await getWorkspace('personal', { user: { id: 'user-1' } })
    ).toMatchObject({ id: workspaceOneId, joined: true });
    expect(query.select).toHaveBeenCalledWith(
      '*, actor_membership:workspace_members!inner(user_id)'
    );
    expect(query.eq).toHaveBeenCalledWith('personal', true);
    expect(query.eq).toHaveBeenCalledWith('actor_membership.user_id', 'user-1');
  });

  it('withholds the tier when an admin-backed workspace read returns only other members', async () => {
    const workspaceQuery = createSingleWorkspaceQuery({
      id: workspaceOneId,
      actor_membership: [{ user_id: 'other-user' }],
    });
    const rpc = vi.fn();
    mockCreateAdminClient.mockResolvedValue({
      from: () => workspaceQuery,
      rpc,
    });

    expect(
      await getWorkspace(workspaceOneId, { user: { id: 'user-1' } })
    ).toMatchObject({
      id: workspaceOneId,
      joined: false,
      tier: null,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('denies membership when the actor embed is missing from a legacy row', async () => {
    const query = createSingleWorkspaceQuery({
      id: workspaceOneId,
      workspace_members: [{ user_id: 'user-1' }],
    });
    const rpc = vi.fn();
    mockCreateAdminClient.mockResolvedValue({ from: () => query, rpc });

    const workspace = await getWorkspace(workspaceOneId, {
      user: { id: 'user-1' },
    });

    expect(workspace).toMatchObject({
      id: workspaceOneId,
      joined: false,
      tier: null,
    });
    expect(workspace).not.toHaveProperty('workspace_members');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('hydrates effective tiers only for the current member workspace list', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(tierFixtureTime);
      const { client, requests } = createWorkspaceTierFixture();
      const workspacesQuery = createWorkspacesQuery(
        tierCases.map(([id]) => ({
          id,
          workspace_members: [{ user_id: 'user-1' }],
        }))
      );
      mockCreateClient.mockResolvedValue(
        createUserClient({ userId: 'user-1', workspacesQuery })
      );
      mockCreateAdminClient.mockResolvedValue(client);

      const workspaces = await getWorkspaces();

      expect(workspaces?.map(({ id, tier }) => [id, tier])).toEqual(tierCases);
      expect(workspacesQuery.eq).toHaveBeenCalledWith(
        'workspace_members.user_id',
        'user-1'
      );
      expect(requests).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves workspace handles through direct lookup', async () => {
    const workspaceQuery = createSingleWorkspaceQuery({
      id: workspaceOneId,
      name: 'Workspace Handle Match',
      personal: false,
      actor_membership: [{ user_id: 'user-1' }],
    });

    mockCreateClient.mockResolvedValue(
      createUserClient({
        userId: 'user-1',
        workspaceQuery,
      })
    );
    mockCreateAdminClient.mockResolvedValue({
      rpc: vi.fn().mockResolvedValue({ data: 'FREE', error: null }),
    });

    const workspace = await getWorkspace('traffic-advice');

    expect(workspace?.id).toBe(workspaceOneId);
    expect(workspaceQuery.eq).toHaveBeenCalledWith('handle', 'traffic-advice');
  });

  it('looks up fixture-style Postgres UUIDs by workspace id', async () => {
    const fixtureWorkspaceId = '00000000-0000-0000-0000-000000000003';
    const workspaceQuery = createSingleWorkspaceQuery({
      id: fixtureWorkspaceId,
      name: 'Fixture Workspace',
      personal: false,
      actor_membership: [{ user_id: 'user-1' }],
    });

    mockCreateClient.mockResolvedValue(
      createUserClient({
        userId: 'user-1',
        workspaceQuery,
      })
    );
    mockCreateAdminClient.mockResolvedValue({
      rpc: vi.fn().mockResolvedValue({ data: 'FREE', error: null }),
    });

    const workspace = await getWorkspace(fixtureWorkspaceId);

    expect(workspace?.id).toBe(fixtureWorkspaceId);
    expect(workspaceQuery.eq).toHaveBeenCalledWith('id', fixtureWorkspaceId);
    expect(workspaceQuery.eq).not.toHaveBeenCalledWith(
      'handle',
      fixtureWorkspaceId
    );
  });

  it('returns null without querying when the workspace id is malformed', async () => {
    const fromMock = vi.fn();
    const getUserMock = vi.fn();

    mockCreateClient.mockResolvedValue({
      auth: { getUser: getUserMock },
      from: fromMock,
    });

    const workspace = await getWorkspace('.well-known');

    expect(workspace).toBeNull();
    expect(getUserMock).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
  });
});

describe('normalizeWorkspaceId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps root workspace UUID unchanged without resolving personal workspace', async () => {
    const rootWorkspaceId = '00000000-0000-0000-0000-000000000000';
    const fromMock = vi.fn();
    const getUserMock = vi.fn();

    mockCreateClient.mockResolvedValue({
      auth: { getUser: getUserMock },
      from: fromMock,
    });

    const resolved = await normalizeWorkspaceId(rootWorkspaceId);

    expect(resolved).toBe(rootWorkspaceId);
    expect(getUserMock).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('keeps fixture-style Postgres UUIDs unchanged without handle lookup', async () => {
    const fixtureWorkspaceId = '00000000-0000-0000-0000-000000000003';
    const fromMock = vi.fn();
    const getUserMock = vi.fn();

    mockCreateClient.mockResolvedValue({
      auth: { getUser: getUserMock },
      from: fromMock,
    });

    const resolved = await normalizeWorkspaceId(fixtureWorkspaceId);

    expect(resolved).toBe(fixtureWorkspaceId);
    expect(getUserMock).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('maps internal slug to root workspace UUID without personal workspace lookup', async () => {
    const rootWorkspaceId = '00000000-0000-0000-0000-000000000000';
    const fromMock = vi.fn();
    const getUserMock = vi.fn();

    mockCreateClient.mockResolvedValue({
      auth: { getUser: getUserMock },
      from: fromMock,
    });

    const resolved = await normalizeWorkspaceId('internal');

    expect(resolved).toBe(rootWorkspaceId);
    expect(getUserMock).not.toHaveBeenCalled();
    expect(fromMock).not.toHaveBeenCalled();
  });

  it('resolves personal slug to the authenticated user personal workspace', async () => {
    const query = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };

    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.maybeSingle.mockResolvedValue({
      data: { id: 'personal-ws-id' },
      error: null,
    });

    const getUserMock = vi.fn().mockResolvedValue({
      data: { user: { id: 'user-1' } },
    });
    const fromMock = vi.fn((table: string) => {
      if (table !== 'workspaces') {
        throw new Error(`Unexpected table lookup: ${table}`);
      }
      return query;
    });

    mockCreateClient.mockResolvedValue({
      auth: { getUser: getUserMock },
      from: fromMock,
    });

    const resolved = await normalizeWorkspaceId('personal');

    expect(resolved).toBe('personal-ws-id');
    expect(getUserMock).toHaveBeenCalledTimes(1);
    expect(fromMock).toHaveBeenCalledWith('workspaces');
    expect(query.select).toHaveBeenCalledWith(
      'id, workspace_members!inner(user_id, type)'
    );
    expect(query.eq).toHaveBeenCalledWith('personal', true);
    expect(query.eq).toHaveBeenCalledWith(
      'workspace_members.user_id',
      'user-1'
    );
    expect(query.eq).toHaveBeenCalledWith('workspace_members.type', 'MEMBER');
  });

  it('uses a typed error when personal workspace authentication is missing', async () => {
    mockCreateClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    });

    await expect(normalizeWorkspaceId('personal')).rejects.toBeInstanceOf(
      WorkspaceAuthError
    );
  });

  it.each([
    [new Error('database unavailable'), WorkspaceResolutionError],
    [null, WorkspaceNotFoundError],
  ])('distinguishes personal lookup failures', async (error, ErrorType) => {
    const query = {
      eq: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error }),
      select: vi.fn(),
    };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    mockCreateClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1' } },
        }),
      },
      from: vi.fn(() => query),
    });

    await expect(normalizeWorkspaceId('personal')).rejects.toBeInstanceOf(
      ErrorType
    );
  });

  it('still resolves an existing media handle for a workspace member', async () => {
    const eq = vi.fn().mockReturnThis();
    const query = {
      select: vi.fn().mockReturnThis(),
      eq,
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: '33333333-3333-4333-8333-333333333333' },
        error: null,
      }),
    };
    mockCreateClient.mockResolvedValue({ from: () => query });

    await expect(normalizeWorkspaceId('media')).resolves.toBe(
      '33333333-3333-4333-8333-333333333333'
    );
    expect(eq).toHaveBeenCalledWith('handle', 'media');
  });

  it('resolves handle via admin fallback when request-scoped lookup cannot see workspace', async () => {
    const requestScopedQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    requestScopedQuery.select.mockReturnValue(requestScopedQuery);
    requestScopedQuery.eq.mockReturnValue(requestScopedQuery);
    requestScopedQuery.maybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });

    const adminQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      maybeSingle: vi.fn(),
    };
    adminQuery.select.mockReturnValue(adminQuery);
    adminQuery.eq.mockReturnValue(adminQuery);
    adminQuery.maybeSingle.mockResolvedValue({
      data: { id: '33333333-3333-4333-8333-333333333333' },
      error: null,
    });

    mockCreateClient.mockResolvedValue({
      auth: { getUser: vi.fn() },
      from: vi.fn((table: string) => {
        if (table !== 'workspaces') {
          throw new Error(`Unexpected table lookup: ${table}`);
        }
        return requestScopedQuery;
      }),
    });

    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn((table: string) => {
        if (table !== 'workspaces') {
          throw new Error(`Unexpected admin table lookup: ${table}`);
        }
        return adminQuery;
      }),
    });

    const resolved = await normalizeWorkspaceId('triple-sss');

    expect(resolved).toBe('33333333-3333-4333-8333-333333333333');
    expect(requestScopedQuery.eq).toHaveBeenCalledWith('handle', 'triple-sss');
    expect(adminQuery.eq).toHaveBeenCalledWith('handle', 'triple-sss');
  });
});

function createUserClient({
  userId,
  workspaceQuery,
  workspacesQuery,
}: {
  userId: string;
  workspaceQuery?: ReturnType<typeof createSingleWorkspaceQuery>;
  workspacesQuery?: ReturnType<typeof createWorkspacesQuery>;
}) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: userId, email: 'user@example.com' } },
      }),
    },
    from: vi.fn((table: string) => {
      if (table !== 'workspaces') {
        throw new Error(`Unexpected table lookup: ${table}`);
      }

      if (workspaceQuery) return workspaceQuery;
      if (workspacesQuery) return workspacesQuery;

      throw new Error('Missing workspace query mock');
    }),
  };
}

function createSingleWorkspaceQuery(data: Record<string, unknown>) {
  const query = {
    select: vi.fn(),
    limit: vi.fn().mockReturnThis(),
    eq: vi.fn(),
    single: vi.fn(),
  };

  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.single.mockResolvedValue({ data, error: null });

  return query;
}

function createWorkspacesQuery(data: Array<Record<string, unknown>>) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
  };

  query.select.mockReturnValue(query);
  query.eq.mockResolvedValue({ data, error: null });

  return query;
}
