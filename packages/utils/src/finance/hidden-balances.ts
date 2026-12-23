/**
 * The balance of a wallet includes its confidential amounts. Next to the
 * transactions a member can see, it gives those amounts away. So a member
 * without `view_confidential_amount` gets no balance for such a wallet.
 */
export type HiddenBalanceContext = {
  permissions:
    | {
        withoutPermission: (permission: 'view_confidential_amount') => boolean;
      }
    | undefined;
  /** Has to read every transaction, whatever the member may see. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sbAdmin: any;
};

type WalletLike = { balance?: unknown; id?: unknown };

export type WithHiddenBalance<T extends WalletLike> = Omit<T, 'balance'> & {
  balance?: T['balance'] | null;
  is_balance_hidden?: true;
};

// PostgREST returns at most this many rows for one read.
const PAGE_SIZE = 1000;

const walletKey = (walletId: string) => walletId.toLowerCase();

/** Without known permissions, hidden amounts stay hidden. */
export function seesHiddenAmounts({
  permissions,
}: Pick<HiddenBalanceContext, 'permissions'>) {
  return permissions?.withoutPermission('view_confidential_amount') === false;
}

/**
 * The wallets whose balance this member may not see. Throws when it cannot
 * tell, so a caller never shows a balance by mistake.
 */
export async function listHiddenBalanceWallets(
  context: HiddenBalanceContext,
  walletIds: string[]
): Promise<Set<string>> {
  const hidden = new Set<string>();
  if (seesHiddenAmounts(context)) return hidden;

  let remaining = [...new Set(walletIds.map(walletKey))];

  // One wallet can fill a page and push the others out, so each read leaves out
  // the wallets already found. It ends when a read finds no further wallet.
  while (remaining.length > 0) {
    const { data, error } = await context.sbAdmin
      .from('wallet_transactions')
      .select('wallet_id')
      .eq('is_amount_confidential', true)
      .in('wallet_id', remaining)
      .limit(PAGE_SIZE);

    if (error) throw error;

    const before = hidden.size;
    for (const row of (data ?? []) as Array<{ wallet_id: string }>) {
      hidden.add(walletKey(row.wallet_id));
    }
    if (hidden.size === before) break;

    remaining = remaining.filter((walletId) => !hidden.has(walletId));
  }

  return hidden;
}

export function isBalanceHidden(hidden: Set<string>, walletId: unknown) {
  return typeof walletId === 'string' && hidden.has(walletKey(walletId));
}

/** Takes the balance out and says so. Every other field stays. */
export async function hideWalletBalances<T extends WalletLike>(
  context: HiddenBalanceContext,
  wallets: T[]
): Promise<Array<WithHiddenBalance<T>>> {
  if (seesHiddenAmounts(context)) return wallets;

  const hidden = await listHiddenBalanceWallets(
    context,
    wallets.flatMap(({ id }) => (typeof id === 'string' ? [id] : []))
  );

  return wallets.map((wallet) =>
    // A wallet that cannot be looked up counts as hidden.
    typeof wallet.id !== 'string' || isBalanceHidden(hidden, wallet.id)
      ? { ...wallet, balance: null, is_balance_hidden: true as const }
      : wallet
  );
}
