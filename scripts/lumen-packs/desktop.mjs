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
export const NATIVE_FEED = { ...LATEST, key: 'native/releases.json' };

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

/**
 * The library sources that belong to a version, by the version that holds them.
 * The app asks for them under its own version, whatever its channel is. A Nightly
 * stands here only while it has the engine and the Electron of that version.
 */
const LIBRARIES = new Map([
  ['1.1.0', '1.1.0'],
  ['1.1.1', '1.1.0'],
  ['1.1.2', '1.1.0'],
  ['1.1.26123102', '1.1.0'],
  ['1.1.26123103', '1.1.0'],
  ['1.1.27010101', '1.1.0'],
]);

/** Describes one public path below the prefix, or returns null. */
export function describeDesktop(path) {
  if (path === 'latest.json') return LATEST;
  if (path === 'latest/releases.json') return FEED;
  if (path === NATIVE_FEED.key) return NATIVE_FEED;
  const [version, name, ...rest] = path.split('/');
  const source = LIBRARIES.has(version) && sourceType(name);
  const type = source || typeOf(name);
  if (rest.length || !isVersion(version) || !type) return null;
  return {
    key: `fixed/${source ? LIBRARIES.get(version) : version}/${name}`,
    type,
    cache: 'public, max-age=31536000, immutable, no-transform',
  };
}

// The immutable files referenced by the library kit and its supplement.
function sourceType(name) {
  if (name === 'webkit-source.json' || name === 'blink-source.json')
    return 'application/json; charset=utf-8';
  if (name === 'library-source.tar.gz' || name === 'ffmpeg-source.tar.gz')
    return 'application/gzip';
  if (
    /^library-source\.part00[1-8]$/u.test(name) ||
    /^webkit-source\.part00[1-4]$/u.test(name) ||
    /^blink-source\.part0(?:0[1-9]|1[0-6])$/u.test(name)
  )
    return 'application/octet-stream';
  return null;
}
