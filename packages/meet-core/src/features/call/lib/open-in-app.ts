/**
 * Choosing between the Tuturuuu app and the browser for a Meet room link.
 *
 * The app claims `https://tuturuuu.com/meet/r/{code}` (iOS universal links
 * and Android App Links). A room link that still opens in a phone browser
 * offers the app once; the choice is remembered on this device. A link with
 * an opt-out parameter (`native=0`, `openInBrowser=1`, ...) always stays in
 * the browser: the iOS association excludes it and the app hands it back.
 * Desktop browsers have no installed handler to open, so they get no offer.
 */

export const MEET_APP_PACKAGE = 'com.tuturuuu.app.mobile';
export const MEET_APP_HOST = 'tuturuuu.com';
export const MEET_OPEN_IN_STORAGE_KEY = 'tuturuuu-meet-open-in';

export type MeetOpenInChoice = 'app' | 'browser';
export type MeetAppPlatform = 'ios' | 'android';

const ROOM_PATH = /^(?:\/meet)?(?:\/(?:en|vi))?\/r\/([a-z0-9-]{6,80})\/?$/;
const OPT_OUT_KEYS = [
  'app',
  'native',
  'nativeApp',
  'openInApp',
  'openInBrowser',
];
const OPT_OUT_VALUES = new Set(['0', 'false', 'no', 'browser', 'external']);
const ASSOCIATED_HOSTS = new Set([MEET_APP_HOST, `www.${MEET_APP_HOST}`]);

export function meetAppPlatform(userAgent: string): MeetAppPlatform | null {
  if (/\bAndroid\b/i.test(userAgent)) return 'android';
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return 'ios';
  return null;
}

/** Matches the app's own opt-out rule, so both sides agree on a link. */
export function hasNativeOptOut(url: URL) {
  return OPT_OUT_KEYS.some((key) => {
    const value = url.searchParams.get(key)?.trim().toLowerCase();
    if (value === undefined) return false;
    return (
      OPT_OUT_VALUES.has(value) || (key === 'openInBrowser' && value === '1')
    );
  });
}

/** The same page, marked to stay in the browser. */
export function browserOnlyUrl(url: URL) {
  const next = new URL(url);
  next.searchParams.set('native', '0');
  return next.toString();
}

/**
 * Where "Open in app" goes for this page, or null when there is nothing to
 * offer. Android opens the app by package and falls back to this page in the
 * browser. iOS follows the universal link, which only fires across domains:
 * on the associated domain itself the system already chose the browser.
 */
export function meetAppLink(
  url: URL,
  userAgent: string
): { platform: MeetAppPlatform; href: string } | null {
  const platform = meetAppPlatform(userAgent);
  if (!platform || hasNativeOptOut(url)) return null;
  const code = ROOM_PATH.exec(url.pathname)?.[1];
  if (!code) return null;
  const path = `/meet/r/${code}`;
  if (platform === 'android')
    return {
      platform,
      href: `intent://${MEET_APP_HOST}${path}#Intent;scheme=https;package=${MEET_APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(browserOnlyUrl(url))};end`,
    };
  if (ASSOCIATED_HOSTS.has(url.hostname)) return null;
  return { platform, href: `https://${MEET_APP_HOST}${path}` };
}

export function parseOpenInChoice(value: unknown): MeetOpenInChoice | null {
  return value === 'app' || value === 'browser' ? value : null;
}
