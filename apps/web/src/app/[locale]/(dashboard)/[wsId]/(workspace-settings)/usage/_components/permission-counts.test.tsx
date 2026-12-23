import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  granted: [] as string[],
  reads: [] as [string, string, unknown][],
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => {
    throw new Error('these counts must not run as the member');
  },
  createAdminClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: async (column: string, value: unknown) => {
          state.reads.push([table, column, value]);
          return { count: 7 };
        },
      }),
    }),
  }),
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (permission: string) =>
      state.granted.includes(permission),
  }),
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  getWorkspaceStorageOverview: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  listWorkspaceTaskBoards: vi.fn(),
  withForwardedInternalApiAuth: vi.fn(),
}));
vi.mock('@/lib/datasets/page-access', () => ({}));
vi.mock('@/components/cards/StatisticCard', () => ({ default: () => null }));
vi.mock('next/headers', () => ({ headers: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: vi.fn() }));

import {
  AICronJobsStats,
  InvoicesUsageStats,
  WorkspaceMembersStats,
} from './stats';

describe('contact, invoice and scheduled job counts', () => {
  beforeEach(() => {
    state.granted = [];
    state.reads = [];
  });

  it('hides the counts without a permission', async () => {
    expect((await WorkspaceMembersStats({ wsId: 'ws-1' })).props.value).toBe(
      '***'
    );
    expect((await InvoicesUsageStats({ wsId: 'ws-1' })).props.value).toBe(
      '***'
    );
    expect((await AICronJobsStats({ wsId: 'ws-1' })).props.value).toBe('***');
    expect(state.reads).toEqual([]);
  });

  it.each([
    [WorkspaceMembersStats, 'manage_workspace_members', 'workspace_users'],
    [InvoicesUsageStats, 'manage_finance', 'finance_invoices'],
    [InvoicesUsageStats, 'view_invoices', 'finance_invoices'],
    [AICronJobsStats, 'ai_lab', 'workspace_cron_jobs'],
  ] as const)(
    'counts one workspace with %o and %s',
    async (Stat, permission, table) => {
      state.granted = [permission];
      expect((await Stat({ wsId: 'ws-1' })).props.value).toBe(7);
      expect(state.reads).toEqual([[table, 'ws_id', 'ws-1']]);
    }
  );
});
