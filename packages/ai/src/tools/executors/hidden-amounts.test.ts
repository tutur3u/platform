import { beforeEach, describe, expect, it } from 'vitest';
import { createMeetWorkspaceTools } from '../../meetings/workspace-tools';
import type { MiraToolContext } from '../mira-tools';
import {
  executeGetTransaction,
  executeListTransactions,
  executeListWallets,
  executeUpdateWallet,
} from './finance';
import { executeGetSpendingSummary } from './finance-summary';

type Row = Record<string, unknown>;

const WS = 'workspace-1';
const SAFE = '11111111-1111-4111-8111-111111111111';
const TILL = '22222222-2222-4222-8222-222222222222';
const SEES_ALL = [
  'view_confidential_amount',
  'view_confidential_description',
  'view_confidential_category',
];

let granted: string[];
let failing: string | null;
let updates: Row[];
const rows: Record<string, Row[]> = {
  wallet_transactions: [
    {
      amount: -777,
      category_id: 'payroll',
      description: 'Bonus for Lan',
      id: 'secret',
      is_amount_confidential: true,
      is_category_confidential: true,
      is_description_confidential: true,
      wallet_id: SAFE,
    },
    {
      amount: 55,
      category_id: 'sales',
      description: 'Coffee',
      id: 'open',
      is_amount_confidential: false,
      is_category_confidential: false,
      is_description_confidential: false,
      wallet_id: TILL,
    },
  ],
  workspace_wallets: [
    { balance: 203, currency: 'USD', id: SAFE, name: 'Safe', ws_id: WS },
    { balance: 55, currency: 'USD', id: TILL, name: 'Till', ws_id: WS },
  ],
};

// Reads with full database access, as the assistant does.
function query(table: string) {
  let found = rows[table] ?? [];
  const result = () =>
    failing === table
      ? { data: null, error: { message: 'failed' } }
      : { data: found, error: null };
  const builder = {
    eq: (column: string, value: unknown) => {
      found = found.filter((row) => row[column] === value);
      return builder;
    },
    in: (column: string, values: unknown[]) => {
      found = found.filter((row) => values.includes(row[column]));
      return builder;
    },
    limit: () => builder,
    order: () => builder,
    select: () => builder,
    single: async () => ({ ...result(), data: found[0] ?? null }),
    update: (row: Row) => {
      updates.push(row);
      return builder;
    },
  };
  Object.defineProperty(builder, 'then', {
    value: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(result()).then(resolve),
  });
  return builder;
}

const client = {
  from: query,
  rpc: async (name: string) =>
    name === 'finance_report_currency'
      ? { data: 'USD', error: null }
      : { data: [{ net_total: 55 }], error: null },
  schema: () => client,
};
const ctx = {
  adminSupabase: client,
  authorizeWorkspaceTools: async (_wsId: string, permissions: string[]) =>
    permissions.every((permission) => granted.includes(permission)),
  supabase: client,
  userId: 'user-1',
  wsId: WS,
} as unknown as MiraToolContext;

const readEverything = async (context = ctx) => ({
  list: await executeListTransactions({}, context),
  one: await executeGetTransaction({ transactionId: 'secret' }, context),
  summary: await executeGetSpendingSummary({}, context),
  wallets: await executeListWallets({}, context),
});

beforeEach(() => {
  granted = [];
  failing = null;
  updates = [];
});

describe('assistant answers about confidential amounts', () => {
  it('are complete for a member who may see them', async () => {
    granted = SEES_ALL;

    const { list, one, summary, wallets } = await readEverything();

    expect(wallets).toMatchObject({
      count: 2,
      wallets: [{ balance: 203 }, { balance: 55 }],
    });
    expect(summary).toMatchObject({
      wallets: [{ balance: 203 }, { balance: 55 }],
    });
    const secret = {
      amount: -777,
      category_id: 'payroll',
      description: 'Bonus for Lan',
    };
    expect(list).toMatchObject({ count: 2, transactions: [secret, {}] });
    expect(one).toMatchObject({ transaction: secret });
    expect(JSON.stringify({ list, one, summary, wallets })).not.toContain(
      'hidden'
    );
  });

  it.each([
    ['without the permission', ctx],
    [
      'when it cannot be checked',
      { ...ctx, authorizeWorkspaceTools: undefined } as MiraToolContext,
    ],
  ])('hide them from a member %s', async (_, context) => {
    const everything = await readEverything(context);

    const hiddenWallet = { balance: null, id: SAFE, is_balance_hidden: true };
    const hiddenTransaction = {
      amount: null,
      category_id: null,
      description: null,
      hidden_fields: ['amount', 'description', 'category_id'],
      id: 'secret',
    };
    expect(everything).toMatchObject({
      list: {
        transactions: [hiddenTransaction, { amount: 55, category_id: 'sales' }],
      },
      one: { transaction: hiddenTransaction },
      summary: { net: 55, wallets: [hiddenWallet, { balance: 55 }] },
      wallets: { wallets: [hiddenWallet, { balance: 55 }] },
    });
    expect(JSON.stringify(everything)).not.toMatch(/203|777|Lan|payroll/u);
  });

  it('do not name a hidden category through the filter', async () => {
    const search = { categoryId: 'payroll' };
    expect(await executeListTransactions(search, ctx)).toMatchObject({
      count: 0,
    });

    granted = SEES_ALL;
    expect(await executeListTransactions(search, ctx)).toMatchObject({
      count: 1,
    });
  });

  it('hold no wallet when the hidden balances cannot be read', async () => {
    failing = 'wallet_transactions';

    const error = expect.stringContaining('hidden');
    expect(await executeListWallets({}, ctx)).toEqual({ error });
    expect(await executeGetSpendingSummary({}, ctx)).toEqual({ error });
  });
});

describe('assistant answers in a meeting', () => {
  // Meet knows the member's rights but passes no way to ask for them.
  const ask = async (name: string, args: Row = {}) => {
    const tools = createMeetWorkspaceTools(
      { ...ctx, authorizeWorkspaceTools: undefined },
      (permission) => !['manage_finance', ...granted].includes(permission)
    );
    return tools[name]?.execute?.(args, {
      context: {},
      messages: [],
      toolCallId: 'call',
    });
  };

  it('are complete for a member who may see them', async () => {
    granted = SEES_ALL;

    expect(await ask('list_wallets')).toMatchObject({
      wallets: [{ balance: 203 }, { balance: 55 }],
    });
    expect(
      await ask('get_transaction', { transactionId: 'secret' })
    ).toMatchObject({
      transaction: { amount: -777, description: 'Bonus for Lan' },
    });
    expect(
      await ask('update_wallet', { balance: 1, walletId: SAFE })
    ).toHaveProperty('success', true);
  });

  it('hide them from a member without the permission', async () => {
    const answers = [
      await ask('list_wallets'),
      await ask('get_transaction', { transactionId: 'secret' }),
      await ask('update_wallet', { balance: 1, walletId: SAFE }),
    ];

    expect(answers).toMatchObject([
      { wallets: [{ balance: null, is_balance_hidden: true }, {}] },
      { transaction: { amount: null, description: null } },
      { error: expect.any(String) },
    ]);
    expect(JSON.stringify(answers)).not.toMatch(/203|777|Lan|payroll/u);
    expect(updates).toEqual([]);
  });
});

describe('assistant change of a hidden balance', () => {
  it('is refused, while the name can change', async () => {
    const update = (args: Row) =>
      executeUpdateWallet({ walletId: SAFE, ...args }, ctx);

    expect(await update({ balance: 1, name: 'New' })).toHaveProperty('error');
    expect(updates).toEqual([]);
    expect(await update({ name: 'New' })).toHaveProperty('success', true);

    granted = SEES_ALL;
    expect(await update({ balance: 1 })).toHaveProperty('success', true);
    expect(updates).toEqual([{ name: 'New' }, { balance: 1 }]);
  });
});
