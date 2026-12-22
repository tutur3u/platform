/**
 * Currencies whose number of decimals is not the same everywhere: the database
 * and the software versions that convert prices disagree. CMS does not publish
 * prices in them until every conversion uses one fixed rule.
 */
const UNSUPPORTED_CURRENCIES: ReadonlySet<string> = new Set([
  'ALL',
  'COP',
  'HUF',
  'IDR',
  'LAK',
  'MGA',
  'PKR',
  'SOS',
  'YER',
]);

export function canPublishInCurrency(currency: string) {
  return !UNSUPPORTED_CURRENCIES.has(currency.trim().toUpperCase());
}
