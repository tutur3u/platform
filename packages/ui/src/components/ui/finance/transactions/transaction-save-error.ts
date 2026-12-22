/** Why a transaction was not saved. Known refusals are in the user's language. */
export function transactionSaveError(
  error: unknown,
  t: (
    key:
      | 'transaction-data-table.error_creating_transaction'
      | 'transaction-data-table.payment_currency_refused'
  ) => string
) {
  if (!(error instanceof Error))
    return t('transaction-data-table.error_creating_transaction');
  if ('code' in error && error.code === 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED')
    return t('transaction-data-table.payment_currency_refused');
  return error.message;
}
