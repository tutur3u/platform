import {
  installedMacosMarker,
  ledgerBuild,
  type MacosHoldPolicy,
  withholdDesktopDownloads,
} from './desktop-download-holds';

export const DESKTOP_REPOSITORY = 'tutur3u/platform';
export const DESKTOP_PLATFORMS = ['windows', 'macos', 'linux'] as const;
export const DESKTOP_PACKAGES = {
  windows: {
    name: 'Tuturuuu-windows-x64-setup.exe',
    architecture: 'x64',
    minimumOs: '10',
  },
  macos: {
    name: 'Tuturuuu-macos-universal.dmg',
    architecture: 'universal',
    minimumOs: '13.5',
  },
  linux: {
    name: 'Tuturuuu-linux-x64.deb',
    architecture: 'x64',
    minimumOs: '24.04',
  },
} as const;

export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number];
export type DesktopPackageArchitecture =
  (typeof DESKTOP_PACKAGES)[DesktopPlatform]['architecture'];
export type DesktopDownload = {
  platform: DesktopPlatform;
  architecture: DesktopPackageArchitecture;
  minimumOs: string;
  unsigned: boolean;
  tag: string;
  releaseUrl: string;
  url: string;
  size: number | null;
  sha256: string;
  // macOS only: the disk image SHA-256 named by the publisher's
  // installed-launch marker on this release.
  installVerified?: string;
};
export type DesktopRelease = {
  tag: string;
  url: string;
  downloads: DesktopDownload[];
};

// Tags are desktop-v<version>-<build> on the shared release train. Older
// betas used desktop-v<version> or appended the CI run ID.
export const DESKTOP_TAG_PATTERN = /^desktop-v\d+\.\d+\.\d+(?:-\d+)?$/;
const PACKAGE_NAMES: ReadonlySet<unknown> = new Set(
  Object.values(DESKTOP_PACKAGES).map(({ name }) => name)
);
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

// Every package of a published release, withheld ones included. `rejected`
// counts packages whose metadata does not verify; they are never listed and do
// not hide the others. A release holding any other file did not come from the
// release workflow, so it reads as no release. Never turns arbitrary provider
// data into a redirect or download link.
export function readDesktopPackages(
  value: unknown
): (DesktopRelease & { rejected: number }) | null {
  const release = object(value);
  if (
    release?.draft !== false ||
    release.prerelease !== true ||
    typeof release.tag_name !== 'string' ||
    !DESKTOP_TAG_PATTERN.test(release.tag_name) ||
    !Array.isArray(release.assets)
  )
    return null;
  const tag = release.tag_name;
  const base = `https://github.com/${DESKTOP_REPOSITORY}/releases`;
  if (release.html_url !== `${base}/tag/${tag}`) return null;
  const assets = release.assets.map(object);
  if (!assets.every((asset) => PACKAGE_NAMES.has(asset?.name))) return null;
  const downloads: DesktopDownload[] = [];
  let rejected = 0;
  for (const platform of DESKTOP_PLATFORMS) {
    const { name, architecture, minimumOs } = DESKTOP_PACKAGES[platform];
    const matches = assets.filter((asset) => asset?.name === name);
    if (matches.length === 0) continue;
    const asset = matches[0];
    const url = `${base}/download/${tag}/${name}`;
    if (
      matches.length !== 1 ||
      asset?.state !== 'uploaded' ||
      asset.browser_download_url !== url ||
      typeof asset.size !== 'number' ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      typeof asset.digest !== 'string' ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest)
    ) {
      rejected += 1;
      continue;
    }
    const marked =
      platform === 'macos' ? installedMacosMarker(release.body, tag) : null;
    downloads.push({
      platform,
      architecture,
      minimumOs,
      unsigned:
        platform === 'windows' &&
        typeof release.body === 'string' &&
        /^- Windows packages are UNSIGNED for now\./m.test(release.body),
      tag,
      releaseUrl: `${base}/tag/${tag}`,
      url,
      size: asset.size,
      sha256: asset.digest.slice(7),
      ...(marked ? { installVerified: marked } : {}),
    });
  }
  return { tag, url: `${base}/tag/${tag}`, downloads, rejected };
}

// The packages of a release the site may offer, or null when it has none.
export function parseDesktopRelease(
  value: unknown,
  policy?: MacosHoldPolicy
): DesktopRelease | null {
  const packages = readDesktopPackages(value);
  if (!packages?.downloads.length) return null;
  const { tag, url, downloads } = packages;
  return withholdDesktopDownloads({ tag, url, downloads }, policy);
}

export function findDesktopRelease(
  value: unknown,
  policy?: MacosHoldPolicy
): DesktopRelease | null {
  if (!Array.isArray(value)) return null;
  const releases = value
    .map((release) => parseDesktopRelease(release, policy))
    .filter((release) => release !== null);
  const latest = releases[0];
  if (!latest) return null;
  const platforms = new Map<DesktopPlatform, DesktopDownload>();
  for (const release of releases) {
    for (const download of release.downloads) {
      const previous = platforms.get(download.platform);
      if (!previous) platforms.set(download.platform, download);
      // A rerun of an older commit can publish after a newer build, so a
      // macOS package never replaces a higher offered build.
      else if (
        download.platform === 'macos' &&
        (ledgerBuild(download.tag) ?? 0) > (ledgerBuild(previous.tag) ?? 0)
      )
        platforms.set(download.platform, download);
    }
  }
  return { ...latest, downloads: [...platforms.values()] };
}
