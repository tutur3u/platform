import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FinanceCommandInput } from './finance';
import { handleWallets } from './finance-wallets';
import { render } from './render';

const open = { balance: 10, currency: 'USD', id: 'cash', name: 'Cash' };
const hidden = {
  balance: null,
  currency: 'USD',
  id: 'payroll',
  is_balance_hidden: true,
  name: 'Payroll',
};

function captureStdout() {
  const chunks: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    chunks.push(String(chunk));
    return true;
  });
  return () => chunks.join('');
}

function input(
  wallets: Array<typeof open | typeof hidden>,
  overrides: Partial<FinanceCommandInput> = {}
) {
  const updateWallet = vi.fn();
  return {
    client: {
      finance: {
        getWallet: async () => wallets[0],
        listWallets: async () => wallets,
        updateWallet,
      },
    },
    flags: {},
    json: false,
    positionals: ['finance', 'wallets', 'balance', 'payroll'],
    updateWallet,
    workspaceId: 'ws-1',
    ...overrides,
  } as unknown as FinanceCommandInput & { updateWallet: typeof updateWallet };
}

describe('ttr finance with a hidden balance', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('leaves the wallet out of the totals and says so', async () => {
    const output = captureStdout();
    await handleWallets(
      input([open, hidden], { flags: { all: true } }),
      'balance'
    );

    expect(output()).toContain('hidden');
    expect(output()).toContain(
      'Without 1 wallet whose balance is hidden from you.'
    );
  });

  it('gives scripts null, not zero', async () => {
    const output = captureStdout();
    await handleWallets(
      input([open, hidden], { flags: { all: true }, json: true }),
      'balance'
    );

    expect(JSON.parse(output())).toEqual({
      hidden_balance_count: 1,
      totals: [{ balance: 10, currency: 'USD' }],
      wallets: [
        open,
        {
          balance: null,
          currency: 'USD',
          id: 'payroll',
          is_balance_hidden: true,
          name: 'Payroll',
        },
      ],
    });
  });

  it('changes nothing for a member who sees every balance', async () => {
    const output = captureStdout();
    await handleWallets(
      input([open], { flags: { all: true }, json: true }),
      'balance'
    );

    expect(JSON.parse(output())).toEqual({
      totals: [{ balance: 10, currency: 'USD' }],
      wallets: [open],
    });
  });

  it('marks the balance in the wallet list', async () => {
    const output = captureStdout();
    await handleWallets(input([hidden]), 'list');

    expect(output()).toMatch(/Payroll.*hidden/u);
  });

  it('asks before it archives a wallet that may hold money', async () => {
    const command = input([hidden]);

    await expect(
      handleWallets(command, 'archive', { canPrompt: () => false })
    ).rejects.toThrow('The balance of Payroll is hidden from you');
    expect(command.updateWallet).not.toHaveBeenCalled();
  });

  it('tells hidden checkpoints from none', () => {
    const output = captureStdout();
    render(
      { data: [], intervals: [], is_balance_hidden: true, latest: null },
      { financeResource: 'checkpoints', group: 'finance', json: false }
    );

    expect(output()).toContain(
      'The balance and checkpoints of this wallet are hidden from you.'
    );
  });
});
