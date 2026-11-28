/** Canonical path of the Upskii live-class Meet consent page. */
export const UPSKII_LIVE_CLASS_PERMISSION_PATH =
  '/integrations/upskii/live-class-permission';

/** Earlier path, kept as a permanent redirect for links Upskii already sent. */
export const LEGACY_UPSKII_LIVE_CLASS_PERMISSION_PATH =
  '/upskii/live-class-permission';

/** The localized consent page for one link (English has no prefix). */
export function upskiiLiveClassPermissionPath(locale: string, linkId: string) {
  const prefix = locale === 'vi' ? '/vi' : '';
  return `${prefix}${UPSKII_LIVE_CLASS_PERMISSION_PATH}?link=${encodeURIComponent(linkId)}`;
}

/**
 * Permanent (308) redirects from the earlier consent path, with and without a
 * locale prefix. Next.js carries the query string to the destination.
 */
export function createUpskiiLiveClassPermissionRedirects() {
  return [
    {
      source: LEGACY_UPSKII_LIVE_CLASS_PERMISSION_PATH,
      destination: UPSKII_LIVE_CLASS_PERMISSION_PATH,
      permanent: true,
    },
    {
      source: `/:locale(en|vi)${LEGACY_UPSKII_LIVE_CLASS_PERMISSION_PATH}`,
      destination: `/:locale${UPSKII_LIVE_CLASS_PERMISSION_PATH}`,
      permanent: true,
    },
  ];
}
