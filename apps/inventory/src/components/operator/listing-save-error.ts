import { InternalApiError } from '@tuturuuu/internal-api';
import { isBundleCurrencyError } from './bundle-currency-error';

/** The message for a refused listing, or null when the reason is not known. */
export function getListingSaveErrorKey(error: unknown) {
  if (isBundleCurrencyError(error)) return 'bundleCurrencyError';
  if (!(error instanceof InternalApiError)) return null;
  if (error.code === 'listing_price_unit_mismatch') {
    return 'listingPriceUnitError';
  }
  if (error.code === 'listing_changed') return 'listingChangedError';
  return null;
}
