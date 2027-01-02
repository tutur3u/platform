import { isVersion } from './downloads.mjs';

export const NIGHTLY = '/desktop/nightly/';
export const IMAGE = 'Tuturuuu-Nightly-macos-arm64.dmg';
export const ZIP = 'Tuturuuu-Nightly-macos-arm64.zip';

/**
 * The app in this zip can't update itself once the switch in Stable has
 * installed it. A missing zip withdraws that offer, and the image stays.
 */
const WITHDRAWN = `1.1.26123102/${ZIP}`;

const pointer = (name) => ({
  key: `current/${name}`,
  type: 'application/json',
  cache: 'no-store',
});

export function describeNightly(path) {
  if (path === 'latest.json') return pointer('latest.json');
  if (path === 'latest/releases.json') return pointer('releases.json');
  if (path === WITHDRAWN) return null;
  const [version, name, ...rest] = path.split('/');
  if (rest.length || !isVersion(version) || ![IMAGE, ZIP].includes(name))
    return null;
  return {
    key: `fixed/${path}`,
    type: name === IMAGE ? 'application/x-apple-diskimage' : 'application/zip',
    cache: 'public, max-age=31536000, immutable, no-transform',
  };
}
