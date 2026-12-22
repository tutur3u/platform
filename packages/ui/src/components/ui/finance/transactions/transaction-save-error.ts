type SaveErrorKey =
  | 'transaction-data-table.error_creating_transaction'
  | 'transaction-data-table.payment_currency_refused'
  | 'ws-transactions.error_saving_transaction';

/** Why a transaction was not saved. Known refusals are in the user's language. */
export function transactionSaveError(
  error: unknown,
  t: (key: SaveErrorKey) => string,
  unknownError: SaveErrorKey = 'transaction-data-table.error_creating_transaction'
) {
  if (!(error instanceof Error)) return t(unknownError);
  if ('code' in error && error.code === 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED')
    return t('transaction-data-table.payment_currency_refused');
  return error.message;
}
