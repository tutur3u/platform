import React, { useEffect, useRef, useState } from 'react';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Dialog, useSubmitLock } from '../../ui';
import { mapWalletDeleteError } from './walletValidation';

export interface WalletDeleteDialogProps {
  /** Account + workspace scope. */
  scopeKey: string;
  visible: boolean;
  walletId: string;
  walletName: string;
  locale?: Locale;
  /** Mirrors Flutter `canManageFinance('delete_wallets')`. */
  canDeleteWallet?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onConfirmDelete: (walletId: string) => void | Promise<void>;
  onCancel: () => void;
}

/**
 * Destructive wallet delete confirmation dialog.
 * Names the wallet, explains both cascaded deletions and lost wallet links
 * per server `deleteUnlinkedWallet` & DB foreign keys, and localizes refusals.
 */
export function WalletDeleteDialog(props: WalletDeleteDialogProps) {
  return (
    <WalletDeleteDialogContent
      key={`${props.scopeKey}:${props.walletId}`}
      {...props}
    />
  );
}

function WalletDeleteDialogContent({
  scopeKey,
  visible,
  walletId,
  walletName,
  locale = 'en',
  canDeleteWallet = true,
  describeError,
  onConfirmDelete,
  onCancel,
}: WalletDeleteDialogProps) {
  const m = getMessages(locale);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setDeleteError(null);
  }, [scopeKey, walletId, visible]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  const deleteLock = useSubmitLock({
    onError: (err) => {
      if (pendingEpochRef.current !== epochRef.current) return;
      setDeleteError(mapWalletDeleteError(err, locale, describeError));
    },
  });

  if (!canDeleteWallet) return null;

  const displayName =
    walletName.trim().length > 0 ? walletName.trim() : m.financeWallet;

  return (
    <Dialog
      visible={visible}
      title={formatMessage(
        m.financeDeleteWalletTitle,
        { name: displayName },
        locale
      )}
      description={formatMessage(
        m.financeDeleteWalletNamedConfirm,
        { name: displayName },
        locale
      )}
      confirmLabel={m.financeDeleteWallet}
      cancelLabel={m.commonCancel}
      destructive
      confirmLoading={deleteLock.isLocked}
      onConfirm={() => {
        setDeleteError(null);
        const epoch = epochRef.current;
        pendingEpochRef.current = epoch;
        deleteLock.run(async () => {
          await onConfirmDelete(walletId);
          if (epoch !== epochRef.current) return;
          onCancel();
        });
      }}
      onCancel={() => {
        if (!deleteLock.isLocked) onCancel();
      }}
      testID="wallet-delete-dialog"
    >
      {deleteError ? (
        <Banner testID="wallet-delete-error" title={deleteError} tone="error" />
      ) : null}
    </Dialog>
  );
}
