export type StorefrontPublishErrorCode =
  | 'currency_mismatch'
  | 'currency_unsupported'
  | 'no_storefront'
  | 'price_conflict'
  | 'price_missing'
  | 'price_unavailable';

const MESSAGE_KEYS = {
  currency_mismatch: 'epm.storefront_publish_currency_mismatch',
  currency_unsupported: 'epm.storefront_publish_currency_unsupported',
  no_storefront: 'epm.storefront_publish_no_storefront',
  price_conflict: 'epm.storefront_publish_price_conflict',
  price_missing: 'epm.storefront_publish_price_missing',
  price_unavailable: 'epm.storefront_publish_price_unavailable',
} as const satisfies Record<StorefrontPublishErrorCode, string>;

export type StorefrontPublishErrorKey =
  | 'epm.storefront_publish_failed'
  | (typeof MESSAGE_KEYS)[StorefrontPublishErrorCode];

/** Message key (in `external-projects`) for a refused storefront publish. */
export function getStorefrontPublishErrorKey(
  code: unknown
): StorefrontPublishErrorKey {
  return typeof code === 'string' && Object.hasOwn(MESSAGE_KEYS, code)
    ? MESSAGE_KEYS[code as StorefrontPublishErrorCode]
    : 'epm.storefront_publish_failed';
}
