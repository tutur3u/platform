import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  accessDenied: vi.fn(() => null),
  financePage: vi.fn(() => null),
  getFinanceInvoicesState: vi.fn(async () => 'off'),
  getFinanceWorkspaceContext: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));

vi.mock('@tuturuuu/ui/finance/finance-page', () => ({
  default: mocks.financePage,
}));
vi.mock('@/components/finance-access-denied', () => ({
  FinanceAccessDenied: mocks.accessDenied,
}));
vi.mock('@/lib/invoices-state', () => ({
  getFinanceInvoicesState: mocks.getFinanceInvoicesState,
}));
vi.mock('@/lib/workspace', () => ({
  getFinanceWorkspaceContext: mocks.getFinanceWorkspaceContext,
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('next/server', () => ({ connection: vi.fn() }));

import WorkspaceFinancePage from './page';

function contextWith(permissions: string[]) {
  return {
    currency: 'USD',
    permissions: {
      containsPermission: (permission: string) =>
        permissions.includes(permission),
    },
    timezone: 'UTC',
    user: { displayName: 'Member', id: 'user-1' },
    wsId: 'workspace-1',
  };
}

function render() {
  return WorkspaceFinancePage({
    params: Promise.resolve({ wsId: 'workspace-1' }),
    searchParams: Promise.resolve({}),
  });
}

describe('Finance overview access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('names the missing permission to a member without finance stats', async () => {
    const context = contextWith(['view_transactions']);
    mocks.getFinanceWorkspaceContext.mockResolvedValue(context);

    const page = await render();

    expect(page.type).toBe(mocks.accessDenied);
    expect(page.props).toEqual({
      missingPermissions: ['view_finance_stats'],
      user: context.user,
    });
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('renders the overview with finance stats access', async () => {
    mocks.getFinanceWorkspaceContext.mockResolvedValue(
      contextWith(['view_finance_stats'])
    );

    const page = await render();

    expect(page.type).toBe(mocks.financePage);
    expect(page.props.wsId).toBe('workspace-1');
  });

  it('keeps an unknown workspace a not-found page', async () => {
    mocks.getFinanceWorkspaceContext.mockResolvedValue(null);

    await expect(render()).rejects.toThrow('not-found');
  });
});
