/**
 * Apps under the strict canonical apex-cutover contract: strict document
 * navigation only, leading /en preserved, trailing slashes collapsed in one
 * hop, raw query preserved byte-for-byte, and canary 307 default when no
 * explicit `<APP>_LEGACY_REDIRECT_STATUS` variable is set.
 */
export const STRICT_CANONICAL_REDIRECT_APPS = new Set([
  'chat',
  'cms',
  'external',
  'inventory',
  'pay',
  'playground',
  'research',
  'store',
  'storefront',
  'storefronts',
  'stores',
  'track',
  'workspace',
]);

/**
 * Shared default legacy redirect status used by both the redirect Worker
 * (`apps/gateway/src/subdomain-redirect.ts`) and the release renderer
 * (`scripts/active-app-mounts.mjs`). Tasks and strict canonical cutover apps
 * default to `'307'`; earlier serving hosts default to `'301'`.
 */
export function defaultLegacyRedirectStatus(app) {
  const normalized = String(app ?? '')
    .trim()
    .toLowerCase();
  return normalized === 'tasks' ||
    STRICT_CANONICAL_REDIRECT_APPS.has(normalized)
    ? '307'
    : '301';
}
