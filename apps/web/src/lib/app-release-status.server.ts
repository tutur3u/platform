import 'server-only';
import { cacheLife } from 'next/cache';
import {
  asRecordedStatus,
  type BetaReleaseStatus,
  type BetaReleaseStatuses,
  knownStatus,
  parseReleaseStatus,
  RELEASE_STATUS_PLATFORMS,
  type ReleaseStatusPlatform,
  releaseStatusUrl,
  selectHighestRecord,
  shardTagsFromRefs,
} from './app-release-status';
import { DESKTOP_REPOSITORY } from './desktop-downloads';

const API = `https://api.github.com/repos/${DESKTOP_REPOSITORY}`;

// GitHub's API rejects requests without a User-Agent, and Workers send none.
const HEADERS = {
  Accept: 'application/json',
  'User-Agent': 'Tuturuuu-Release-Status',
};
// The limit for one read, its retry included.
const READ_MS = 5000;
const FIRST_TRY_MS = 2500;
// How long a status stays usable while newer reads fail. This is also how long
// a cached answer lives.
const KEEP_MS = 60 * 60 * 1000;

// Thrown for any outcome that is not definitive (network error, timeout,
// rate limit, server error), so it is never cached as "unavailable".
class TransientStatusError extends Error {
  constructor(
    url: string,
    readonly retry = true
  ) {
    super(url);
  }
}

type Lookup = { found: true; value: unknown } | { found: false };

async function tryFetchJson(url: string, signal: AbortSignal): Promise<Lookup> {
  let response: Response;
  try {
    response = await fetch(url, { headers: HEADERS, signal });
  } catch {
    throw new TransientStatusError(url);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404) return { found: false };
    // GitHub answers 403 or 429 at its rate limit, where another try would
    // only use up more of it.
    throw new TransientStatusError(url, ![403, 429].includes(response.status));
  }
  try {
    return { found: true, value: await response.json() };
  } catch {
    throw new TransientStatusError(url);
  }
}

// Reads a file, and once more when the first try fails or takes too long.
async function fetchJson(url: string): Promise<Lookup> {
  const limit = AbortSignal.timeout(READ_MS);
  try {
    const firstTry = AbortSignal.timeout(FIRST_TRY_MS);
    return await tryFetchJson(url, AbortSignal.any([limit, firstTry]));
  } catch (error) {
    if (error instanceof TransientStatusError && error.retry && !limit.aborted)
      return tryFetchJson(url, limit);
    throw error;
  }
}

// Walks the platform's shard releases from the highest down and returns the
// highest uploaded record. Only the shard tags and the shard releases are
// requested, so the scan does not depend on how many other releases exist.
async function readHighestRecord(
  platform: ReleaseStatusPlatform,
  tags: string[]
): Promise<BetaReleaseStatus | null> {
  for (const tag of tags) {
    const release = await fetchJson(`${API}/releases/tags/${tag}`);
    if (!release.found) continue;
    const record = selectHighestRecord(platform, [release.value]);
    if (!record) continue;
    const document = await fetchJson(record.url);
    // A record listed as uploaded must be readable; anything else is a
    // transient failure, not a missing channel.
    if (!document.found) throw new TransientStatusError(record.url);
    const status = parseReleaseStatus(platform, document.value);
    if (status?.build !== record.build)
      throw new TransientStatusError(record.url);
    return asRecordedStatus(status);
  }
  return null;
}

async function readPointer(platform: ReleaseStatusPlatform) {
  const url = releaseStatusUrl(platform);
  const pointer = await fetchJson(url);
  if (!pointer.found) return null;
  const status = parseReleaseStatus(platform, pointer.value);
  // A file without a valid status does not show that no beta exists.
  if (!status) throw new TransientStatusError(url);
  return status;
}

export async function resolveBetaReleaseStatuses(): Promise<{
  statuses: BetaReleaseStatuses;
  definitive: boolean;
}> {
  let definitive = true;
  const settle = async <T, F>(work: () => Promise<T>, fallback: F) => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof TransientStatusError)) throw error;
      definitive = false;
      return fallback;
    }
  };

  const pointers = await Promise.all(
    RELEASE_STATUS_PLATFORMS.map((platform) =>
      settle(() => readPointer(platform), 'unknown' as const)
    )
  );
  // The pointer is briefly absent while the pipeline replaces it; fall back
  // to the immutable records for any platform without a readable pointer.
  const missing = RELEASE_STATUS_PLATFORMS.filter(
    (_, index) => !knownStatus(pointers[index] ?? null)
  );
  const refs =
    missing.length === 0
      ? []
      : await settle(async () => {
          const url = `${API}/git/matching-refs/tags/app-release-status-`;
          const result = await fetchJson(url);
          if (!result.found) return [];
          if (!Array.isArray(result.value)) throw new TransientStatusError(url);
          return result.value;
        }, null);

  const statuses = await Promise.all(
    RELEASE_STATUS_PLATFORMS.map(async (platform, index) => {
      const pointer = pointers[index] ?? null;
      if (knownStatus(pointer)) return [platform, pointer] as const;
      if (refs === null) return [platform, 'unknown'] as const;
      const record = await settle(
        () => readHighestRecord(platform, shardTagsFromRefs(platform, refs)),
        'unknown' as const
      );
      // Without a record, a pointer that could not be read stays unknown.
      return [platform, record ?? pointer] as const;
    })
  );
  return {
    statuses: Object.fromEntries(statuses) as BetaReleaseStatuses,
    definitive,
  };
}

// The newest status this server instance has read for each phone platform. The
// desktop status decides which packages may be offered, so an old one is not
// kept. Desktop packages have their own saved copy.
const KEPT_PLATFORMS = ['ios', 'android'] as const;
const lastRead = new Map<
  ReleaseStatusPlatform,
  { status: BetaReleaseStatus; readAt: number }
>();

// Keeps the last status of a phone platform that cannot be read now.
function keepLastRead(statuses: BetaReleaseStatuses): BetaReleaseStatuses {
  const kept = { ...statuses };
  for (const platform of KEPT_PLATFORMS) {
    const status = statuses[platform];
    const last = lastRead.get(platform);
    if (status === 'unknown') {
      if (last && Date.now() - last.readAt < KEEP_MS)
        kept[platform] = last.status;
    } else if (status) lastRead.set(platform, { status, readAt: Date.now() });
    else lastRead.delete(platform);
  }
  return kept;
}

// A definitive answer is cached for five minutes. A transient failure still
// renders the page, with the last phone status read or `unknown`, and is
// retried after 30 seconds.
export async function getBetaReleaseStatuses(): Promise<BetaReleaseStatuses> {
  'use cache';
  const { statuses, definitive } = await resolveBetaReleaseStatuses();
  cacheLife(
    definitive
      ? { stale: 300, revalidate: 300, expire: 3600 }
      : { stale: 30, revalidate: 30, expire: 300 }
  );
  return keepLastRead(statuses);
}
