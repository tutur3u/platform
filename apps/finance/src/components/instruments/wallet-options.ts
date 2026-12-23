import type { WalletOption } from './types';

/**
 * Wallets that can pay for or be paid by a product. Money moves without an
 * exchange rate, so a wallet in another currency is refused by the database.
 */
export function walletsInCurrency(
  wallets: WalletOption[],
  currency: string | undefined
): WalletOption[] {
  if (!currency) return wallets;
  const wanted = currency.toUpperCase();
  return wallets.filter((wallet) => wallet.currency.toUpperCase() === wanted);
}
