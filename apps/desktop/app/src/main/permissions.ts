import { APP_ORIGIN, MEET_ORIGIN } from './config.ts';
import { isFirstPartyUrl } from './url-policy.ts';

/**
 * Screen capture is left out and never allowed by a permission alone. Electron
 * reports the old `getUserMedia` capture under the same name as
 * `getDisplayMedia`, and it records without a picker: see screen-share/share.ts.
 */
const MEET_PERMISSIONS = new Set(['media', 'fullscreen']);
/** Writing plain or sanitized content; reading the clipboard stays denied. */
const FIRST_PARTY_PERMISSIONS = new Set(['clipboard-sanitized-write']);
/** The Meet mount on tuturuuu.com, with or without a locale prefix. */
const MEET_PATH = /^(?:\/(?:en|vi))?\/meet(?:\/|$)/;

export function isMeetPage(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.origin === MEET_ORIGIN) return true;
  return url.origin === APP_ORIGIN && MEET_PATH.test(url.pathname);
}

export type PermissionQuery = {
  permission: string;
  /** Address of the top-level page; it follows client-side navigation. */
  pageUrl: string | undefined;
  /** Address or origin of the frame that asks. */
  requestingUrl: string | undefined;
};

/**
 * Camera, microphone and fullscreen on a Meet page, and copying to the
 * clipboard on any first-party page, asked for by that page's own origin.
 * Everything else is denied, embedded frames from other origins included.
 */
export function isPermissionAllowed({
  permission,
  pageUrl,
  requestingUrl,
}: PermissionQuery): boolean {
  if (!pageUrl || !requestingUrl) return false;
  const pageAllowed =
    (MEET_PERMISSIONS.has(permission) && isMeetPage(pageUrl)) ||
    (FIRST_PARTY_PERMISSIONS.has(permission) && isFirstPartyUrl(pageUrl));
  if (!pageAllowed) return false;
  try {
    return new URL(requestingUrl).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}
