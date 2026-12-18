import { fireEvent, render, screen } from '@testing-library/react';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletRowActions } from './row-actions';

const mocks = vi.hoisted(() => ({
  requestToggle: vi.fn(),
  walletArchive: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({}),
}));

vi.mock('@tuturuuu/ui/custom/modifiable-dialog-trigger', () => ({
  default: () => null,
}));

vi.mock('@tuturuuu/ui/finance/wallets/form', () => ({
  WalletForm: () => null,
}));

// Render the menu inline so its items can be clicked without pointer events.
vi.mock('@tuturuuu/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
  DropdownMenuSeparator: () => null,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('./use-wallet-archive', () => ({
  useWalletArchive: (options: { wallet: Wallet; wsId?: string }) => {
    mocks.walletArchive(options);
    const archived = Boolean(options.wallet.archived_at);
    return {
      archived,
      confirmDialog: null,
      isPending: false,
      label: archived ? 'ws-wallets.unarchive' : 'ws-wallets.archive',
      requestToggle: mocks.requestToggle,
    };
  },
}));

function renderRow(wallet: Wallet, canUpdateWallets = true) {
  render(
    <WalletRowActions
      row={{ original: wallet } as never}
      canUpdateWallets={canUpdateWallets}
      canDeleteWallets
    />
  );
}

describe('WalletRowActions archive item', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('archives an active wallet from the row menu', () => {
    renderRow({ id: 'cash', name: 'Cash', ws_id: 'ws-1' });

    fireEvent.click(screen.getByRole('button', { name: 'ws-wallets.archive' }));

    expect(mocks.requestToggle).toHaveBeenCalledTimes(1);
    expect(mocks.walletArchive).toHaveBeenCalledWith(
      expect.objectContaining({ wsId: 'ws-1' })
    );
  });

  it('offers unarchive for an archived wallet', () => {
    renderRow({
      archived_at: '2026-12-01T00:00:00.000Z',
      id: 'old',
      name: 'Old',
      ws_id: 'ws-1',
    });

    expect(
      screen.getByRole('button', { name: 'ws-wallets.unarchive' })
    ).toBeInTheDocument();
  });

  it('hides archiving from members who cannot edit wallets', () => {
    renderRow({ id: 'cash', name: 'Cash', ws_id: 'ws-1' }, false);

    expect(
      screen.queryByRole('button', { name: 'ws-wallets.archive' })
    ).not.toBeInTheDocument();
  });
});
