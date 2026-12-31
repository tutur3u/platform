export const enFinanceConnected = {
  connectedLastLoaded: 'Last updated {time}.',
  financeArchived: 'Archived',
  financeEstimated: 'Some amounts are hidden, converted or left out.',
  financeLastMonth: 'Last month',
  financeNoAccess: "You don't have access to finance in this workspace.",
  financeListPaused: 'This long list does not update by itself.',
  financeNoMatchSoFar: 'No matches so far',
  financeNoMatchSoFarBody: 'Older transactions have not been checked yet.',
  financeNoVisibleWallets: 'No wallets you can see',
  financePartFailed: 'Part of this page could not be loaded.',
  financeTotalWithoutHidden:
    '{count, plural, one{Without 1 hidden balance} other{Without {count} hidden balances}}',
  financeTotalsFailed: 'The totals could not be loaded.',
  financeTotalsWithoutCurrency:
    '{count, plural, one{1 wallet has no currency and is not in the totals.} other{{count} wallets have no currency and are not in the totals.}}',
  financeVisibleOnly: 'Covers only transactions you can see.',
  financeWalletLimited: 'You can see only recent transactions in this wallet.',
} as const;
