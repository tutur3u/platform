import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authorizeMock, createAdminClientMock } = vi.hoisted(() => ({
  authorizeMock: vi.fn(),
  createAdminClientMock: vi.fn(),
}));

vi.mock('@tuturuuu/inventory-core/commerce/auth', () => ({
  authorizeInventoryWorkspace: authorizeMock,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: createAdminClientMock,
}));

const ADA = {
  display_name: 'Ada',
  email: 'ada@example.com',
  full_name: 'Ada Lovelace',
  id: 'person-1',
};

function createClient({ ownId = null as string | null, person = ADA } = {}) {
  const result = { data: [person], error: null };
  const link = {
    eq: vi.fn((): unknown => link),
    maybeSingle: vi.fn(async () => ({
      data: ownId ? { virtual_user_id: ownId } : null,
    })),
    select: vi.fn((): unknown => link),
  };
  const query = {
    eq: vi.fn(() => query),
    limit: vi.fn(() => query),
    or: vi.fn(async () => result),
    order: vi.fn(() => query),
    select: vi.fn(() => query),
  };
  return {
    from: vi.fn((table: string) =>
      table === 'workspace_user_linked_users' ? link : query
    ),
    link,
    query,
  };
}

function authorize(...allowed: string[]) {
  authorizeMock.mockResolvedValue({
    ok: true,
    value: {
      permissions: {
        containsPermission: (permission: string) =>
          allowed.includes(permission),
      },
      userId: 'viewer',
      wsId: 'workspace-1',
    },
  });
}

async function search() {
  const { GET } = await import('./route');
  return GET(new Request('http://localhost/beneficiaries?q=Ada&limit=10'), {
    params: Promise.resolve({ wsId: 'personal' }),
  });
}

describe('stock beneficiaries route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authorize('update_stock_quantity', 'view_users_private_info');
  });

  it('searches active workspace people without exposing unrelated fields', async () => {
    const client = createClient();
    createAdminClientMock.mockResolvedValue(client);

    const response = await search();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: [
        {
          email: 'ada@example.com',
          id: 'person-1',
          name: 'Ada Lovelace',
        },
      ],
    });
    expect(client.query.eq).toHaveBeenCalledWith('ws_id', 'workspace-1');
    expect(client.query.eq).toHaveBeenCalledWith('archived', false);
    expect(client.query.limit).toHaveBeenCalledWith(10);
    expect(client.query.or).toHaveBeenCalledWith(
      'display_name.ilike.%Ada%,full_name.ilike.%Ada%,email.ilike.%Ada%'
    );
  });

  it('leaves the email out without contact details', async () => {
    authorize('update_stock_quantity');
    const client = createClient();
    createAdminClientMock.mockResolvedValue(client);

    await expect((await search()).json()).resolves.toEqual({
      data: [
        { email: null, id: 'person-1', name: 'Ada Lovelace', nickname: 'Ada' },
      ],
    });
    expect(client.query.or).toHaveBeenCalledWith(
      'display_name.ilike.%Ada%,full_name.ilike.%Ada%,email.ilike.%Ada%'
    );
  });

  it('leaves out a name that is an email address', async () => {
    authorize('update_stock_quantity');
    createAdminClientMock.mockResolvedValue(
      createClient({
        person: { ...ADA, display_name: ADA.email, full_name: ADA.email },
      })
    );

    await expect((await search()).json()).resolves.toEqual({
      data: [{ email: null, id: 'person-1', name: null, nickname: null }],
    });
  });

  it('returns the email of the viewer in their own row', async () => {
    authorize('update_stock_quantity');
    const client = createClient({ ownId: 'person-1' });
    createAdminClientMock.mockResolvedValue(client);

    await expect((await search()).json()).resolves.toEqual({
      data: [{ email: ADA.email, id: 'person-1', name: 'Ada Lovelace' }],
    });
    expect(client.link.eq.mock.calls).toEqual([
      ['ws_id', 'workspace-1'],
      ['platform_user_id', 'viewer'],
    ]);
  });

  it('requires stock-adjust permission', async () => {
    authorizeMock.mockResolvedValue({
      ok: true,
      value: {
        permissions: { containsPermission: vi.fn(() => false) },
        wsId: 'workspace-1',
      },
    });

    const { GET } = await import('./route');
    const response = await GET(new Request('http://localhost/beneficiaries'), {
      params: Promise.resolve({ wsId: 'personal' }),
    });

    expect(response.status).toBe(403);
    expect(createAdminClientMock).not.toHaveBeenCalled();
  });
});
