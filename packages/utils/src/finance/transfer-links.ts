import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type TransferLink = {
  from_transaction_id: string;
  to_transaction_id: string;
};

// Two filters per transaction keep one request well below the URL limit.
const TRANSACTIONS_PER_REQUEST = 40;
const MAX_LINKED_TRANSACTIONS = 1000;

/**
 * Every transfer link that reaches one of the transactions, directly or through
 * another transaction. The database passes an edit or a delete along all of
 * them, so callers check every row returned here. Returns null when the links
 * cannot be read in full.
 */
export async function loadTransferLinks(
  sbAdmin: TypedSupabaseClient,
  transactionIds: string[]
): Promise<TransferLink[] | null> {
  const links = new Map<string, TransferLink>();
  const known = new Set(transactionIds);
  let pending = [...known];

  while (pending.length > 0) {
    if (known.size > MAX_LINKED_TRANSACTIONS) return null;
    const batch = pending.slice(0, TRANSACTIONS_PER_REQUEST);
    pending = pending.slice(TRANSACTIONS_PER_REQUEST);

    const { data, error } = await sbAdmin
      .from('workspace_wallet_transfers')
      .select('from_transaction_id, to_transaction_id')
      .or(
        batch
          .flatMap((id) => [
            `from_transaction_id.eq.${id}`,
            `to_transaction_id.eq.${id}`,
          ])
          .join(',')
      );
    if (error || !data) return null;

    for (const link of data) {
      links.set(`${link.from_transaction_id}:${link.to_transaction_id}`, link);
      for (const id of [link.from_transaction_id, link.to_transaction_id]) {
        if (known.has(id)) continue;
        known.add(id);
        pending.push(id);
      }
    }
  }

  return [...links.values()];
}

/** The transactions the links reach, without the ones asked about. */
export function linkedTransactionIds(
  links: TransferLink[],
  transactionIds: string[]
): string[] {
  const linked = new Set(
    links.flatMap((link) => [link.from_transaction_id, link.to_transaction_id])
  );
  for (const id of transactionIds) linked.delete(id);
  return [...linked];
}

/** True when a transaction belongs to more than one transfer. */
export function hasTransferChain(links: TransferLink[]): boolean {
  const sides = links.flatMap((link) => [
    link.from_transaction_id,
    link.to_transaction_id,
  ]);
  return new Set(sides).size !== sides.length;
}
