import {
  isAppMounted,
  joinAppUrl,
  ONE_ORIGIN_APP_BASE_PATHS,
  SHARED_APP_ORIGIN,
} from '@tuturuuu/utils/app-mounts';
import { getLocalInternalAppUrl } from '@tuturuuu/utils/internal-domains';

const worldsBasePath = ONE_ORIGIN_APP_BASE_PATHS.worlds;
const apexWorldsBase = joinAppUrl(SHARED_APP_ORIGIN, worldsBasePath);

/** Canonical Labs mount segment inside Worlds; `/worlds/hive` redirects here. */
export const WORLDS_LABS_PATH = '/labs';
export const WORLDS_HIVE_REDIRECT_PATH = '/hive';

function encodeSafeSegment(segment: string, label: string): string {
  const trimmed = segment.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new Error(`Invalid Worlds ${label} segment`);
  }
  return encodeURIComponent(trimmed);
}

function validateWorldsOverride(candidate: string | undefined): string | null {
  if (!candidate) return null;
  const url = URL.parse(candidate);
  if (!url || url.username || url.password || url.search || url.hash)
    return null;

  const base = joinAppUrl(url.origin, url.pathname);
  if (url.protocol === 'https:' && base === apexWorldsBase) return base;

  if (
    process.env.NODE_ENV === 'development' &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    (url.hostname === 'localhost' || url.hostname.endsWith('.localhost'))
  ) {
    return base;
  }

  return null;
}

export function resolveWorldsConsolidationOrigin(): string | null {
  return (
    validateWorldsOverride(process.env.WORLDS_CONSOLIDATION_URL) ??
    validateWorldsOverride(process.env.NEXT_PUBLIC_WORLDS_APP_URL) ??
    (isAppMounted('worlds') ? apexWorldsBase : null)
  );
}

/**
 * Base of every Worlds URL. Production always uses the shared origin:
 * `worlds.tuturuuu.com` is reserved for published worlds and serves no app.
 * The paths answer only once Worlds is mounted there, so callers check the
 * mount before they offer a link.
 */
export function getWorldsAppOrigin(): string {
  return (
    resolveWorldsConsolidationOrigin() ??
    (process.env.NODE_ENV === 'production'
      ? apexWorldsBase
      : joinAppUrl(
          getLocalInternalAppUrl('platform', 'http://localhost:7803'),
          worldsBasePath
        ))
  );
}

export function getWorldsExploreUrl(): string {
  return joinAppUrl(getWorldsAppOrigin(), '/explore');
}

export function getWorldsMindUrl(wsId: string, boardId?: string): string {
  const encodedWsId = encodeSafeSegment(wsId, 'workspace');
  const path = boardId
    ? `/mind/${encodedWsId}/boards/${encodeSafeSegment(boardId, 'board')}`
    : `/mind/${encodedWsId}`;

  return joinAppUrl(getWorldsAppOrigin(), path);
}

function normalizeLabsPath(path?: string): string {
  const trimmed = path?.trim() ?? '';
  if (!trimmed || trimmed === '/') return WORLDS_LABS_PATH;

  const queryAt = trimmed.search(/[?#]/u);
  const rawPathname = queryAt < 0 ? trimmed : trimmed.slice(0, queryAt);
  const suffix = queryAt < 0 ? '' : trimmed.slice(queryAt);

  if (rawPathname.includes('\\') || rawPathname.includes('//')) {
    return WORLDS_LABS_PATH;
  }

  const prefixed = rawPathname.startsWith('/')
    ? rawPathname
    : `/${rawPathname}`;
  const cleanPathname = prefixed.replace(/\/+$/u, '') || '/';

  const segments = cleanPathname.split('/').filter(Boolean);
  for (const segment of segments) {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return WORLDS_LABS_PATH;
    }
    if (
      segment === '.' ||
      segment === '..' ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
    ) {
      return WORLDS_LABS_PATH;
    }
  }

  let canonicalPathname: string;
  if (
    cleanPathname === '/' ||
    cleanPathname === WORLDS_LABS_PATH ||
    cleanPathname === WORLDS_HIVE_REDIRECT_PATH
  ) {
    canonicalPathname = WORLDS_LABS_PATH;
  } else if (cleanPathname.startsWith(`${WORLDS_LABS_PATH}/`)) {
    canonicalPathname = cleanPathname;
  } else if (cleanPathname.startsWith(`${WORLDS_HIVE_REDIRECT_PATH}/`)) {
    canonicalPathname = `${WORLDS_LABS_PATH}${cleanPathname.slice(WORLDS_HIVE_REDIRECT_PATH.length)}`;
  } else {
    canonicalPathname = `${WORLDS_LABS_PATH}${cleanPathname}`;
  }

  return `${canonicalPathname}${suffix}`;
}

export function getWorldsLabsUrl(path?: string): string {
  return joinAppUrl(getWorldsAppOrigin(), normalizeLabsPath(path));
}

export function resolveWorldsHiveRedirectUrl(path?: string): string {
  return getWorldsLabsUrl(path);
}

export function getWorldsStudioUrl(wsId: string): string {
  return joinAppUrl(
    getWorldsAppOrigin(),
    `/studio/${encodeSafeSegment(wsId, 'workspace')}`
  );
}
