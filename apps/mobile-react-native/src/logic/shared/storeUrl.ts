import { parseHttpUrl } from './url';

export type StorePlatform = 'ios' | 'android';

const STORE_HOSTS: Readonly<Record<StorePlatform, string>> = {
  ios: 'apps.apple.com',
  android: 'play.google.com',
};

/**
 * The address of the platform's own store, or null. The phone opens it, so
 * no other host is accepted.
 */
export function resolveStoreUrl(
  platform: StorePlatform | 'unknown',
  value: string | null | undefined
): string | null {
  const url = parseHttpUrl(value);
  if (platform === 'unknown' || url === null) return null;
  const isStore =
    url.scheme === 'https' &&
    url.port === null &&
    url.host.toLowerCase() === STORE_HOSTS[platform];
  return isStore ? url.href : null;
}
