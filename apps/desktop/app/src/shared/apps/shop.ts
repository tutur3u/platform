/**
 * The name of a shop, as it stands in the shop's address. The page and the main
 * process both read this rule; what counts is the check in the main process.
 */

/** The website's own rule, from `packages/inventory-core` (`commerce/schemas.ts`). */
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHORTEST = 2;
const LONGEST = 100;

/** Pages of the website that stand where a shop's name would. */
export const NO_SHOPS: readonly string[] = [
  'api',
  'en',
  'login',
  'logout',
  'orders',
  'store',
  'verify-token',
  'vi',
];

export const isShopName = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length >= SHORTEST &&
  value.length <= LONGEST &&
  NAME.test(value) &&
  !NO_SHOPS.includes(value);

/** Where the website shows shops, each with what stands before the name. */
const SHOPS_AT: Readonly<Record<string, readonly string[]>> = {
  'store.tuturuuu.com': [],
  'storefront.tuturuuu.com': [],
  'tuturuuu.com': ['storefront'],
};

/** The name in a link to a shop. Null for every other link. */
function shopInLink(text: string): string | null {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const before = Object.hasOwn(SHOPS_AT, url.hostname)
    ? SHOPS_AT[url.hostname]
    : undefined;
  if (!before || !['https:', 'http:'].includes(url.protocol)) return null;
  if (url.port || url.username || url.password) return null;
  const path = url.pathname.split('/').filter(Boolean);
  for (const part of before) if (path.shift() !== part) return null;
  if (path[0] === 'en' || path[0] === 'vi') path.shift();
  // An older form of the address.
  if (path[0] === 'store') path.shift();
  const [name] = path;
  return isShopName(name) ? name : null;
}

/** What somebody has typed or pasted: a shop's name, or why there is none. */
export type TypedShop =
  | { is: 'nothing' }
  | { is: 'shop'; name: string }
  | { is: 'no-name' }
  | { is: 'other-link' };

export function typedShop(typed: string): TypedShop {
  const text = typed.trim();
  if (!text) return { is: 'nothing' };
  if (/[/.:]/.test(text)) {
    const name = shopInLink(text);
    return name === null ? { is: 'other-link' } : { is: 'shop', name };
  }
  const name = text.toLowerCase();
  return isShopName(name) ? { is: 'shop', name } : { is: 'no-name' };
}
