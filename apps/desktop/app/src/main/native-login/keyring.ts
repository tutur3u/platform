import { safeStorage } from 'electron';
import type { ActiveAccount } from '../active-account.ts';
import { HAS_OWN_LOGIN } from './on.ts';

type Backend = () => string;

/**
 * Whether the system has a safe place for the key that the app's cookies are
 * encrypted with. Linux may have none: Chromium then uses a key that everybody
 * knows. Only to ask once the app is ready.
 */
export function isKeyringSafe(
  platform: string = process.platform,
  backend: Backend = () => safeStorage.getSelectedStorageBackend()
): boolean {
  if (platform !== 'linux') return true;
  try {
    return !['basic_text', 'unknown'].includes(backend());
  } catch {
    return false;
  }
}

/** Without a safe place the sign-in lives in memory and ends with the app. */
export function keepSignInSafe(
  account: Pick<ActiveAccount, 'keepInMemory'>,
  isSafe = isKeyringSafe(),
  hasOwnLogin: boolean = HAS_OWN_LOGIN
): void {
  if (isSafe || !hasOwnLogin) return;
  account.keepInMemory().catch(() => {
    console.warn('[sign-in] An older sign-in could not be removed');
  });
}
