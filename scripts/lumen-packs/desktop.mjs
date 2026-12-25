import { isVersion, LATEST } from './downloads.mjs';

export const DESKTOP = '/desktop/download/';

/**
 * The only app that is published here, never a preview of it. Installed copies
 * of Lumen look for exactly this one.
 */
export const APP = { name: 'Tuturuuu', id: 'com.tuturuuu.desktop' };

/**
 * The public files of one version of Tuturuuu for Mac. Installed copies of Lumen
 * hold the address of the zip, so these names never change.
 */
export const FILES = {
  image: {
    name: 'Tuturuuu-macos-arm64.dmg',
    type: 'application/x-apple-diskimage',
  },
  zip: { name: 'Tuturuuu-macos-arm64.zip', type: 'application/zip' },
};

const typeOf = (name) =>
  Object.values(FILES).find((file) => file.name === name)?.type;

/** The list of updates that installed copies of the app read. */
export const FEED = { ...LATEST, key: 'current/releases.json' };

/** The version that latest.json names, or null when it names none. */
export function newestVersion(text) {
  const version = JSON.parse(text)?.version;
  return isVersion(version) ? version : null;
}
/** The version that the list of updates names, or null when it names none. */
export function feedVersion(text) {
  const version = JSON.parse(text)?.currentRelease;
  return isVersion(version) ? version : null;
}

/** The file that a path below `latest/` asks for, or null. */
export function newestFile(path) {
  const name = path.startsWith('latest/') ? path.slice('latest/'.length) : '';
  return typeOf(name) ? name : null;
}

/** Describes one public path below the prefix, or returns null. */
export function describeDesktop(path) {
  if (path === 'latest.json') return LATEST;
  if (path === 'latest/releases.json') return FEED;
  const [version, name, ...rest] = path.split('/');
  const type = typeOf(name);
  if (rest.length || !isVersion(version) || !type) return null;
  return {
    key: `fixed/${path}`,
    type,
    cache: 'public, max-age=31536000, immutable, no-transform',
  };
}
