import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletDetailsActions } from './wallet-details-actions';

const mocks = vi.hoisted(() => ({
  archived: false,
  requestToggle: vi.fn(),
  transactionForm: vi.fn((_props: unknown) => null),
}));

vi.mock('../use-wallet-archive', () => ({
  useWalletArchive: () => ({
    archived: mocks.archived,
    confirmDialog: null,
    isPending: false,
    label: mocks.archived ? 'ws-wallets.unarchive' : 'ws-wallets.archive',
    requestToggle: mocks.requestToggle,
  }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/custom/modifiable-dialog-trigger', () => ({
  default: ({ form, open }: { form?: ReactNode; open?: boolean }) =>
    open ? <div data-testid="dialog">{form}</div> : null,
}));

vi.mock('@tuturuuu/ui/finance/transactions/form', () => ({
  TransactionForm: (...args: Parameters<typeof mocks.transactionForm>) =>
    mocks.transactionForm(...args),
}));

vi.mock('@tuturuuu/ui/finance/wallets/form', () => ({
  WalletForm: () => null,
}));

vi.mock('./wallet-delete-button', () => ({
  WalletDeleteButton: () => null,
}));

describe('WalletDetailsActions', () => {
  const baseProps = {
    wsId: 'ws-1',
    walletId: 'wallet-1',
    wallet: {
      id: 'wallet-1',
      name: 'Rewards Card',
      type: 'CREDIT',
    } as never,
    canUpdateWallets: true,
    canCreateTransactions: true,
    canCreateConfidentialTransactions: true,
    canDeleteWallets: false,
    isPersonalWorkspace: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.archived = false;
  });

  it('archives from the detail page', () => {
    render(<WalletDetailsActions {...baseProps} />);

    fireEvent.click(screen.getByText('ws-wallets.archive'));

    expect(mocks.requestToggle).toHaveBeenCalledTimes(1);
  });

  it('offers no new transactions on an archived wallet until it is restored', () => {
    mocks.archived = true;
    render(<WalletDetailsActions {...baseProps} />);

    expect(screen.getByText('ws-wallets.unarchive')).toBeInTheDocument();
    expect(
      screen.queryByText('wallet-data-table.credit_charge')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('wallet-data-table.credit_payment')
    ).not.toBeInTheDocument();
  });

  it('hides archiving from members who cannot edit wallets', () => {
    render(<WalletDetailsActions {...baseProps} canUpdateWallets={false} />);

    expect(screen.queryByText('ws-wallets.archive')).not.toBeInTheDocument();
  });

  it('prefills card payments as transfers into the credit wallet', () => {
    render(<WalletDetailsActions {...baseProps} timezone="Asia/Ho_Chi_Minh" />);

    fireEvent.click(screen.getByText('wallet-data-table.credit_payment'));

    expect(mocks.transactionForm).toHaveBeenCalled();
    const props = mocks.transactionForm.mock.calls.at(-1)?.[0];

    expect(props).toEqual(
      expect.objectContaining({
        initialMode: 'transfer',
        initialTransfer: expect.objectContaining({
          destination_wallet_id: 'wallet-1',
        }),
        preferInitialWalletSelection: false,
        refreshPageOnFinish: true,
        timezone: 'Asia/Ho_Chi_Minh',
      })
    );
  });

  it('prefills card charges as expense transactions on the credit wallet', () => {
    render(<WalletDetailsActions {...baseProps} />);

    fireEvent.click(screen.getByText('wallet-data-table.credit_charge'));

    const props = mocks.transactionForm.mock.calls.at(-1)?.[0];

    expect(props).toEqual(
      expect.objectContaining({
        initialMode: 'transaction',
        initialTransaction: expect.objectContaining({
          categoryKind: 'expense',
          origin_wallet_id: 'wallet-1',
        }),
        preferInitialWalletSelection: true,
        refreshPageOnFinish: true,
      })
    );
  });

  it('prefills card credits as income transactions on the credit wallet', () => {
    render(<WalletDetailsActions {...baseProps} />);

    fireEvent.click(screen.getByText('wallet-data-table.credit_refund'));

    const props = mocks.transactionForm.mock.calls.at(-1)?.[0];

    expect(props).toEqual(
      expect.objectContaining({
        initialMode: 'transaction',
        initialTransaction: expect.objectContaining({
          categoryKind: 'income',
          origin_wallet_id: 'wallet-1',
        }),
        preferInitialWalletSelection: true,
        refreshPageOnFinish: true,
      })
    );
  });

  it('prefills standard wallet transactions as source-wallet transactions', () => {
    render(
      <WalletDetailsActions
        {...baseProps}
        wallet={
          {
            id: 'wallet-1',
            name: 'Cash',
            type: 'STANDARD',
          } as never
        }
      />
    );

    fireEvent.click(screen.getByText('ws-transactions.singular'));

    const props = mocks.transactionForm.mock.calls.at(-1)?.[0];

    expect(props).toEqual(
      expect.objectContaining({
        initialMode: 'transaction',
        initialTransaction: expect.objectContaining({
          origin_wallet_id: 'wallet-1',
        }),
        preferInitialWalletSelection: true,
        refreshPageOnFinish: true,
      })
    );
  });
});
