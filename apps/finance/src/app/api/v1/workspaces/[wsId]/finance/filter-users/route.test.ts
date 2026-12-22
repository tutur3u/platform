import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  auth: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
  invoicesEnabled: vi.fn(),
}));
vi.mock('@tuturuuu/apis/finance/request-access', () => ({
  getFinanceRouteContext: mocks.access,
}));
vi.mock('@tuturuuu/finance-core/route-auth', () => ({
  resolveFinanceRouteAuthContext: mocks.auth,
}));
vi.mock('@/lib/invoice-route-access', () => ({
  readFinanceInvoicesEnabled: mocks.invoicesEnabled,
  financeInvoicesDisabledResponse: () =>
    Response.json({ code: 'FINANCE_INVOICES_DISABLED' }, { status: 404 }),
}));

import { GET } from './route';

const legacy = {
  id: 'legacy',
  display_name: null,
  full_name: null,
  email: null,
  avatar_url: null,
};
const platform = {
  id: 'platform',
  display_name: 'Current profile name',
  avatar_url: null,
  user_private_details: null,
};
const request = () =>
  GET(
    new Request(
      'http://localhost/api/v1/workspaces/ws/finance/filter-users?type=invoice_creators'
    ),
    { params: Promise.resolve({ wsId: 'alias' }) }
  );

function rows(data: unknown[]) {
  mocks.range.mockResolvedValue({ data, error: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({});
  mocks.access.mockResolvedValue({
    context: {
      normalizedWsId: 'workspace',
      permissions: { withoutPermission: () => false },
      sbAdmin: { from: mocks.from },
    },
  });
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockReturnValue({ order: mocks.order });
  mocks.order.mockReturnValue({ range: mocks.range });
  mocks.range.mockResolvedValue({ data: [], error: null });
  mocks.invoicesEnabled.mockResolvedValue(true);
});

describe('invoice creator options', () => {
  it('answers 404 without reading invoices when the Invoices module is off', async () => {
    mocks.invoicesEnabled.mockResolvedValue(false);
    const response = await request();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      code: 'FINANCE_INVOICES_DISABLED',
    });
    expect(mocks.invoicesEnabled).toHaveBeenCalledWith(
      { from: mocks.from },
      'workspace'
    );
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('requires invoice access even when transaction access is granted', async () => {
    mocks.access.mockResolvedValue({
      context: {
        permissions: {
          withoutPermission: (permission: string) =>
            permission === 'view_invoices',
        },
        sbAdmin: { from: mocks.from },
      },
    });
    const response = await request();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: 'Unauthorized' });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each([
    [
      'renamed linked creator',
      legacy,
      platform,
      'legacy',
      'Current profile name',
    ],
    [
      'platform-only creator',
      null,
      platform,
      'platform',
      'Current profile name',
    ],
    [
      'legacy full-name fallback',
      { ...legacy, full_name: 'Legacy name' },
      null,
      'legacy',
      'Legacy name',
    ],
    ['missing name', legacy, null, 'legacy', null],
  ])(
    'resolves %s like the invoice table',
    async (_case, legacyCreator, platformCreator, id, name) => {
      const data = [
        {
          creator_id: legacyCreator?.id ?? null,
          platform_creator_id: platformCreator?.id ?? null,
          legacy_creator: legacyCreator,
          platform_creator: platformCreator,
        },
      ];
      rows(data);
      const response = await request();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        users: [{ id, display_name: name }],
      });
      expect(mocks.from).toHaveBeenCalledWith('finance_invoices');
      expect(mocks.eq).toHaveBeenCalledWith('ws_id', 'workspace');
    }
  );

  it('deduplicates creators across pages without returning private profile fields', async () => {
    const invoice = {
      creator_id: legacy.id,
      platform_creator_id: platform.id,
      legacy_creator: legacy,
      platform_creator: platform,
    };
    mocks.range
      .mockResolvedValueOnce({
        data: Array.from({ length: 1000 }, () => invoice),
        error: null,
      })
      .mockResolvedValueOnce({
        data: [invoice, { ...invoice, creator_id: 'second' }],
        error: null,
      });
    expect(await (await request()).json()).toEqual({
      users: [
        { id: 'legacy', display_name: 'Current profile name' },
        { id: 'second', display_name: 'Current profile name' },
      ],
    });
    expect(mocks.range.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it('returns an error rather than partial options when a page fails', async () => {
    mocks.range.mockResolvedValue({
      data: null,
      error: { message: 'unavailable' },
    });
    expect((await request()).status).toBe(500);
  });

  it('does not query when access is denied', async () => {
    mocks.access.mockResolvedValue({
      response: new Response(null, { status: 401 }),
    });
    expect((await request()).status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('retains the existing permission gate', async () => {
    mocks.access.mockResolvedValue({
      context: { permissions: { withoutPermission: () => true } },
    });
    expect((await request()).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});

describe('customer options', () => {
  const contact = {
    id: 'contact',
    full_name: 'Synthetic Person',
    display_name: 'Synthetic',
    email: 'person@example.invalid',
    avatar_url: 'https://example.invalid/avatar.png',
  };
  const sessionFrom = vi.fn();
  const list = () =>
    GET(
      new Request(
        'http://localhost/api/v1/workspaces/ws/finance/filter-users?type=all'
      ),
      { params: Promise.resolve({ wsId: 'alias' }) }
    );
  const grant = (...granted: string[]) =>
    mocks.access.mockResolvedValue({
      context: {
        normalizedWsId: 'workspace',
        permissions: {
          withoutPermission: (permission: string) =>
            !granted.includes(permission),
        },
        sbAdmin: { from: mocks.from },
        supabase: { from: sessionFrom },
      },
    });

  beforeEach(() => {
    mocks.order.mockResolvedValue({ data: [contact], error: null });
  });

  it('returns names and pictures without email to people who view transactions', async () => {
    grant('view_transactions');
    const response = await list();
    expect(response.status).toBe(200);
    const { email: _email, ...visible } = contact;
    expect(await response.json()).toEqual({ users: [visible] });
    expect(mocks.from).toHaveBeenCalledWith('workspace_users');
    expect(mocks.eq).toHaveBeenCalledWith('ws_id', 'workspace');
    expect(sessionFrom).not.toHaveBeenCalled();
  });

  it('adds email with the private contact permission', async () => {
    grant('view_transactions', 'view_users_private_info');
    expect(await (await list()).json()).toEqual({ users: [contact] });
  });

  it('leaves out names that repeat the email without that permission', async () => {
    const unnamed = {
      ...contact,
      full_name: null,
      display_name: 'Person@example.invalid',
    };
    mocks.order.mockResolvedValue({ data: [unnamed], error: null });
    grant('view_transactions');
    const { email: _email, ...visible } = { ...unnamed, display_name: null };
    expect(await (await list()).json()).toEqual({ users: [visible] });
    grant('view_transactions', 'view_users_private_info');
    expect(await (await list()).json()).toEqual({ users: [unnamed] });
  });

  it('applies the same rule to transaction creators', async () => {
    const creators = [
      { id: 'a', display_name: contact.email, full_name: 'Full Name' },
      { id: 'b', display_name: contact.email, full_name: null },
      { id: 'c', display_name: 'Named', full_name: null },
    ].map((creator) => ({ ...creator, email: contact.email }));
    mocks.eq.mockResolvedValue({ data: creators, error: null });
    const names = async () => {
      const response = await GET(
        new Request(
          'http://localhost/api/v1/workspaces/ws/finance/filter-users?type=transaction_creators'
        ),
        { params: Promise.resolve({ wsId: 'alias' }) }
      );
      return (await response.json()).users;
    };
    grant('view_transactions');
    expect(await names()).toEqual([
      { id: 'a', display_name: 'Full Name' },
      { id: 'b', display_name: null },
      { id: 'c', display_name: 'Named' },
    ]);
    grant('view_transactions', 'view_users_private_info');
    expect(await names()).toEqual([
      { id: 'a', display_name: contact.email },
      { id: 'b', display_name: contact.email },
      { id: 'c', display_name: 'Named' },
    ]);
  });

  it('refuses people who cannot view transactions before any read', async () => {
    grant('view_users_private_info');
    expect((await list()).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it.each([
    [
      'contact',
      {
        creator_id: 'legacy',
        legacy_creator: { ...legacy, email: contact.email },
      },
    ],
    [
      'email-named contact',
      {
        creator_id: 'legacy',
        legacy_creator: {
          ...legacy,
          display_name: contact.email,
          email: contact.email,
        },
      },
    ],
    [
      'account',
      {
        platform_creator_id: 'platform',
        platform_creator: {
          ...platform,
          display_name: null,
          user_private_details: { full_name: null, email: contact.email },
        },
      },
    ],
  ])(
    'names an unnamed %s creator by email only with the private contact permission',
    async (_case, creator) => {
      mocks.order.mockReturnValue({ range: mocks.range });
      rows([
        {
          creator_id: null,
          platform_creator_id: null,
          legacy_creator: null,
          platform_creator: null,
          ...creator,
        },
      ]);
      const name = async () =>
        (await (await request()).json()).users[0].display_name;
      grant('view_transactions', 'view_invoices');
      expect(await name()).toBeNull();
      grant('view_transactions', 'view_invoices', 'view_users_private_info');
      expect(await name()).toBe(contact.email);
    }
  );
});
