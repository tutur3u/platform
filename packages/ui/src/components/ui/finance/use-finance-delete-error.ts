import { useTranslations } from 'next-intl';

/** The text to show when deleting a category or wallet fails. */
export function useFinanceDeleteError() {
  const t = useTranslations();

  return (error: unknown, fallback: string) => {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? error.code
        : undefined;

    if (code === 'TRANSACTION_CATEGORY_IN_USE')
      return t('ws-transaction-categories.category_in_use');
    if (code === 'WALLET_HAS_TRANSFERS')
      return t('ws-wallets.wallet_has_transfers');
    if (code === 'DELETE_CHECK_FAILED' || code === 'DELETE_FAILED')
      return fallback;

    return error instanceof Error ? error.message : fallback;
  };
}
