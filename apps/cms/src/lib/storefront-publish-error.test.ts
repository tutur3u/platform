import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import vi from '../../messages/vi.json';
import { getStorefrontPublishErrorKey } from './storefront-publish-error';

describe('getStorefrontPublishErrorKey', () => {
  it.each([
    ['currency_mismatch', 'epm.storefront_publish_currency_mismatch'],
    ['currency_unsupported', 'epm.storefront_publish_currency_unsupported'],
    ['no_storefront', 'epm.storefront_publish_no_storefront'],
    ['price_conflict', 'epm.storefront_publish_price_conflict'],
    ['price_missing', 'epm.storefront_publish_price_missing'],
    ['price_unavailable', 'epm.storefront_publish_price_unavailable'],
    [undefined, 'epm.storefront_publish_failed'],
    ['toString', 'epm.storefront_publish_failed'],
  ])('explains %s in English and Vietnamese', (code, key) => {
    expect(getStorefrontPublishErrorKey(code)).toBe(key);

    const name = key.replace('epm.', '') as 'storefront_publish_failed';
    const english = en['external-projects'].epm[name];
    const vietnamese = vi['external-projects'].epm[name];
    expect(english).toBeTruthy();
    expect(vietnamese).toBeTruthy();
    expect(vietnamese).not.toBe(english);
  });
});
