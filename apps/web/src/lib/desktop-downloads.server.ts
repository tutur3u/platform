import 'server-only';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { cacheLife } from 'next/cache';
import { withholdDesktopDownloads } from './desktop-download-holds';
import {
  DESKTOP_PLATFORMS,
  DESKTOP_REPOSITORY,
  type DesktopDownload,
  type DesktopRelease,
  findDesktopRelease,
} from './desktop-downloads';
import {
  compareDesktopReleaseTags,
  DESKTOP_RELEASES_WEB,
  mergeDesktopReleases,
  parseDesktopReleaseAssets,
  parseDesktopReleaseFeed,
} from './desktop-release-assets';
import {
  cacheDesktopRelease,
  clearCachedDesktopRelease,
  readCachedDesktopRelease,
} from './desktop-release-cache.server';
import { readShippedDesktopRelease } from './desktop-release-shipped';

const RELEASES_API = `https://api.github.com/repos/${DESKTOP_REPOSITORY}/releases`;
const USER_AGENT = 'Tuturuuu-Desktop-Downloads';

async function readReleaseCatalog(): Promise<unknown> {
  try {
    const response = await fetch(`${RELEASES_API}?per_page=100`, {
      headers: {
        Accept: 'application/vnd.github+json',
        // GitHub rejects Workerd requests that omit a User-Agent.
        'User-Agent': USER_AGENT,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      console.warn('Desktop beta GitHub API lookup failed', {
        status: response.status,
      });
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return await response.json();
  } catch {
    console.warn('Desktop beta GitHub API response could not be read');
    return null;
  }
}

async function readPublicReleaseAssets(
  tag: string,
  signal = AbortSignal.timeout(2000)
) {
  try {
    const response = await fetch(
      `${DESKTOP_RELEASES_WEB}/expanded_assets/${tag}`,
      {
        headers: {
          Accept: 'text/html',
          'Accept-Language': 'en',
          'User-Agent': USER_AGENT,
        },
        redirect: 'manual',
        signal,
      }
    );
    if (!response.ok) {
      console.warn('Desktop beta public asset lookup failed', {
        status: response.status,
      });
      await response.body?.cancel().catch(() => undefined);
      return { release: null, missing: response.status === 404 };
    }
    const bytes = await readBoundedResponseBytes({
      response,
      maxBytes: 64 * 1024,
    });
    const release = parseDesktopReleaseAssets(
      tag,
      new TextDecoder().decode(bytes)
    );
    if (!release)
      console.warn(
        'Desktop beta public asset listing had no verified packages'
      );
    return { release, missing: false };
  } catch {
    console.warn('Desktop beta public asset response could not be read');
    return { release: null, missing: false };
  }
}

async function readPublicReleaseFeed(): Promise<string[]> {
  try {
    const response = await fetch(`${DESKTOP_RELEASES_WEB}.atom`, {
      headers: { Accept: 'application/atom+xml', 'User-Agent': USER_AGENT },
      redirect: 'manual',
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) {
      console.warn('Desktop beta GitHub release feed lookup failed', {
        status: response.status,
      });
      await response.body?.cancel().catch(() => undefined);
      return [];
    }
    const bytes = await readBoundedResponseBytes({
      response,
      maxBytes: 256 * 1024,
    });
    return parseDesktopReleaseFeed(new TextDecoder().decode(bytes));
  } catch {
    console.warn('Desktop beta GitHub release feed could not be read');
    return [];
  }
}

// Whether a release can add a package. `listedThrough` is the status tag when
// its manifest lists every platform: it already speaks for every release up to
// that tag, so one it leaves out must not come back from another source.
const canAdd = (tag: unknown, listedThrough: string | null) =>
  !listedThrough ||
  (typeof tag === 'string' &&
    compareDesktopReleaseTags(tag, listedThrough) > 0);

const merge = (first: DesktopRelease | null, second: DesktopRelease | null) =>
  first ? mergeDesktopReleases(first, second) : second;

type Listings = ReturnType<typeof releaseListings>;

// The public asset listings read during one lookup, each at most once. A 404
// is the only proof that GitHub deleted a release: the REST catalog, the edge
// cache and per-build records can all still name it.
function releaseListings() {
  const reads = new Map<string, ReturnType<typeof readPublicReleaseAssets>>();
  const missing = new Set<string>();
  const read = (tag: string, signal?: AbortSignal) => {
    const known = reads.get(tag);
    if (known) return known;
    const listing = readPublicReleaseAssets(tag, signal).then((result) => {
      if (result.missing) missing.add(tag);
      return result;
    });
    reads.set(tag, listing);
    return listing;
  };
  // Drops the packages of deleted releases.
  const existing = async (downloads: DesktopDownload[]) => {
    const tags = [...new Set(downloads.map(({ tag }) => tag))];
    await Promise.all(tags.map((tag) => read(tag)));
    return downloads.filter(({ tag }) => !missing.has(tag));
  };
  return { read, existing, missing };
}

function withDownloads(
  release: DesktopRelease | null,
  downloads: DesktopDownload[]
): DesktopRelease | null {
  if (!release || downloads.length === release.downloads.length) return release;
  const newest = [...downloads]
    .sort((first, second) => compareDesktopReleaseTags(first.tag, second.tag))
    .at(-1);
  return newest ? { tag: newest.tag, url: newest.releaseUrl, downloads } : null;
}

// The catalog's packages from releases that still exist. Dropping a deleted
// release can reveal an older one, so the result is checked again.
async function findExistingRelease(
  catalog: unknown,
  listings: Listings,
  listedThrough: string | null = null
): Promise<DesktopRelease | null> {
  if (!Array.isArray(catalog)) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const recent = findDesktopRelease(
      catalog.filter(
        (item) =>
          canAdd(item?.tag_name, listedThrough) &&
          !listings.missing.has(item?.tag_name)
      )
    );
    if (!recent) return null;
    const downloads = await listings.existing(recent.downloads);
    if (downloads.length === recent.downloads.length) return recent;
    if (attempt === 2) return withDownloads(recent, downloads);
  }
  return null;
}

// Adds packages from the newest releases in the public feed, while any platform
// may still have a newer one.
async function addFeedReleases(
  release: DesktopRelease | null,
  tags: string[],
  listings: Listings
): Promise<DesktopRelease | null> {
  let result = release;
  const signal = AbortSignal.timeout(2000);
  for (const tag of tags.slice(0, 3)) {
    if (signal.aborted) break;
    if (
      result?.downloads.length === DESKTOP_PLATFORMS.length &&
      result.downloads.every(
        (download) => compareDesktopReleaseTags(download.tag, tag) >= 0
      )
    )
      break;
    result = merge(result, (await listings.read(tag, signal)).release);
  }
  return result;
}

async function refreshDesktopManifest(
  manifest: DesktopRelease | null,
  listedThrough: string | null,
  listings: Listings
): Promise<{ release: DesktopRelease | null; degraded: boolean }> {
  // A complete status speaks for its own packages. Any other list can predate
  // the deletion of a release it names.
  const existing =
    manifest && !listedThrough
      ? withDownloads(manifest, await listings.existing(manifest.downloads))
      : manifest;
  const tags = (await readPublicReleaseFeed()).filter((tag) =>
    canAdd(tag, listedThrough)
  );
  const release = await addFeedReleases(existing, tags, listings);
  const newest = tags[0];
  const current =
    !newest ||
    (release !== null && compareDesktopReleaseTags(newest, release.tag) <= 0);
  // The REST API allows few anonymous requests per address, and Workers share
  // addresses, so a complete manifest is used without it.
  if (listedThrough && current) return { release, degraded: false };
  // The public feed is short and can be crowded out by non-desktop releases.
  if (
    !newest ||
    !current ||
    release?.downloads.length !== DESKTOP_PLATFORMS.length
  ) {
    const catalog = await readReleaseCatalog();
    const recent = await findExistingRelease(catalog, listings, listedThrough);
    return {
      release: merge(release, recent),
      // A readable catalog that adds nothing is an answer, not an outage.
      degraded: !Array.isArray(catalog),
    };
  }
  return { release, degraded: false };
}

type DesktopReleaseLookup = {
  release: DesktopRelease | null;
  expiresAt?: number;
  fresh?: DesktopRelease | null;
};

const samePackages = (first: DesktopRelease, second: DesktopRelease) =>
  first.downloads.length === second.downloads.length &&
  first.downloads.every((item) =>
    second.downloads.some(
      ({ url, sha256 }) => url === item.url && sha256 === item.sha256
    )
  );

// A saved package carries the proof it was saved with. The notes in the status
// are newer, so they alone decide about macOS up to the status tag.
function restoreRule(
  statusTag: string | null,
  complete: boolean,
  macosListed: boolean
) {
  const listedThrough = complete ? statusTag : null;
  return ({ platform, tag }: DesktopDownload) =>
    canAdd(tag, listedThrough) &&
    !(
      macosListed &&
      platform === 'macos' &&
      statusTag &&
      compareDesktopReleaseTags(tag, statusTag) <= 0
    );
}

const statusTagOf = (version?: string, build?: number) =>
  version && build ? `desktop-v${version}-${build}` : null;

// Adds the shipped packages of platforms that a release does not offer. They
// never replace a package from another source.
function addShipped(
  release: DesktopRelease | null,
  shipped: DesktopDownload[]
): DesktopRelease | null {
  const missing = shipped.filter(
    ({ platform }) =>
      !release?.downloads.some((item) => item.platform === platform)
  );
  return missing.length
    ? merge(release, withDownloads(readShippedDesktopRelease(), missing))
    : release;
}

// Saves what the page offers. During an outage, packages saved earlier fill
// the gaps, except those that may no longer be offered. The combined result is
// saved until the earlier expiry, so a longer outage offers the same packages
// and never extends one.
// The copy that ships with this version fills a gap only while nothing better
// is known. A platform that a full status or a complete saved copy leaves out
// may have been withdrawn, so it stays out. The shipped copy is never saved.
async function keepDesktopRelease(
  fresh: DesktopRelease | null,
  degraded: boolean,
  listed: boolean,
  listings: Listings,
  mayRestore: (download: DesktopDownload) => boolean
): Promise<DesktopReleaseLookup> {
  const cached = degraded ? await readCachedDesktopRelease() : null;
  const incomplete = degraded && !listed && (cached?.incomplete ?? true);
  const shipped =
    degraded && !listed
      ? await listings.existing(
          readShippedDesktopRelease()?.downloads.filter(mayRestore) ?? []
        )
      : [];
  if (cached?.release) {
    const { expiresAt } = cached;
    const saved = await listings.existing(
      cached.release.downloads.filter(mayRestore)
    );
    const release = saved.length
      ? merge(fresh, { ...cached.release, downloads: saved })
      : fresh;
    if (release?.downloads.some((item) => saved.includes(item))) {
      if (
        !samePackages(release, cached.release) ||
        incomplete !== cached.incomplete
      )
        await cacheDesktopRelease(release, incomplete, expiresAt);
      return {
        release: incomplete ? addShipped(release, shipped) : release,
        expiresAt,
        fresh: addShipped(fresh, shipped),
      };
    }
  }
  if (fresh) await cacheDesktopRelease(fresh, incomplete);
  // Nothing is offered, so an entry saved earlier must not outlive it. When
  // that is certain, it is saved too, or the shipped copy would return.
  else if (incomplete) await clearCachedDesktopRelease();
  else await cacheDesktopRelease(null, false, cached?.expiresAt);
  return { release: incomplete ? addShipped(fresh, shipped) : fresh };
}

async function lookupDesktopRelease(
  version?: string,
  build?: number,
  manifest?: DesktopRelease,
  complete = false,
  macosListed = false
): Promise<DesktopReleaseLookup> {
  'use cache';
  // Partial releases and upstream failures both retain the five-minute cadence.
  cacheLife({ stale: 300, revalidate: 300, expire: 3600 });
  const statusTag = statusTagOf(version, build);
  const listedThrough = complete ? statusTag : null;
  const mayRestore = restoreRule(statusTag, complete, macosListed);
  const listings = releaseListings();
  if (manifest || listedThrough) {
    const { release, degraded } = await refreshDesktopManifest(
      manifest ?? null,
      listedThrough,
      listings
    );
    return keepDesktopRelease(
      release,
      degraded,
      listedThrough !== null,
      listings,
      mayRestore
    );
  }
  const catalog = await readReleaseCatalog();
  const recent = await findExistingRelease(catalog, listings);
  // Older status records have no manifest. Try the REST catalog, then fill
  // any gaps from the exact build's public asset listing.
  const tag =
    recent?.downloads.length !== DESKTOP_PLATFORMS.length &&
    version &&
    /^\d+\.\d+\.\d+$/.test(version) &&
    build !== undefined &&
    Number.isSafeInteger(build) &&
    build > 0
      ? `desktop-v${version}-${build}`
      : null;
  const published = tag ? (await listings.read(tag)).release : null;
  let release = recent;
  // Without a status or a readable catalog, the public feed can still name the
  // newest releases.
  if (!version && !Array.isArray(catalog))
    release = await addFeedReleases(
      null,
      await readPublicReleaseFeed(),
      listings
    );
  if (published) {
    release = recent
      ? {
          ...recent,
          downloads: [
            ...recent.downloads,
            ...published.downloads.filter(
              (item) =>
                !recent?.downloads.some(
                  (asset) => asset.platform === item.platform
                )
            ),
          ],
        }
      : published;
  }
  // A readable catalog is an answer, even when it holds no package.
  return keepDesktopRelease(
    release,
    !Array.isArray(catalog),
    false,
    listings,
    mayRestore
  );
}

export async function getDesktopRelease(
  version?: string,
  build?: number,
  manifest?: DesktopRelease,
  complete = false,
  macosListed = false
): Promise<DesktopRelease | null> {
  const { release, expiresAt, fresh } = await lookupDesktopRelease(
    version,
    build,
    manifest,
    complete,
    macosListed
  );
  // Next can cache the result of a failed lookup beyond the edge entry's TTL.
  // Withheld packages are removed last as well, covering every source.
  return withholdDesktopDownloads(
    expiresAt !== undefined && expiresAt <= Date.now()
      ? (fresh ?? null)
      : release
  );
}

const CACHE_READ_MS = 200;

/**
 * The packages to offer when GitHub does not answer in time: those the status
 * lists, then those saved earlier, then, for platforms nothing is known about,
 * those shipped with this version. It asks nothing of GitHub and applies the
 * same rules as an outage.
 */
export async function getSavedDesktopRelease(
  version?: string,
  build?: number,
  manifest?: DesktopRelease,
  complete = false,
  macosListed = false
): Promise<DesktopRelease | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cached = await Promise.race([
    readCachedDesktopRelease(),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), CACHE_READ_MS);
    }),
  ]);
  clearTimeout(timer);
  const saved = cached?.release ?? null;
  const mayRestore = restoreRule(
    statusTagOf(version, build),
    complete,
    macosListed
  );
  const release = merge(
    manifest ?? null,
    withDownloads(saved, saved?.downloads.filter(mayRestore) ?? [])
  );
  const listed = complete && statusTagOf(version, build) !== null;
  return withholdDesktopDownloads(
    !listed && (cached?.incomplete ?? true)
      ? addShipped(
          release,
          readShippedDesktopRelease()?.downloads.filter(mayRestore) ?? []
        )
      : release
  );
}
