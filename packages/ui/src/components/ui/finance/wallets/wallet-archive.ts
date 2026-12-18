interface ArchivableWallet {
  archived_at?: string | null;
}

interface WalletWithBalance {
  balance?: number | null;
}

/** Archived wallets carry an `archived_at` timestamp; active ones do not. */
export function isWalletArchived(wallet: ArchivableWallet | null | undefined) {
  return Boolean(wallet?.archived_at);
}

/**
 * Wallets a picker offers for new work. Archived wallets are left out, except
 * the ones an existing record already references, so editing that record
 * keeps its wallet.
 */
export function selectableWallets<
  T extends ArchivableWallet & { id?: string | null },
>(
  wallets: readonly T[] | null | undefined,
  keepIds: ReadonlyArray<string | null | undefined> = []
): T[] {
  if (!wallets) return [];
  const kept = new Set(keepIds.filter((id): id is string => Boolean(id)));
  return wallets.filter(
    (wallet) =>
      !isWalletArchived(wallet) ||
      (Boolean(wallet.id) && kept.has(wallet.id as string))
  );
}

/**
 * A wallet that still holds money stays in current-balance totals after it is
 * archived, so archiving it asks for confirmation first.
 */
export function walletNeedsArchiveWarning(wallet: WalletWithBalance) {
  const balance = Number(wallet.balance ?? 0);
  return Number.isFinite(balance) && balance !== 0;
}

/**
 * The all-wallet check skips archived wallets with nothing left in them; an
 * archived wallet that still holds money is checked like any other.
 */
export function needsAllWalletCheck(
  wallet: ArchivableWallet & WalletWithBalance
) {
  return !isWalletArchived(wallet) || walletNeedsArchiveWarning(wallet);
}
