import {
  type MacosDownloadAvailability,
  readDesktopStatus,
} from '@tuturuuu/utils/desktop-availability';
import { readReleaseStatusHeader } from '@tuturuuu/utils/release-status-header';
import { isDesktopPlatformHeld } from './desktop-download-holds';
import { DESKTOP_REPOSITORY, type DesktopRelease } from './desktop-downloads';
import { readPublishedAt } from './published-at';

// Beta release facts the store pipeline publishes after each store verifies a
// build. `<platform>.json` on the `app-release-status` release points at the
// newest verified build and never moves backwards. Immutable
// `<platform>-<build>.json` records live on the
// `app-release-status-<platform>-<shard>` releases, which readers use while
// the pointer is being replaced.
export const RELEASE_STATUS_PLATFORMS = ['ios', 'android', 'desktop'] as const;
export type ReleaseStatusPlatform = (typeof RELEASE_STATUS_PLATFORMS)[number];

const STATUS_TAG = 'app-release-status';
const RELEASES = `https://github.com/${DESKTOP_REPOSITORY}/releases`;

const STORES: Record<ReleaseStatusPlatform, string> = {
  ios: 'testflight',
  android: 'google-play-internal',
  desktop: 'github-release',
};

export type BetaReleaseStatus = {
  version: string;
  build: number;
  // Short pipeline note from the label, such as "android fix".
  note: string | null;
  // When this build was published, if the status says so.
  publishedAt?: string;
  desktopRelease?: DesktopRelease;
  // Desktop only: the status lists every platform's newest package, so a
  // missing platform is known to have none.
  desktopComplete?: boolean;
  // Desktop only: whether the macOS installer is offered, or why not.
  macos?: MacosDownloadAvailability;
  // Desktop only: the status names macOS packages and holds their notes.
  macosListed?: boolean;
};

// `null` means that no beta build is published. `unknown` means that this could
// not be read, so a beta may well exist.
export type BetaReleaseLookup = BetaReleaseStatus | 'unknown' | null;

export type BetaReleaseStatuses = Record<
  ReleaseStatusPlatform,
  BetaReleaseLookup
>;

export const knownStatus = (status: BetaReleaseLookup) =>
  status === 'unknown' ? null : status;

export function releaseStatusUrl(platform: ReleaseStatusPlatform) {
  return `${RELEASES}/download/${STATUS_TAG}/${platform}.json`;
}

const NOTE = /^[\w .,/-]{1,60}$/u;

// The page shows the authoritative version and build fields. The label adds
// only an optional note, taken when the label is exactly
// "X.Y.Z (build B, note)" for this version and build.
function labelNote(label: unknown, version: string, build: number) {
  if (typeof label !== 'string') return null;
  const prefix = `${version} (build ${build}, `;
  if (!label.startsWith(prefix) || !label.endsWith(')')) return null;
  const note = label.slice(prefix.length, -1).trim();
  return NOTE.test(note) ? note : null;
}

// Accepts only a well-formed beta status for the expected platform and store,
// so a malformed or foreign file reads as "unavailable".
export function parseReleaseStatus(
  platform: ReleaseStatusPlatform,
  value: unknown
): BetaReleaseStatus | null {
  const header = readReleaseStatusHeader(value, platform, STORES[platform]);
  if (!header) return null;
  const { version, build, status } = header;
  const desktop = platform === 'desktop' ? readDesktopStatus(status) : null;
  const publishedAt = readPublishedAt(status.publishedAt);
  return {
    version,
    build,
    note: labelNote(status.label, version, build),
    ...(publishedAt ? { publishedAt } : {}),
    ...(desktop?.release ? { desktopRelease: desktop.release } : {}),
    ...(desktop
      ? {
          desktopComplete: desktop.complete,
          macos: desktop.macos,
          macosListed: desktop.macosListed,
        }
      : {}),
  };
}

// A per-build record keeps the notes and packages of its first snapshot, so it
// cannot show that a macOS package is still proven or that its list is still
// current. The page then reads both from GitHub instead.
export function asRecordedStatus(status: BetaReleaseStatus): BetaReleaseStatus {
  const { desktopRelease, ...rest } = status;
  if (!rest.macos) return status;
  const downloads =
    desktopRelease?.downloads.filter(
      ({ platform }) => !isDesktopPlatformHeld(platform)
    ) ?? [];
  const [newest] = downloads;
  return {
    ...rest,
    ...(newest
      ? {
          desktopRelease: {
            tag: newest.tag,
            url: newest.releaseUrl,
            downloads,
          },
        }
      : {}),
    desktopComplete: false,
    macos: { state: 'unknown' },
    macosListed: false,
  };
}

// Shard number of an `app-release-status-<platform>-<shard>` tag, or null.
// Matched by prefix with a fixed digit pattern, so the platform never becomes
// part of a regular expression.
function shardOf(tag: unknown, platform: ReleaseStatusPlatform) {
  if (!RELEASE_STATUS_PLATFORMS.includes(platform)) return null;
  const prefix = `${STATUS_TAG}-${platform}-`;
  if (typeof tag !== 'string' || !tag.startsWith(prefix)) return null;
  const shard = tag.slice(prefix.length);
  return /^\d{1,9}$/u.test(shard) ? Number(shard) : null;
}

// Shard release tags for a platform, highest shard first, from a
// `git/matching-refs/tags/app-release-status-` response.
export function shardTagsFromRefs(
  platform: ReleaseStatusPlatform,
  refs: unknown
): string[] {
  if (!Array.isArray(refs)) return [];
  return refs
    .map((entry) => {
      const ref = (entry as { ref?: unknown })?.ref;
      if (typeof ref !== 'string' || !ref.startsWith('refs/tags/')) return null;
      const tag = ref.slice('refs/tags/'.length);
      const shard = shardOf(tag, platform);
      return shard === null ? null : { tag, shard };
    })
    .filter((entry) => entry !== null)
    .sort((a, b) => b.shard - a.shard)
    .map((entry) => entry.tag);
}

const RECORD = /^(android|desktop|ios)-([1-9]\d{0,9})\.json$/u;

export type ReleaseStatusRecord = { url: string; build: number };

// Picks the highest uploaded per-build record from a GitHub release listing:
// the highest shard holding one, then the highest build in it. The download
// URL is rebuilt from the validated tag and asset name, never taken from the
// provider response.
export function selectHighestRecord(
  platform: ReleaseStatusPlatform,
  releases: unknown
): ReleaseStatusRecord | null {
  if (!Array.isArray(releases)) return null;
  const shards = releases
    .map((release) => {
      const tag = (release as { tag_name?: unknown })?.tag_name;
      const shard = shardOf(tag, platform);
      return shard === null ? null : { tag: tag as string, shard, release };
    })
    .filter((entry) => entry !== null)
    .sort((a, b) => b.shard - a.shard);

  for (const { tag, release } of shards) {
    const assets = (release as { assets?: unknown }).assets;
    let best: ReleaseStatusRecord | null = null;
    for (const asset of Array.isArray(assets) ? assets : []) {
      const { name, state } = (asset ?? {}) as Record<string, unknown>;
      const match = typeof name === 'string' ? RECORD.exec(name) : null;
      if (!match || match[1] !== platform || state !== 'uploaded') continue;
      const build = Number(match[2]);
      if (!best || build > best.build)
        best = { url: `${RELEASES}/download/${tag}/${name}`, build };
    }
    if (best) return best;
  }
  return null;
}
