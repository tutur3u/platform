import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TransactionEditDialog } from './transaction-edit-dialog';

const mocks = vi.hoisted(() => ({
  listTransactionCategories: vi.fn(),
  listTransactionTagLinks: vi.fn(),
  listTransactionTags: vi.fn(),
  listWallets: vi.fn(),
  toastError: vi.fn(),
  updateTransaction: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError, success: vi.fn() },
}));

vi.mock('@tuturuuu/internal-api/finance', () => ({
  createTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
  listTransactionCategories: (
    ...args: Parameters<typeof mocks.listTransactionCategories>
  ) => mocks.listTransactionCategories(...args),
  listTransactionTagLinks: (
    ...args: Parameters<typeof mocks.listTransactionTagLinks>
  ) => mocks.listTransactionTagLinks(...args),
  listTransactionTags: (
    ...args: Parameters<typeof mocks.listTransactionTags>
  ) => mocks.listTransactionTags(...args),
  listWallets: (...args: Parameters<typeof mocks.listWallets>) =>
    mocks.listWallets(...args),
  updateTransaction: (...args: unknown[]) => mocks.updateTransaction(...args),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

vi.mock('next/image', () => ({
  default: () => null,
}));

function renderDialog(
  props: Partial<ComponentProps<typeof TransactionEditDialog>> = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <TransactionEditDialog
        canUpdateTransactions
        currency="USD"
        isOpen
        onClose={vi.fn()}
        transaction={
          {
            amount: 123,
            category_id: 'category-1',
            description: 'Salary',
            id: 'transaction-1',
            report_opt_in: true,
            taken_at: '2026-05-27T00:00:00.000Z',
            wallet_id: 'wallet-1',
          } as never
        }
        wsId="ws-1"
        {...props}
      />
    </QueryClientProvider>
  );
}

describe('TransactionEditDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;Secure';
    mocks.listTransactionCategories.mockResolvedValue([
      { id: 'category-1', is_expense: false, name: 'Income' },
    ]);
    mocks.listTransactionTagLinks.mockResolvedValue([]);
    mocks.listTransactionTags.mockResolvedValue([]);
    mocks.listWallets.mockResolvedValue([
      { currency: 'USD', id: 'wallet-1', name: 'Main' },
    ]);
  });

  it('says in the user language that an invoice payment keeps its currency', async () => {
    mocks.updateTransaction.mockRejectedValue(
      Object.assign(new Error('server message'), {
        code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED',
      })
    );
    renderDialog();
    const [save] = await screen.findAllByRole('button', {
      name: /save_changes/,
    });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save as HTMLElement);
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        'transaction-data-table.payment_currency_refused'
      )
    );
  });

  it('masks the summary amount when finance numbers are globally hidden', async () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    renderDialog();

    expect(await screen.findByText('•••••')).toBeVisible();
    expect(screen.queryByText('+$123')).not.toBeInTheDocument();
  });

  it('enables the optional time control for existing transactions', async () => {
    renderDialog();

    expect(
      await screen.findByRole('switch', {
        name: 'transaction-data-table.include_time',
      })
    ).toHaveAttribute('data-state', 'checked');
  });

  it('disables the optional time control when update access is missing', async () => {
    renderDialog({ canUpdateTransactions: false });

    expect(
      await screen.findByRole('switch', {
        name: 'transaction-data-table.include_time',
      })
    ).toBeDisabled();
  });

  it.each([
    [
      'a transfer',
      {
        linked_transaction_id: 'transaction-2',
        linked_wallet_id: 'wallet-2',
        linked_wallet_name: 'Savings',
        is_origin: true,
      },
      'workspace-finance-transactions.transfer-delete-warning',
    ],
    [
      'an ordinary transaction',
      undefined,
      'ws-transactions.confirm_delete_transaction',
    ],
  ])('says what deleting %s removes', async (_label, transfer, warning) => {
    renderDialog({
      canDeleteTransactions: true,
      transaction: {
        amount: -50,
        id: 'transaction-1',
        taken_at: '2026-05-27T00:00:00.000Z',
        transfer,
        wallet_id: 'wallet-1',
      } as never,
    });

    fireEvent.click(await screen.findByTitle('Delete transaction'));

    expect(await screen.findByText(warning)).toBeVisible();
  });

  it('locks provider-controlled amount and occurrence controls', async () => {
    renderDialog({
      transaction: {
        amount: 123,
        category_id: 'category-1',
        description: 'Polar sale',
        id: 'transaction-1',
        report_opt_in: true,
        source: {
          checkoutId: 'checkout-1',
          entryId: 'entry-1',
          inventoryHref: 'https://inventory.tuturuuu.com/ws-1/sales',
          kind: 'sale',
          provider: 'polar',
          providerReferenceId: 'order-1',
          reconciliationHref: '/ws-1/transactions?reconciliation=entry-1',
          type: 'inventory',
        },
        taken_at: '2026-05-27T00:00:00.000Z',
        wallet_id: 'wallet-1',
      },
    });

    expect(await screen.findByText('provider_fields_locked')).toBeVisible();
    expect(
      screen.getByRole('switch', {
        name: 'transaction-data-table.include_time',
      })
    ).toBeDisabled();
  });
});
