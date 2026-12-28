export const DOWNLOADS = '/lumen/download/';

const YEAR = 'public, max-age=31536000, immutable, no-transform';
const SHORT = 'public, max-age=300, no-transform';
const TEXT = 'text/plain; charset=utf-8';
const PROGRAM = 'application/octet-stream';
const DISK_IMAGE = 'Lumen-macos-arm64.dmg';

/** Every file of one release, with the type it is sent as. */
export const TYPES = {
  [DISK_IMAGE]: 'application/x-apple-diskimage',
  'Lumen-macos-arm64.zip': 'application/zip',
  VERSION: TEXT,
  'install.ps1': TEXT,
  'install.sh': TEXT,
  'lumen-darwin-arm64': PROGRAM,
  'lumen-linux-arm64': PROGRAM,
  'lumen-linux-x64': PROGRAM,
  'lumen-windows-x64.exe': PROGRAM,
  'releases.json': 'application/json',
  SHA256SUMS: TEXT,
  'SHA256SUMS.sig': TEXT,
};

const VERSION = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/u;
export const isVersion = (value) =>
  typeof value === 'string' && VERSION.test(value);

export const LATEST = {
  key: 'current/latest.json',
  type: 'application/json',
  cache: SHORT,
};

/**
 * The newest version, for the download page and for every Lumen from 0.7.3 on.
 * `LATEST` is for the ones before and stays at 0.7.3.
 */
export const NEWEST = { ...LATEST, key: 'current/latest-2.json' };

/** Reads either of the two, which is exactly `{"version":"X.Y.Z"}`, or returns null. */
export function latestVersion(text) {
  const value = JSON.parse(text);
  return Object.keys(value ?? {}).join() === 'version' &&
    isVersion(value.version)
    ? value.version
    : null;
}

/** Describes one public path below the prefix, or returns null. */
export function describeDownload(path) {
  if (path === 'latest.json') return LATEST;
  if (path === 'latest-2.json') return NEWEST;
  // The download page links to this name, so it must not carry a version.
  if (path === `latest/${DISK_IMAGE}`)
    return {
      ...NEWEST,
      follow(text) {
        const version = latestVersion(text);
        return version && `${DOWNLOADS}${version}/${DISK_IMAGE}`;
      },
    };
  const [version, name, ...rest] = path.split('/');
  if (rest.length || !isVersion(version) || !Object.hasOwn(TYPES, name ?? ''))
    return null;
  return { key: `fixed/${path}`, type: TYPES[name], cache: YEAR };
}
