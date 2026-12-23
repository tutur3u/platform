import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWalletArchive } from './use-wallet-archive';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  updateWallet: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('@tuturuuu/internal-api/finance', () => ({
  updateWallet: (...args: unknown[]) => mocks.updateWallet(...args),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

function Harness({ wallet }: { wallet: Wallet }) {
  const archive = useWalletArchive({ wsId: 'ws-1', wallet });
  return (
    <>
      <button type="button" onClick={archive.requestToggle}>
        {archive.label}
      </button>
      {archive.confirmDialog}
    </>
  );
}

function renderHarness(wallet: Wallet) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness wallet={wallet} />
    </QueryClientProvider>
  );
}

describe('useWalletArchive', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateWallet.mockResolvedValue({ message: 'success' });
  });

  it('archives an empty wallet at once', async () => {
    renderHarness({ id: 'cash', name: 'Cash', balance: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'ws-wallets.archive' }));

    await waitFor(() =>
      expect(mocks.updateWallet).toHaveBeenCalledWith('ws-1', 'cash', {
        archived: true,
      })
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'ws-wallets.wallet_archived'
    );
    expect(
      screen.queryByText('ws-wallets.archive_nonzero_title')
    ).not.toBeInTheDocument();
  });

  it('asks before archiving a wallet whose balance is hidden', async () => {
    renderHarness({
      id: 'payroll',
      name: 'Payroll',
      balance: null,
      is_balance_hidden: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'ws-wallets.archive' }));

    expect(
      await screen.findByText('ws-wallets.archive_hidden_title')
    ).toBeInTheDocument();
    expect(mocks.updateWallet).not.toHaveBeenCalled();
  });

  it('asks before archiving a wallet that still holds money', async () => {
    renderHarness({ id: 'card', name: 'Card', balance: -250 });

    fireEvent.click(screen.getByRole('button', { name: 'ws-wallets.archive' }));

    expect(
      await screen.findByText('ws-wallets.archive_nonzero_title')
    ).toBeVisible();
    expect(mocks.updateWallet).not.toHaveBeenCalled();

    const dialog = screen.getByRole('alertdialog');
    fireEvent.click(
      Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'ws-wallets.archive'
      ) as HTMLButtonElement
    );

    await waitFor(() =>
      expect(mocks.updateWallet).toHaveBeenCalledWith('ws-1', 'card', {
        archived: true,
      })
    );
  });

  it('restores an archived wallet without asking', async () => {
    renderHarness({
      id: 'card',
      name: 'Card',
      balance: -250,
      archived_at: '2026-12-01T00:00:00.000Z',
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'ws-wallets.unarchive' })
    );

    await waitFor(() =>
      expect(mocks.updateWallet).toHaveBeenCalledWith('ws-1', 'card', {
        archived: false,
      })
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'ws-wallets.wallet_restored'
    );
  });

  it('explains why the workspace default wallet cannot be archived', async () => {
    mocks.updateWallet.mockRejectedValue(
      Object.assign(new Error('Conflict'), { code: 'DEFAULT_WALLET_ARCHIVE' })
    );
    renderHarness({ id: 'cash', name: 'Cash', balance: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'ws-wallets.archive' }));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        'ws-wallets.archive_default_blocked'
      )
    );
  });
});
