import { appUrl } from '@tuturuuu/start-bridge/app-url';

/**
 * Allowlist for a shared form code in a URL path. Generated codes are 12
 * characters from an alphanumeric alphabet; the bounds also admit older codes
 * while rejecting separators, dots, percent escapes and control characters.
 */
export const SHARE_CODE_PATTERN = /^[A-Za-z0-9_-]{6,32}$/u;

/**
 * Whether a form's public link works: the share code exists and the form is
 * published with no unsaved edits, because the public page reads the saved
 * record.
 */
export function canCopyShareLink(
  shareCode: string | null | undefined,
  status: string | undefined,
  isDirty: boolean
) {
  return !!shareCode && status === 'published' && !isDirty;
}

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
