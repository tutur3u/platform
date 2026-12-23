import { asArray, asRecord } from './render-format';

/** Shown where the server keeps a balance from this member. */
const HIDDEN_BALANCE = 'hidden';

export function formatFinanceAmount(value: unknown) {
  if (typeof value !== 'number') return value ?? '';
  return new Intl.NumberFormat('en', {
    maximumFractionDigits: 2,
  }).format(value);
}

export function isBalanceHidden(wallet: unknown) {
  return asRecord(wallet).is_balance_hidden === true;
}

export function formatWalletBalance(wallet: unknown) {
  return isBalanceHidden(wallet)
    ? HIDDEN_BALANCE
    : formatFinanceAmount(asRecord(wallet).balance);
}

/** A line under totals that leave wallets out; empty when none is. */
export function hiddenBalanceNote(wallets: unknown) {
  const count = asArray(wallets).filter(isBalanceHidden).length;
  if (count === 0) return '';
  return `Without ${count} ${
    count === 1 ? 'wallet whose balance is' : 'wallets whose balances are'
  } hidden from you.\n`;
}

/** Tells an empty checkpoint list from a hidden one. */
export function hiddenCheckpointsNote(list: unknown) {
  return isBalanceHidden(list)
    ? 'The balance and checkpoints of this wallet are hidden from you.\n'
    : '';
}
