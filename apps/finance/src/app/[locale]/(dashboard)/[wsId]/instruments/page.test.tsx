import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceWorkspaceContext: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  createAdminClient: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: mocks.notFound,
}));

vi.mock('next/server', () => ({
  connection: vi.fn(async () => undefined),
}));

vi.mock('@/lib/workspace', () => ({
  getFinanceWorkspaceContext: mocks.getFinanceWorkspaceContext,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));

vi.mock('@/components/instruments/instruments-workspace', () => ({
  InstrumentsWorkspace: () => null,
}));

describe('WorkspaceInstrumentsPage feature flag and access gate', () => {
  const prev = process.env.ENABLE_FINANCE_INSTRUMENTS;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAdminClient.mockResolvedValue({
      schema: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              is: () => ({
                order: async () => ({ data: [] }),
              }),
            }),
          }),
        }),
      }),
    });
  });

  afterEach(() => {
    if (prev === undefined) delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    else process.env.ENABLE_FINANCE_INSTRUMENTS = prev;
  });

  it('calls notFound() when ENABLE_FINANCE_INSTRUMENTS is off', async () => {
    delete process.env.ENABLE_FINANCE_INSTRUMENTS;
    const { default: Page } = await import('./page');
    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'ws-1' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });

  it('calls notFound() when user lacks view_transactions and manage_finance', async () => {
    process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
    mocks.getFinanceWorkspaceContext.mockResolvedValue({
      wsId: 'ws-1',
      currency: 'VND',
      permissions: { containsPermission: () => false },
    });
    const { default: Page } = await import('./page');
    await expect(
      Page({ params: Promise.resolve({ locale: 'en', wsId: 'ws-1' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders workspace when ENABLE_FINANCE_INSTRUMENTS is true and permission held', async () => {
    process.env.ENABLE_FINANCE_INSTRUMENTS = 'true';
    mocks.getFinanceWorkspaceContext.mockResolvedValue({
      wsId: 'ws-1',
      currency: 'VND',
      permissions: {
        containsPermission: (p: string) =>
          p === 'view_transactions' || p === 'manage_finance',
      },
    });
    const { default: Page } = await import('./page');
    const element = await Page({
      params: Promise.resolve({ locale: 'en', wsId: 'ws-1' }),
    });
    expect(element).toBeTruthy();
  });
});
