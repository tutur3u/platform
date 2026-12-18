'use client';

import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import { type QueryKey, useQuery } from '@tanstack/react-query';
import { listWallets } from '@tuturuuu/internal-api/finance';
import { selectableWallets } from './wallet-archive';

/**
 * Workspace wallets for a picker that creates or edits a record. Archived
 * wallets are left out unless `keepIds` names them, so a record that already
 * references an archived wallet keeps it selectable. The cache entry holds
 * every wallet; only the returned list is filtered.
 */
export function usePickerWallets(
  wsId: string,
  keepIds: ReadonlyArray<string | null | undefined> = [],
  {
    enabled,
    queryKey = ['wallets', wsId],
  }: {
    enabled?: boolean;
    queryKey?: QueryKey;
  } = {}
) {
  return useQuery({
    queryKey,
    queryFn: (): Promise<Wallet[]> => listWallets(wsId),
    select: (wallets: Wallet[]) => selectableWallets(wallets, keepIds),
    ...(enabled === undefined ? {} : { enabled }),
  });
}
