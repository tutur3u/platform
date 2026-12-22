import type { Transaction } from '@tuturuuu/types/primitives/Transaction';

/** A transfer sits in two wallets, and deleting it removes both rows. */
export function getDeleteWarningKey(transaction?: Transaction | null) {
  return transaction?.transfer
    ? ('workspace-finance-transactions.transfer-delete-warning' as const)
    : ('ws-transactions.confirm_delete_transaction' as const);
}
