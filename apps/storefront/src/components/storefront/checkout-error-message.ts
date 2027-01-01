import { InternalApiError } from '@tuturuuu/internal-api';

/** What the buyer reads when starting a checkout fails. */
export function checkoutErrorMessage(
  error: unknown,
  t: (key: 'checkoutError' | 'checkoutItemUnavailable') => string
): string {
  if (
    error instanceof InternalApiError &&
    error.code === 'checkout_item_unavailable'
  ) {
    return t('checkoutItemUnavailable');
  }
  return error instanceof Error && error.message
    ? error.message
    : t('checkoutError');
}
