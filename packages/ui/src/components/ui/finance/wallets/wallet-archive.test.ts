import { describe, expect, it } from 'vitest';
import {
  isWalletArchived,
  needsAllWalletCheck,
  selectableWallets,
  walletNeedsArchiveWarning,
} from './wallet-archive';

const ARCHIVED_AT = '2026-12-01T00:00:00.000Z';

describe('wallet archive rules', () => {
  it('treats only a set archived_at as archived', () => {
    expect(isWalletArchived({ archived_at: ARCHIVED_AT })).toBe(true);
    expect(isWalletArchived({ archived_at: null })).toBe(false);
    expect(isWalletArchived({})).toBe(false);
    expect(isWalletArchived(undefined)).toBe(false);
  });

  it('leaves archived wallets out of pickers unless a record references them', () => {
    const wallets = [
      { id: 'cash' },
      { id: 'old-card', archived_at: ARCHIVED_AT },
      { id: 'old-bank', archived_at: ARCHIVED_AT },
    ];

    expect(selectableWallets(wallets).map((wallet) => wallet.id)).toEqual([
      'cash',
    ]);
    expect(
      selectableWallets(wallets, ['old-bank', null, undefined]).map(
        (wallet) => wallet.id
      )
    ).toEqual(['cash', 'old-bank']);
    expect(selectableWallets(undefined)).toEqual([]);
  });

  it('warns before archiving a wallet that still holds money', () => {
    expect(walletNeedsArchiveWarning({ balance: 0 })).toBe(false);
    expect(walletNeedsArchiveWarning({})).toBe(false);
    expect(walletNeedsArchiveWarning({ balance: 12 })).toBe(true);
    expect(walletNeedsArchiveWarning({ balance: -20_000_000 })).toBe(true);
  });

  it('treats a hidden balance as one that may hold money', () => {
    const hidden = { balance: null, is_balance_hidden: true };

    expect(walletNeedsArchiveWarning(hidden)).toBe(true);
    expect(needsAllWalletCheck(hidden)).toBe(true);
    expect(needsAllWalletCheck({ ...hidden, archived_at: ARCHIVED_AT })).toBe(
      false
    );
  });

  it('skips only empty archived wallets in the all-wallet check', () => {
    expect(needsAllWalletCheck({ balance: 0 })).toBe(true);
    expect(needsAllWalletCheck({ archived_at: ARCHIVED_AT, balance: 0 })).toBe(
      false
    );
    expect(needsAllWalletCheck({ archived_at: ARCHIVED_AT, balance: 5 })).toBe(
      true
    );
  });
});
