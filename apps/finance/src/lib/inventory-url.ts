import {
  getAppProductionBaseUrl,
  joinAppUrl,
} from '@tuturuuu/utils/app-mounts';
import { resolveInternalAppUrl } from '@tuturuuu/utils/app-url';
import {
  getInternalAppDomainByUrl,
  getLocalInternalAppUrl,
} from '@tuturuuu/utils/internal-domains';

type SearchParamValue = string | string[] | undefined;

/**
 * An override is used only when it is a registered Inventory origin without
 * credentials, over https (or loopback outside production). This matches the
 * origin check Finance applies before forwarding promotion mutations.
 */
function isTrustedInventoryOrigin(value: string | undefined) {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const isLoopback =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '[::1]' ||
    url.hostname.endsWith('.localhost');
  return (
    getInternalAppDomainByUrl(value)?.name === 'inventory' &&
    !url.username &&
    !url.password &&
    (url.protocol === 'https:' ||
      (process.env.NODE_ENV !== 'production' && isLoopback))
  );
}

/**
 * Inventory's origin as seen from Finance. Only Inventory-specific variables
 * are candidates: Finance's own `NEXT_PUBLIC_APP_URL`/`BASE_URL` point at
 * Finance and must never be mistaken for Inventory.
 */
export function getInventoryAppUrl() {
  const isProduction = process.env.NODE_ENV === 'production';
  const subdomainUrl = resolveInternalAppUrl({
    appName: 'inventory',
    candidates: [
      process.env.INVENTORY_APP_URL,
      process.env.NEXT_PUBLIC_INVENTORY_APP_URL,
    ].filter(isTrustedInventoryOrigin),
    fallback: isProduction
      ? 'https://inventory.tuturuuu.com'
      : getLocalInternalAppUrl('inventory', 'http://localhost:7815'),
  });

  // Follow Inventory's shared-origin mount (/inventory) when it is active.
  return isProduction
    ? getAppProductionBaseUrl('inventory', subdomainUrl)
    : subdomainUrl;
}

/**
 * Promotions are managed in Inventory. Builds the Inventory promotions URL for
 * a Finance workspace segment and keeps the caller's query string. The
 * workspace segment is encoded, so the target always stays on Inventory.
 */
export function getInventoryPromotionsUrl(
  workspaceSegment: string,
  searchParams: Record<string, SearchParamValue> = {}
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry !== undefined) query.append(key, entry);
    }
  }
  const search = query.size > 0 ? `?${query.toString()}` : '';

  return joinAppUrl(
    getInventoryAppUrl(),
    `/${encodeURIComponent(workspaceSegment)}/promotions${search}`
  );
}
