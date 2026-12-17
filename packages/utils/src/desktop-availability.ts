import {
  ledgerBuild,
  MACOS_HOLD_POLICY,
  type MacosHoldPolicy,
} from './desktop-download-holds';
import {
  DESKTOP_PACKAGES,
  DESKTOP_REPOSITORY,
  type DesktopRelease,
  findDesktopRelease,
  readDesktopPackages,
} from './desktop-downloads';
import { readReleaseStatusHeader } from './release-status-header';

// Public JSON the desktop release pipeline publishes. It is served as a
// release asset, so reading it does not use GitHub's REST API quota.
export const DESKTOP_STATUS_URL = `https://github.com/${DESKTOP_REPOSITORY}/releases/download/app-release-status/desktop.json`;

export type MacosDownloadAvailability =
  | { state: 'offered'; tag: string; url: string; sha256: string }
  // `withdrawn`: a release was pulled on purpose. `unproven`: no published
  // build carries proof that its installed copy launched.
  | { state: 'withheld'; reason: 'withdrawn' | 'unproven' }
  // The status document is missing, unreadable, or not a full list, so another
  // source may still hold a proven build.
  | { state: 'unknown' };

export type DesktopStatusDownloads = {
  release: DesktopRelease | null;
  // The document lists the newest package of every platform, so a platform
  // it omits has no published package.
  complete: boolean;
  macos: MacosDownloadAvailability;
  // The document names a macOS package, so it decides which of them may be
  // offered. True also when the list is not full or the package is unreadable.
  macosListed: boolean;
};

const UNKNOWN: DesktopStatusDownloads = {
  release: null,
  complete: false,
  macos: { state: 'unknown' },
  macosListed: false,
};

// Reads every desktop package the status document offers. `desktopRelease` is
// the release the status describes; `desktopReleases` lists earlier releases
// that still hold the newest package of a platform.
export function readDesktopStatus(
  document: unknown,
  policy: MacosHoldPolicy = MACOS_HOLD_POLICY
): DesktopStatusDownloads {
  const header = readReleaseStatusHeader(document, 'desktop', 'github-release');
  if (!header) return UNKNOWN;
  const { version, build, status } = header;
  const { desktopRelease, desktopReleases } = status;
  if (
    !desktopRelease ||
    typeof desktopRelease !== 'object' ||
    !('tag_name' in desktopRelease) ||
    desktopRelease.tag_name !== `desktop-v${version}-${build}`
  )
    return UNKNOWN;

  const current = readDesktopPackages(desktopRelease);
  const listed: unknown[] | null = Array.isArray(desktopReleases)
    ? desktopReleases
    : null;
  const earlier = (listed ?? [])
    .flatMap((value) => {
      const packages = readDesktopPackages(value);
      const number = packages && ledgerBuild(packages.tag);
      return packages && number && number < build
        ? [{ value, packages, number }]
        : [];
    })
    .sort((a, b) => b.number - a.number);
  const readable = [
    ...(current ? [current] : []),
    ...earlier.map(({ packages }) => packages),
  ];
  // Unreadable data says nothing about a platform, so it never counts as a
  // full list.
  const complete =
    listed !== null &&
    readable.length === listed.length + 1 &&
    readable.every(
      ({ downloads, rejected }) => downloads.length > 0 && rejected === 0
    );
  const release = findDesktopRelease(
    [desktopRelease, ...earlier.map(({ value }) => value)],
    policy
  );

  const macosListed = JSON.stringify([
    desktopRelease,
    desktopReleases,
  ]).includes(DESKTOP_PACKAGES.macos.name);
  const offered = release?.downloads.find(
    ({ platform }) => platform === 'macos'
  );
  if (offered)
    return {
      release,
      complete,
      macos: {
        state: 'offered',
        tag: offered.tag,
        url: offered.url,
        sha256: offered.sha256,
      },
      macosListed,
    };

  const published = readable
    .flatMap(({ downloads }) => downloads)
    .filter(({ platform }) => platform === 'macos');
  return {
    release,
    complete,
    macos: complete
      ? {
          state: 'withheld',
          reason: published.some(({ tag }) => policy.heldTags.has(tag))
            ? 'withdrawn'
            : 'unproven',
        }
      : { state: 'unknown' },
    macosListed,
  };
}

// Whether the macOS installer is offered right now, or why not. Pass the
// parsed JSON from DESKTOP_STATUS_URL, or null when it could not be read.
export function getMacosDownloadAvailability(
  document: unknown
): MacosDownloadAvailability {
  return readDesktopStatus(document).macos;
}
