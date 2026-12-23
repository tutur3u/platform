import { describe, expect, it } from 'vitest';
import {
  hideWalletBalances,
  listHiddenBalanceWallets,
} from './hidden-balances';

const permissions = (granted: boolean) => ({
  withoutPermission: () => !granted,
});

/** Like PostgREST, answers a read with a limited number of rows. */
function client(transactions: string[], pageSize: number) {
  const reads: string[][] = [];
  const sbAdmin = {
    from: () => {
      let rows = transactions;
      const query = {
        eq: () => query,
        in: (_column: string, ids: string[]) => {
          reads.push(ids);
          rows = rows.filter((id) => ids.includes(id));
          return query;
        },
        limit: async () => ({
          data: rows.slice(0, pageSize).map((wallet_id) => ({ wallet_id })),
          error: null,
        }),
        select: () => query,
      };
      return query;
    },
  };
  return { reads, sbAdmin };
}

describe('hidden wallet balances', () => {
  it('finds a wallet that another one pushes out of the first read', async () => {
    const { sbAdmin } = client(['a', 'a', 'a', 'b'], 2);

    const hidden = await listHiddenBalanceWallets(
      { permissions: permissions(false), sbAdmin },
      ['a', 'B', 'c']
    );

    expect([...hidden].sort()).toEqual(['a', 'b']);
  });

  it('reads nothing for a member who may see confidential amounts', async () => {
    const { reads, sbAdmin } = client(['a'], 10);
    const wallets = [{ balance: 5, id: 'a' }];

    expect(
      await hideWalletBalances(
        { permissions: permissions(true), sbAdmin },
        wallets
      )
    ).toEqual(wallets);
    expect(reads).toEqual([]);
  });

  it('hides the balance without known permissions', async () => {
    const { sbAdmin } = client(['a'], 10);

    expect(
      await hideWalletBalances({ permissions: undefined, sbAdmin }, [
        { balance: 5, id: 'a', name: 'Cash' },
        { balance: 6, id: 'b', name: 'Bank' },
        { balance: 7, name: 'No ID' },
      ])
    ).toEqual([
      { balance: null, id: 'a', is_balance_hidden: true, name: 'Cash' },
      { balance: 6, id: 'b', name: 'Bank' },
      { balance: null, is_balance_hidden: true, name: 'No ID' },
    ]);
  });

  it('throws when it cannot tell', async () => {
    const query = {
      eq: () => query,
      in: () => query,
      limit: async () => ({ data: null, error: new Error('failed') }),
      select: () => query,
    };

    await expect(
      hideWalletBalances(
        { permissions: permissions(false), sbAdmin: { from: () => query } },
        [{ balance: 5, id: 'a' }]
      )
    ).rejects.toThrow('failed');
  });
});
