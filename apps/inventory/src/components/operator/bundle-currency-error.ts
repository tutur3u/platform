import { InternalApiError } from '@tuturuuu/internal-api';

/** True when the bundle was refused because its shop uses another currency. */
export function isBundleCurrencyError(error: unknown) {
  return (
    error instanceof InternalApiError &&
    error.code === 'bundle_currency_mismatch'
  );
}
