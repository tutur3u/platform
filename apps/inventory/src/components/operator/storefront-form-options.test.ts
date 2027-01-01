import { InternalApiError } from '@tuturuuu/internal-api/client';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import vi from '../../../messages/vi.json';
import {
  getStorefrontCurrencyErrorKey,
  getStorefrontCurrencyOptions,
} from './storefront-form-options';

const codes = (current?: string) =>
  getStorefrontCurrencyOptions(current).map((option) => option.value);

describe('storefront currency choice', () => {
  it('does not offer ISK and UGX, but keeps the current currency', () => {
    expect(codes()).toEqual(expect.arrayContaining(['EUR', 'USD', 'VND']));
    expect(codes()).not.toContain('ISK');
    expect(codes()).not.toContain('UGX');
    expect(codes('ISK')).toContain('ISK');
    expect(codes('ISK')).not.toContain('UGX');
  });

  it.each([
    ['storefront_currency_changed', 'changed'],
    ['storefront_currency_has_prices', 'hasPrices'],
    ['storefront_currency_unsupported', 'unsupported'],
  ] as const)('explains %s in both languages', (code, key) => {
    expect(
      getStorefrontCurrencyErrorKey(new InternalApiError('no', 409, code))
    ).toBe(`storefrontCurrencyErrors.${key}`);
    for (const messages of [en, vi]) {
      expect(
        messages.inventory.operator.forms.storefrontCurrencyErrors[key]
      ).toBeTruthy();
    }
  });

  it('leaves other failures to the general message', () => {
    expect(getStorefrontCurrencyErrorKey(new Error('offline'))).toBeNull();
    expect(
      getStorefrontCurrencyErrorKey(new InternalApiError('no', 500))
    ).toBeNull();
  });
});
