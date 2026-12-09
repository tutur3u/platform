import { appUrl } from '@tuturuuu/start-bridge/app-url';

/**
 * Allowlist for a shared form code in a URL path. Generated codes are 12
 * characters from an alphanumeric alphabet; the bounds also admit older codes
 * while rejecting separators, dots, percent escapes and control characters.
 */
export const SHARE_CODE_PATTERN = /^[A-Za-z0-9_-]{6,32}$/u;

/** App-relative path of the public form-filling page. */
export function getSharedFormPath(shareCode: string) {
  return `/f/${shareCode}`;
}

/**
 * Absolute public link for a form, including the app base when the app is
 * served under `tuturuuu.com/forms`. Pass `origin` outside the browser.
 */
export function getSharedFormLink(shareCode: string, origin?: string | URL) {
  return appUrl(getSharedFormPath(shareCode), origin);
}
