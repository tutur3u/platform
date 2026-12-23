'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateWallet } from '@tuturuuu/internal-api/finance';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { invalidateWalletMutationQueries } from './query-invalidation';
import { isWalletArchived, walletNeedsArchiveWarning } from './wallet-archive';

/**
 * Archive and restore for one wallet. Restoring and archiving an empty wallet
 * happen at once; archiving a wallet that holds or may hold money first asks for
 * confirmation through `confirmDialog`, which the caller renders.
 */
export function useWalletArchive({
  wsId,
  wallet,
}: {
  wsId?: string;
  wallet: Pick<
    Wallet,
    'archived_at' | 'balance' | 'id' | 'is_balance_hidden' | 'name'
  >;
}) {
  const t = useTranslations();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const archived = isWalletArchived(wallet);

  const mutation = useMutation({
    mutationFn: async (nextArchived: boolean) => {
      if (!wsId || !wallet.id) throw new Error(t('ws-wallets.archive_failed'));
      await updateWallet(wsId, wallet.id, { archived: nextArchived });
      return nextArchived;
    },
    onSuccess: async (nextArchived) => {
      setConfirmOpen(false);
      await invalidateWalletMutationQueries(queryClient, wsId ?? '');
      toast.success(
        nextArchived
          ? t('ws-wallets.wallet_archived')
          : t('ws-wallets.wallet_restored')
      );
      router.refresh();
    },
    onError: (error) => {
      setConfirmOpen(false);
      const code =
        error && typeof error === 'object' && 'code' in error
          ? error.code
          : undefined;
      toast.error(
        code === 'DEFAULT_WALLET_ARCHIVE'
          ? t('ws-wallets.archive_default_blocked')
          : t('ws-wallets.archive_failed')
      );
    },
  });

  const requestToggle = () => {
    if (mutation.isPending) return;
    if (!archived && walletNeedsArchiveWarning(wallet)) {
      setConfirmOpen(true);
      return;
    }
    mutation.mutate(!archived);
  };

  const confirmDialog = (
    <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
      <AlertDialogContent onClick={(event) => event.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t(
              wallet.is_balance_hidden
                ? 'ws-wallets.archive_hidden_title'
                : 'ws-wallets.archive_nonzero_title'
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              wallet.is_balance_hidden
                ? 'ws-wallets.archive_hidden_description'
                : 'ws-wallets.archive_nonzero_description',
              { name: wallet.name || t('common.unnamed') }
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={mutation.isPending}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={mutation.isPending}
            onClick={(event) => {
              event.preventDefault();
              mutation.mutate(true);
            }}
          >
            {t('ws-wallets.archive')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return {
    archived,
    confirmDialog,
    isPending: mutation.isPending,
    label: archived ? t('ws-wallets.unarchive') : t('ws-wallets.archive'),
    requestToggle,
  };
}
