export type StorefrontPublishErrorCode =
  | 'price_conflict'
  | 'price_missing'
  | 'price_unavailable';

const PRICE_MESSAGE_KEYS = {
  price_conflict: 'epm.storefront_publish_price_conflict',
  price_missing: 'epm.storefront_publish_price_missing',
  price_unavailable: 'epm.storefront_publish_price_unavailable',
} as const satisfies Record<StorefrontPublishErrorCode, string>;

export type StorefrontPublishErrorKey =
  | 'epm.storefront_publish_failed'
  | (typeof PRICE_MESSAGE_KEYS)[StorefrontPublishErrorCode];

/** Message key (in `external-projects`) for a refused storefront publish. */
export function getStorefrontPublishErrorKey(
  code: unknown
): StorefrontPublishErrorKey {
  return typeof code === 'string' && Object.hasOwn(PRICE_MESSAGE_KEYS, code)
    ? PRICE_MESSAGE_KEYS[code as StorefrontPublishErrorCode]
    : 'epm.storefront_publish_failed';
}
