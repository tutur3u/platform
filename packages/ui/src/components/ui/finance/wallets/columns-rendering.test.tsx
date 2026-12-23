import { render, screen } from '@testing-library/react';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { walletColumns } from './columns';

const mocks = vi.hoisted(() => ({
  isConfidential: false,
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('../shared/use-finance-confidential-visibility', () => ({
  FINANCE_HIDDEN_AMOUNT: 'hidden amount',
  useFinanceConfidentialVisibility: () => ({
    isConfidential: mocks.isConfidential,
  }),
}));

function renderBalanceCell(
  wallet: Wallet,
  balanceMode: 'audited' | 'ledger' = 'audited'
) {
  const columns = walletColumns({
    extraData: {
      balanceMode,
      currency: wallet.currency || 'USD',
    },
    namespace: 'wallet-data-table',
    t: (key: string) => key,
  });
  const balanceColumn = columns.find((column) => column.id === 'balance');

  if (!balanceColumn || typeof balanceColumn.cell !== 'function') {
    throw new Error('Expected balance column cell renderer');
  }

  render(
    balanceColumn.cell({
      row: {
        original: wallet,
      },
    } as never) as ReactElement
  );
}

describe('wallet balance badge rendering', () => {
  beforeEach(() => {
    mocks.isConfidential = false;
  });

  it('suppresses ledger and variance badges for clean checkpoints', () => {
    renderBalanceCell({
      audit_balance: 100,
      audit_status: 'clean',
      audit_variance: 0,
      balance: 100,
      currency: 'USD',
    } as Wallet);

    expect(screen.queryByText('ledger')).not.toBeInTheDocument();
    expect(screen.queryByText('variance')).not.toBeInTheDocument();
  });

  it('hides all audit amount context when numbers are hidden', () => {
    mocks.isConfidential = true;

    renderBalanceCell({
      audit_balance: 95,
      audit_status: 'unresolved',
      audit_variance: -5,
      balance: 100,
      currency: 'USD',
    } as Wallet);

    expect(screen.getByText('hidden amount')).toBeInTheDocument();
    expect(screen.queryByText('ledger')).not.toBeInTheDocument();
    expect(screen.queryByText('variance')).not.toBeInTheDocument();
  });

  it('names a balance the server hides instead of showing zero', () => {
    renderBalanceCell({
      balance: null,
      currency: 'USD',
      is_balance_hidden: true,
    } as Wallet);

    expect(screen.getByText('balance_hidden')).toBeInTheDocument();
    expect(screen.queryByText(/0/)).not.toBeInTheDocument();
  });
});

function renderNameCell(wallet: Wallet, showCreditLimit?: boolean) {
  const columns = walletColumns({
    extraData: { currency: 'VND', showCreditLimit },
    namespace: 'wallet-data-table',
    t: (key: string) => key,
  });
  const nameColumn = columns.find(
    (column) => 'accessorKey' in column && column.accessorKey === 'name'
  );

  if (!nameColumn || typeof nameColumn.cell !== 'function') {
    throw new Error('Expected name column cell renderer');
  }

  render(
    nameColumn.cell({
      row: {
        getValue: (key: keyof Wallet) => wallet[key],
        original: wallet,
      },
    } as never) as ReactElement
  );
}

describe('wallet name cell', () => {
  const creditWallet = {
    currency: 'VND',
    id: 'card',
    limit: 20_000_000,
    name: 'Rewards Card',
    type: 'CREDIT',
  } as Wallet;

  beforeEach(() => {
    mocks.isConfidential = false;
  });

  it('leaves the credit limit out unless the setting is on', () => {
    renderNameCell(creditWallet);

    expect(screen.queryByLabelText('credit_limit')).not.toBeInTheDocument();
  });

  it('shows the credit limit with a labelled card icon when the setting is on', () => {
    renderNameCell(creditWallet, true);

    expect(screen.getByLabelText('credit_limit')).toBeInTheDocument();
    const line = document.querySelector('[data-wallet-credit-limit]');
    expect(line?.textContent).toMatch(/20[.,]000[.,]000/);
    expect(line?.textContent).not.toMatch(/credit/i);
  });

  it('masks the credit limit while numbers are hidden', () => {
    mocks.isConfidential = true;
    renderNameCell(creditWallet, true);

    expect(
      document.querySelector('[data-wallet-credit-limit]')?.textContent
    ).toBe('hidden amount');
  });

  it('skips the line for wallets without a credit limit', () => {
    renderNameCell(
      { id: 'cash', name: 'Cash', type: 'STANDARD', limit: null } as Wallet,
      true
    );

    expect(screen.queryByLabelText('credit_limit')).not.toBeInTheDocument();
  });

  it('marks archived wallets', () => {
    renderNameCell({
      archived_at: '2026-12-01T00:00:00.000Z',
      id: 'old',
      name: 'Old Bank',
    } as Wallet);

    expect(screen.getByText('ws-wallets.archived')).toBeInTheDocument();
  });
});
