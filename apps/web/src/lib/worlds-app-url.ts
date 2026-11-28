import {
  getAppBasePath,
  isAppMounted,
  joinAppUrl,
  SHARED_APP_ORIGIN,
} from '@tuturuuu/utils/app-mounts';
import { resolveAppUrl } from '@tuturuuu/utils/app-url';
import { getLocalInternalAppUrl } from '@tuturuuu/utils/internal-domains';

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

export function getWorldsAppOrigin(): string {
  if (process.env.NODE_ENV === 'production' && isAppMounted('worlds')) {
    return joinAppUrl(SHARED_APP_ORIGIN, getAppBasePath('worlds') ?? '/worlds');
  }

  return resolveAppUrl({
    candidates: [
      process.env.WORLDS_CONSOLIDATION_URL,
      process.env.NEXT_PUBLIC_WORLDS_APP_URL,
    ],
    fallback:
      process.env.NODE_ENV === 'production'
        ? 'https://worlds.tuturuuu.com'
        : joinAppUrl(
            getLocalInternalAppUrl('platform', 'http://localhost:7803'),
            '/worlds'
          ),
  });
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
