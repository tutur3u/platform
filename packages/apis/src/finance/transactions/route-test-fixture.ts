import { vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const getPermissions = vi.fn();
  const getWorkspaceConfig = vi.fn();
  const getUser = vi.fn();
  const linkedUserMaybeSingle = vi.fn();
  const walletMaybeSingle = vi.fn();
  const transactionInsert = vi.fn();
  const transactionSingle = vi.fn();
  const tagInsert = vi.fn();
  const transactionRpc = vi.fn();
  const adminRpc = vi.fn();
  const tagValidationEq = vi.fn();
  const tagValidationIn = vi.fn(() => ({
    eq: tagValidationEq,
  }));
  const transactionTagsEq = vi.fn();
  const transactionTagsIn = vi.fn();

  const sessionSupabase = {
    auth: {
      getUser,
    },
    from: vi.fn((table: string) => {
      if (table === 'workspace_user_linked_users') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: linkedUserMaybeSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'workspace_members') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(),
              })),
            })),
          })),
        };
      }

      throw new Error(`Unexpected session table: ${table}`);
    }),
    rpc: transactionRpc,
  };

  const privateSupabase = {
    from: vi.fn((table: string) => {
      if (table === 'workspace_wallets') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: walletMaybeSingle,
              })),
            })),
          })),
        };
      }

      throw new Error(`Unexpected private table: ${table}`);
    }),
  };

  const adminSupabase = {
    schema: vi.fn((schema: string) => {
      if (schema !== 'private') {
        throw new Error(`Unexpected admin schema: ${schema}`);
      }

      return privateSupabase;
    }),
    from: vi.fn((table: string) => {
      if (table === 'wallet_transactions') {
        return {
          insert: transactionInsert,
        };
      }

      if (table === 'wallet_transaction_tags') {
        return {
          insert: tagInsert,
          select: vi.fn(() => ({
            in: transactionTagsIn,
          })),
        };
      }

      if (table === 'transaction_tags') {
        return {
          select: vi.fn(() => ({
            in: tagValidationIn,
          })),
        };
      }

      throw new Error(`Unexpected admin table: ${table}`);
    }),
    rpc: adminRpc,
  };

  transactionTagsIn.mockImplementation(() => ({
    eq: transactionTagsEq,
  }));

  transactionInsert.mockImplementation(() => ({
    select: vi.fn(() => ({
      single: transactionSingle,
    })),
  }));

  return {
    adminSupabase,
    adminRpc,
    getPermissions,
    getWorkspaceConfig,
    linkedUserMaybeSingle,
    sessionSupabase,
    tagInsert,
    tagValidationEq,
    tagValidationIn,
    transactionInsert,
    transactionRpc,
    transactionTagsEq,
    transactionTagsIn,
    transactionSingle,
    walletMaybeSingle,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

vi.mock('../workspace-references', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../workspace-references')>()),
  validateFinanceWalletWriteAccess: vi.fn().mockResolvedValue(null),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  getWorkspaceConfig: mocks.getWorkspaceConfig,
  normalizeWorkspaceId: vi.fn((id: string) =>
    Promise.resolve(
      id === 'personal' ? '00000000-0000-0000-0000-000000000000' : id
    )
  ),
}));

export { mocks };
