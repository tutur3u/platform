import { vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const verifyWorkspaceSingle = vi.fn();
  const confidentialSingle = vi.fn();
  const linkedTransactionMaybeSingle = vi.fn();
  const inventorySourceMaybeSingle = vi.fn();
  const walletMaybeSingle = vi.fn();
  const tagValidationEq = vi.fn();
  const tagValidationIn = vi.fn(() => ({
    eq: tagValidationEq,
  }));
  const transactionTagsEq = vi.fn();
  const transactionTagsIn = vi.fn();
  const walletTransactionsSelect = vi.fn((_query: string) => ({
    eq: vi.fn(() => ({
      single: confidentialSingle,
      maybeSingle: linkedTransactionMaybeSingle,
    })),
  }));
  const deleteChecked = vi.fn();
  const deleteIn = vi.fn();
  const deleteRowsIn = vi.fn();
  const transferLinks = vi.fn();
  const updateEq = vi.fn();
  const update = vi.fn(() => ({ eq: updateEq }));
  const transferLimit = vi.fn();
  const tagDeleteEq = vi.fn();
  const tagInsert = vi.fn();
  const getPermissions = vi.fn();
  const getUser = vi.fn();
  const transactionRpc = vi.fn();

  const sessionSupabase = {
    auth: {
      getUser,
    },
    from: vi.fn(),
    rpc: transactionRpc,
  };

  const privateSupabase = {
    rpc: deleteChecked,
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

      if (table === 'inventory_finance_entries') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: inventorySourceMaybeSingle,
              })),
            })),
          })),
        };
      }

      if (table === 'wallet_transaction_tags') {
        throw new Error(`Unexpected private table: ${table}`);
      }

      throw new Error(`Unexpected private table: ${table}`);
    }),
    rpc: vi.fn(async (fn: string) => {
      if (fn === 'lookup_finance_instrument_transaction_link') {
        return { data: null, error: null };
      }
      throw new Error(`Unexpected private rpc: ${fn}`);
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
      if (table === 'wallet_transaction_tags') {
        return {
          select: vi.fn(() => ({
            in: transactionTagsIn,
          })),
          delete: vi.fn(() => ({
            eq: tagDeleteEq,
          })),
          insert: tagInsert,
        };
      }

      if (table === 'transaction_tags') {
        return {
          select: vi.fn(() => ({
            in: tagValidationIn,
          })),
        };
      }

      if (table === 'workspace_wallet_transfers') {
        return {
          select: (query: string) => ({
            or: () =>
              query.includes('to_transaction_id')
                ? transferLinks()
                : { limit: transferLimit },
          }),
        };
      }

      if (table !== 'wallet_transactions') {
        throw new Error(`Unexpected admin table: ${table}`);
      }

      return {
        select: vi.fn((query: string) => {
          if (query === 'id, wallet_id') {
            return {
              eq: vi.fn(() => ({
                maybeSingle: linkedTransactionMaybeSingle,
                single: verifyWorkspaceSingle,
              })),
            };
          }

          if (query.startsWith('id, is_amount')) return { in: deleteRowsIn };

          return walletTransactionsSelect(query);
        }),
        delete: vi.fn(() => ({
          in: deleteIn,
        })),
        update,
      };
    }),
  };

  transactionTagsIn.mockImplementation(() => ({
    eq: transactionTagsEq,
  }));

  return {
    adminSupabase,
    confidentialSingle,
    deleteChecked,
    deleteIn,
    deleteRowsIn,
    getPermissions,
    getUser,
    linkedTransactionMaybeSingle,
    inventorySourceMaybeSingle,
    sessionSupabase,
    tagDeleteEq,
    tagInsert,
    tagValidationEq,
    tagValidationIn,
    transactionRpc,
    transactionTagsEq,
    transactionTagsIn,
    transferLimit,
    transferLinks,
    update,
    updateEq,
    verifyWorkspaceSingle,
    walletTransactionsSelect,
    walletMaybeSingle,
  };
});

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(() => Promise.resolve(mocks.adminSupabase)),
  createClient: vi.fn(() => Promise.resolve(mocks.sessionSupabase)),
}));

// Role whitelist enforcement is covered by finance-write-boundaries.test.ts.
vi.mock('../../workspace-references', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workspace-references')>()),
  validateFinanceWalletWriteAccess: vi.fn().mockResolvedValue(null),
}));

// The invoice check is covered by delete-rules.test.ts.
vi.mock('@tuturuuu/utils/finance/safe-delete', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/finance/safe-delete')
  >()),
  checkPaymentInvoices: vi.fn().mockResolvedValue(null),
}));

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: (...args: Parameters<typeof mocks.getPermissions>) =>
    mocks.getPermissions(...args),
  verifyWorkspaceMembershipType: vi.fn(() =>
    Promise.resolve({ ok: true, membershipType: 'MEMBER' as const })
  ),
}));

export { mocks };
