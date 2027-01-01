import { InternalApiError } from '@tuturuuu/internal-api';
import { describe, expect, it } from 'vitest';
import { checkoutErrorMessage } from './checkout-error-message';

const t = (key: string) => key;

describe('checkoutErrorMessage', () => {
  it('names an item that cannot be sold', () => {
    const error = new InternalApiError(
      'refused',
      409,
      'checkout_item_unavailable'
    );
    expect(checkoutErrorMessage(error, t)).toBe('checkoutItemUnavailable');
  });

  it('shows other messages as they are, or a general one', () => {
    expect(checkoutErrorMessage(new Error('Sold out'), t)).toBe('Sold out');
    expect(checkoutErrorMessage(null, t)).toBe('checkoutError');
  });
});
