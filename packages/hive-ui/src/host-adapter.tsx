'use client';

import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { resolveHiveRealtimeUrl } from './config';

export type HiveHostAdapter = {
  apiBasePath: string;
  push: (href: string) => void;
  realtimeUrl: string;
  refresh: () => void;
  replace: (href: string) => void;
};

type HiveNextRouter = {
  push: (href: string) => void;
  refresh: () => void;
  replace: (href: string) => void;
};

const HiveHostAdapterContext = createContext<HiveHostAdapter | null>(null);
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/u;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/u;

function stripTrailingSlashes(value: string) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

export function normalizeHiveLocalPath(
  value: string | undefined,
  fallback = ''
): string {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return fallback;
  if (
    CONTROL_CHAR_RE.test(trimmed) ||
    trimmed.includes('\\') ||
    SCHEME_PREFIX_RE.test(trimmed) ||
    trimmed.startsWith('//')
  ) {
    return fallback;
  }

  const queryAt = trimmed.search(/[?#]/u);
  const rawPathname = queryAt < 0 ? trimmed : trimmed.slice(0, queryAt);
  const suffix = queryAt < 0 ? '' : trimmed.slice(queryAt);

  if (rawPathname.includes('//')) return fallback;
  const withoutTrailing = stripTrailingSlashes(rawPathname);
  if (!withoutTrailing) return fallback || '/';

  const withLeadingSlash = withoutTrailing.startsWith('/')
    ? withoutTrailing
    : `/${withoutTrailing}`;
  for (const segment of withLeadingSlash.slice(1).split('/')) {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return fallback;
    }
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\')
    ) {
      return fallback;
    }
  }

  return `${withLeadingSlash}${suffix}`;
}

export function joinHiveApiPath(apiBasePath: string, path: string) {
  const safePath = normalizeHiveLocalPath(path, '/');
  const trimmedBase = apiBasePath.trim();
  if (!trimmedBase || trimmedBase === '/') return safePath;
  const safeBase = normalizeHiveLocalPath(trimmedBase, '');
  if (!safeBase || safeBase === '/' || /[?#]/u.test(safeBase)) return safePath;
  return `${safeBase}${safePath}`;
}

function useOptionalNextRouter(): HiveNextRouter | null {
  try {
    return useRouter();
  } catch {
    return null;
  }
}

function useDefaultHiveHostAdapter(): HiveHostAdapter {
  const router = useOptionalNextRouter();
  const realtimeUrl = useMemo(() => resolveHiveRealtimeUrl(), []);

  return useMemo(() => {
    const navigate = (
      method: 'push' | 'replace' | 'refresh',
      href?: string
    ) => {
      if (!router) {
        throw new Error(
          'Hive navigation is unavailable. Mount HiveHostAdapterProvider.'
        );
      }
      if (method === 'refresh') {
        router.refresh();
        return;
      }
      router[method](href ?? '');
    };

    return {
      apiBasePath: '',
      push: (href: string) => navigate('push', href),
      realtimeUrl,
      refresh: () => navigate('refresh'),
      replace: (href: string) => navigate('replace', href),
    };
  }, [realtimeUrl, router]);
}

function mergeHiveHostAdapter(
  defaults: HiveHostAdapter,
  value: Partial<HiveHostAdapter>
): HiveHostAdapter {
  return {
    apiBasePath:
      value.apiBasePath !== undefined
        ? normalizeHiveLocalPath(value.apiBasePath, '')
        : defaults.apiBasePath,
    push: value.push ?? defaults.push,
    realtimeUrl: value.realtimeUrl ?? defaults.realtimeUrl,
    refresh: value.refresh ?? defaults.refresh,
    replace: value.replace ?? defaults.replace,
  };
}

export function HiveHostAdapterProvider({
  children,
  value,
}: {
  children: ReactNode;
  value?: Partial<HiveHostAdapter>;
}) {
  const defaults = useDefaultHiveHostAdapter();
  const merged = useMemo(
    () => mergeHiveHostAdapter(defaults, value ?? {}),
    [defaults, value]
  );

  return (
    <HiveHostAdapterContext.Provider value={merged}>
      {children}
    </HiveHostAdapterContext.Provider>
  );
}

export function useHiveHostAdapter(): HiveHostAdapter {
  const provided = useContext(HiveHostAdapterContext);
  const defaults = useDefaultHiveHostAdapter();
  return provided ?? defaults;
}
