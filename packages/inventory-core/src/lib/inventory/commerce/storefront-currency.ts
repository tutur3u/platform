import { SUPPORTED_POLAR_CURRENCIES } from '@tuturuuu/internal-api/inventory';

/**
 * Currencies whose number of decimals is not the same everywhere: the database,
 * the software versions that convert prices and the payment providers disagree.
 * An amount stored under one rule and charged under the other is wrong by a
 * factor of 100. CMS keeps the same list for publishing.
 */
const UNSETTLED_CURRENCIES: ReadonlySet<string> = new Set([
  'ALL',
  'COP',
  'HUF',
  'IDR',
  'ISK',
  'LAK',
  'MGA',
  'PKR',
  'SOS',
  'UGX',
  'YER',
]);

/** Whether a storefront may start using this currency. */
export function canUseStorefrontCurrency(currency: string) {
  return !UNSETTLED_CURRENCIES.has(currency.trim().toUpperCase());
}

/**
 * Whether a card payment charges exactly the stored amount. The provider has to
 * know the currency too: an unknown one would be charged as US dollars.
 */
export function canChargeStorefrontCurrency(currency: string) {
  const code = currency.trim().toUpperCase();
  return (
    canUseStorefrontCurrency(code) &&
    (SUPPORTED_POLAR_CURRENCIES as readonly string[]).includes(code)
  );
}

const ERROR_MESSAGES = {
  storefront_currency_changed:
    'The storefront currency was changed by someone else. Reload and try again.',
  storefront_currency_has_prices:
    'This storefront already has prices in its current currency.',
  storefront_currency_not_chargeable:
    'Card payment is not available in this currency yet.',
  storefront_currency_unsupported:
    'Storefronts cannot use this currency yet. Choose another currency.',
} as const;

export type StorefrontCurrencyErrorCode = keyof typeof ERROR_MESSAGES;

export class StorefrontCurrencyError extends Error {
  constructor(public readonly code: StorefrontCurrencyErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = 'StorefrontCurrencyError';
  }
}
