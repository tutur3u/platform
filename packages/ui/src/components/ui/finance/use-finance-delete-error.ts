import { useTranslations } from 'next-intl';

/** The text to show when deleting a category, wallet or payment fails. */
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
    if (code === 'WALLET_HAS_INVOICES')
      return t('ws-wallets.wallet_has_invoices');
    if (code === 'WALLET_HAS_DEBT_PAYMENTS')
      return t('ws-wallets.wallet_has_debt_payments');
    if (code === 'WALLET_HAS_SEPAY_EVENTS')
      return t('ws-wallets.wallet_has_sepay_events');
    if (code === 'WALLET_IN_USE') return t('ws-wallets.wallet_in_use');
    if (code === 'PAYMENT_HAS_INVOICE')
      return t('ws-transactions.payment_has_invoice');
    if (code === 'DELETE_CHECK_FAILED' || code === 'DELETE_FAILED')
      return fallback;

    return error instanceof Error ? error.message : fallback;
  };
}
