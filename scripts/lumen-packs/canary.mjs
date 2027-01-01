import { isVersion } from './downloads.mjs';

export const CANARY = '/desktop/canary/';
export const ZIP = 'Tuturuuu-Canary-macos-arm64.zip';

/** Every answer depends on who asks, so no cache may keep one. */
const PRIVATE = 'private, no-store, no-transform';

export function describeCanary(path) {
  if (path === 'latest/releases.json')
    return {
      key: 'current/releases.json',
      type: 'application/json',
      cache: PRIVATE,
    };
  const [version, name, ...rest] = path.split('/');
  if (rest.length || !isVersion(version) || name !== ZIP) return null;
  return { key: `fixed/${path}`, type: 'application/zip', cache: PRIVATE };
}
