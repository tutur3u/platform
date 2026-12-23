import type {
  OfflineCacheStrategy,
  PrecacheEntry,
  RuntimeCachingRule,
  ServiceWorkerConfig,
} from './types';

declare global {
  interface WorkerGlobalScope {
    __TUTURUUU_PRECACHE_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

// ServiceWorkerGlobalScope is defined in lib.webworker.d.ts
// This declaration ensures compatibility with TypeScript 7 (tsc)
declare interface ServiceWorkerGlobalScope extends WorkerGlobalScope {
  readonly clients: Clients;
  readonly registration: ServiceWorkerRegistration;
  skipWaiting(): Promise<void>;
}

declare const self: ServiceWorkerGlobalScope;

/** Web's original cache prefix; keeping it as the default preserves installed caches. */
const DEFAULT_CACHE_NAMESPACE = 'tuturuuu-offline';
const CACHE_NAMESPACE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const cacheWrites = new Map<string, Promise<void>>();
const cacheRecency = new Map<string, Map<string, number>>();
let accessOrder = 0;
function touchCache(cacheName: string, url: string) {
  const recency = cacheRecency.get(cacheName) ?? new Map<string, number>();
  recency.set(url, ++accessOrder);
  cacheRecency.set(cacheName, recency);
}

function createPrecacheName(
  namespace: string,
  entries: readonly (PrecacheEntry | string)[]
) {
  const input = JSON.stringify(entries);
  let hash = 2166136261;

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `${namespace}-precache-${(hash >>> 0).toString(36)}`;
}

function validatePathPrefixes(name: string, prefixes: readonly string[]) {
  for (const prefix of prefixes) {
    if (!/^\/[^/]/u.test(prefix) || prefix.endsWith('/')) {
      throw new RangeError(
        `${name} entries must start with "/" and have no trailing slash`
      );
    }
  }
  return prefixes;
}

function isUnderPrefix(pathname: string, prefixes: readonly string[]) {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * API answers and optimized images, at the origin root or under an app mount
 * (`/api/...`, `/inventory/api/...`, `/lms/learn/api/...`).
 */
const UNSTORED_PATH = /^(?:\/[^/]+){0,2}\/(?:api|_next\/image)(?:\/|$)/u;

/** Hashed build output (also under a route family's asset base) and app icons. */
const PUBLIC_ASSET_PATH =
  /^\/(?:(?:_f\/[^/]+\/)?_next\/static\/|(?:android-chrome-\d+x\d+|apple-touch-icon|favicon[^/]*)\.(?:png|ico|svg)$)/u;

const LOGOUT_PATH = /\/api\/(?:auth|v1\/auth\/accounts)\/logout\/?$/u;
/** Switching, removing or signing out saved accounts; `current` only edits one. */
const ACCOUNT_CHANGE_PATH =
  /\/api\/v1\/auth\/accounts\/(?!current\/?$)[^/]+\/?$/u;

/**
 * Runtime caches hold only public answers. A redirected or opaque answer hides
 * the headers of the file it came from, so it is never stored either.
 */
function mayStore(request: Request, response: Response) {
  return (
    response.ok &&
    !response.redirected &&
    !UNSTORED_PATH.test(new URL(request.url).pathname) &&
    !/(?:^|[\s,])(?:no-store|private)(?:$|[\s,=])/iu.test(
      response.headers.get('Cache-Control') ?? ''
    )
  );
}

/**
 * Cache Storage is writable by any script on the origin, so a cached page
 * could carry headers that change how the browser groups or trusts the
 * document (`Cross-Origin-Opener-Policy` matching a mounted app's, for
 * example). The fallback keeps only its body and content type.
 */
async function safeFallback(cached: Response) {
  const type = cached.headers.get('Content-Type');
  return new Response(await cached.blob(), {
    status: 200,
    headers: {
      'Content-Type':
        type && /^text\/html\b/iu.test(type)
          ? type
          : 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function resolveEntryUrl(entry: PrecacheEntry | string) {
  return typeof entry === 'string' ? entry : entry.url;
}

function matchesRule(rule: RuntimeCachingRule, request: Request, url: URL) {
  if (typeof rule.matcher === 'function') {
    return rule.matcher({ request, url });
  }

  if (rule.matcher instanceof RegExp) {
    rule.matcher.lastIndex = 0;
    return rule.matcher.test(url.href);
  }

  return url.href.includes(rule.matcher);
}

async function fetchAndCache(
  request: Request,
  cacheName: string,
  maxEntries?: number,
  extendLifetime?: (promise: Promise<unknown>) => void
) {
  const response = await fetch(request);

  if (maxEntries === 0) return response;
  if (mayStore(request, response)) {
    const cacheResponse = response.clone();
    const retain = async () => {
      try {
        const write = async () => {
          const cache = await caches.open(cacheName);
          if (maxEntries !== undefined) {
            const keys = (await cache.keys()).filter(
              (key) => key.url !== request.url
            );
            const recency = cacheRecency.get(cacheName);
            const retained = new Set(keys.map((key) => key.url));
            for (const url of recency?.keys() ?? []) {
              if (!retained.has(url)) recency?.delete(url);
            }
            keys.sort(
              (a, b) => (recency?.get(a.url) ?? 0) - (recency?.get(b.url) ?? 0)
            );
            await Promise.all(
              keys
                .slice(0, Math.max(0, keys.length - maxEntries + 1))
                .map((key) => {
                  recency?.delete(key.url);
                  return cache.delete(key);
                })
            );
          }
          await cache.put(request, cacheResponse);
          if (maxEntries !== undefined) touchCache(cacheName, request.url);
        };
        if (maxEntries !== undefined) {
          // Asset downloads finish concurrently; serialize writes so the bound holds.
          const pending = (cacheWrites.get(cacheName) ?? Promise.resolve())
            .catch(() => {})
            .then(write);
          cacheWrites.set(cacheName, pending);
          try {
            await pending;
          } finally {
            if (cacheWrites.get(cacheName) === pending)
              cacheWrites.delete(cacheName);
          }
        } else {
          await write();
        }
      } catch (error) {
        // Cache availability must never turn a successful network response into a failure.
        console.warn('[offline] Could not retain a runtime asset.', error);
      }
    };
    const retention = retain();
    if (extendLifetime) extendLifetime(retention);
    else await retention;
  }

  return response;
}

async function runStrategy(
  strategy: OfflineCacheStrategy,
  request: Request,
  cacheName: string,
  preloadResponse?: Promise<Response | undefined>,
  extendLifetime?: (promise: Promise<unknown>) => void,
  maxEntries?: number
): Promise<Response> {
  if (maxEntries === 0 || strategy === 'network-only')
    return strategy === 'cache-only'
      ? Response.error()
      : ((await preloadResponse) ?? fetch(request));
  const cache = await caches.open(cacheName).catch(() => null);
  if (!cache)
    return strategy === 'cache-only'
      ? Response.error()
      : ((await preloadResponse) ?? fetch(request));

  if (strategy === 'cache-only') {
    return (await cache.match(request)) ?? Response.error();
  }

  if (strategy === 'cache-first') {
    const cached = await cache.match(request);
    if (cached) {
      if (maxEntries !== undefined) touchCache(cacheName, request.url);
      return cached;
    }
    return fetchAndCache(request, cacheName, maxEntries, extendLifetime);
  }

  if (strategy === 'stale-while-revalidate') {
    const cached = await cache.match(request);
    const update = fetchAndCache(
      request,
      cacheName,
      maxEntries,
      extendLifetime
    );

    if (cached) {
      extendLifetime?.(
        update.catch((error) => {
          console.warn('[offline] Background cache refresh failed.', error);
        })
      );
    }

    return cached ?? update;
  }

  try {
    return (
      (await preloadResponse) ??
      (await fetchAndCache(request, cacheName, maxEntries, extendLifetime))
    );
  } catch {
    return (await cache.match(request)) ?? Response.error();
  }
}

export class TuturuuuServiceWorker {
  private readonly cacheNavigations: boolean;
  private readonly staticAssetsOnly: boolean;
  private readonly maxRuntimeCacheEntries: number | undefined;
  private readonly additionalCaching: RuntimeCachingRule[];
  private readonly bypassPathPrefixes: readonly string[];
  private readonly strictBypassPathPrefixes: readonly string[];
  private readonly clientsClaim: boolean;
  private readonly navigationPreload: boolean;
  private readonly offlineFallbackUrl: string;
  private readonly precacheEntries: (PrecacheEntry | string)[];
  private readonly precacheName: string;
  private readonly ownPrecachePattern: RegExp;
  private readonly runtimeCacheName: string;
  private readonly precacheUrls: Set<string>;
  private readonly skipWaiting: boolean;

  constructor(config: ServiceWorkerConfig = {}) {
    this.cacheNavigations = config.cacheNavigations ?? true;
    this.staticAssetsOnly = config.staticAssetsOnly ?? false;
    if (
      config.maxRuntimeCacheEntries !== undefined &&
      (!Number.isSafeInteger(config.maxRuntimeCacheEntries) ||
        config.maxRuntimeCacheEntries < 0)
    ) {
      throw new RangeError(
        'maxRuntimeCacheEntries must be a non-negative integer'
      );
    }
    this.maxRuntimeCacheEntries = config.maxRuntimeCacheEntries;
    this.offlineFallbackUrl = config.offlineFallbackUrl ?? '/~offline';
    this.skipWaiting = config.skipWaiting ?? true;
    this.clientsClaim = config.clientsClaim ?? true;
    this.navigationPreload = config.navigationPreload ?? true;
    this.additionalCaching = config.additionalCaching ?? [];
    this.bypassPathPrefixes = validatePathPrefixes(
      'bypassPathPrefixes',
      config.bypassPathPrefixes ?? []
    );
    this.strictBypassPathPrefixes = validatePathPrefixes(
      'strictBypassPathPrefixes',
      config.strictBypassPathPrefixes ?? []
    );
    const namespace = config.cacheNamespace ?? DEFAULT_CACHE_NAMESPACE;
    if (!CACHE_NAMESPACE_PATTERN.test(namespace)) {
      throw new RangeError(
        'cacheNamespace must be lowercase letters and digits joined by single hyphens'
      );
    }
    this.runtimeCacheName = `${namespace}-runtime-v1`;
    // Hashes are hyphen-free, so this never matches another namespace's precache.
    this.ownPrecachePattern = new RegExp(
      `^${namespace}-precache-[0-9a-z]+$`,
      'u'
    );
    this.precacheEntries = self.__TUTURUUU_PRECACHE_MANIFEST ?? [];
    this.precacheName = createPrecacheName(namespace, this.precacheEntries);
    this.precacheUrls = new Set(
      this.precacheEntries.map(
        (entry) => new URL(resolveEntryUrl(entry), self.location.origin).href
      )
    );
  }

  addEventListeners() {
    self.addEventListener('install', (event) => {
      (event as ExtendableEvent).waitUntil(this.install());
    });
    self.addEventListener('activate', (event) => {
      (event as ExtendableEvent).waitUntil(this.activate());
    });
    self.addEventListener('fetch', (event) => {
      const fetchEvent = event as FetchEvent;
      // Strict mounts never reach respondWith, navigations included, so the
      // browser fetches them itself and Cache Storage is never consulted. With
      // navigation preload enabled the browser discards the unused preload
      // response and may request the page twice; that cost is accepted over
      // handing a strict mount any response this worker produced.
      if (this.refusesScope()) return;
      // Mounted apps this worker controls sign out through these paths too, so
      // this runs before the bypass checks. The request is handled as usual.
      if (this.changesAccount(fetchEvent.request))
        fetchEvent.waitUntil(this.clearRuntimeCache());
      if (this.isStrictlyBypassedPath(fetchEvent)) return;
      const response = this.handleFetch(fetchEvent);
      if (response) {
        fetchEvent.respondWith(response);
      }
    });
  }

  /**
   * True when this registration's scope lies under a strict mount (for
   * example a script registering this worker at `/mastermind/` through
   * `Service-Worker-Allowed: /`). Such a worker serves nothing outside the
   * mount, so it stays inert: it precaches nothing, claims no clients and
   * answers no fetch. It never removes its own registration, because the
   * emitted workers of every app are accepted only without self-removal
   * (scripts/ci/wave1-native-runtime.mjs). A broader scope (`/`, `/m`)
   * keeps running for its other paths: the fetch handler never answers a
   * strict-mount request whatever the scope.
   */
  private refusesScope() {
    const scope = self.registration?.scope;
    if (!scope || this.strictBypassPathPrefixes.length === 0) return false;
    const { pathname } = new URL(scope, self.location.origin);
    return isUnderPrefix(
      pathname.endsWith('/') && pathname !== '/'
        ? pathname.slice(0, -1)
        : pathname,
      this.strictBypassPathPrefixes
    );
  }

  private async install() {
    if (this.refusesScope()) return;
    const cache = await caches.open(this.precacheName);
    const urls = this.precacheEntries.map(resolveEntryUrl);
    const results = await Promise.allSettled(
      urls.map(async (url) => {
        const request = new Request(url, { cache: 'reload' });
        const response = await fetch(request);

        if (response.ok) {
          await cache.put(url, response);
        }
      })
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        console.warn('[offline] A precache request failed.', result.reason);
      }
    }

    if (this.skipWaiting) {
      await self.skipWaiting();
    }
  }

  private async activate() {
    if (this.refusesScope()) return;
    // Each worker version starts with an empty runtime cache.
    await this.clearRuntimeCache();
    // Other apps on the same origin keep their caches; only this namespace is pruned.
    const names = await caches.keys();
    await Promise.all(
      names
        .filter(
          (name) =>
            this.ownPrecachePattern.test(name) && name !== this.precacheName
        )
        .map((name) => caches.delete(name))
    );

    await this.purgeStrictEntries();

    if (this.navigationPreload && self.registration.navigationPreload) {
      await self.registration.navigationPreload.enable();
    }

    if (this.clientsClaim) {
      await self.clients.claim();
    }
  }

  private changesAccount(request: Request) {
    const url = new URL(request.url);
    return (
      url.origin === self.location.origin &&
      (LOGOUT_PATH.test(url.pathname) ||
        (request.method !== 'GET' && ACCOUNT_CHANGE_PATH.test(url.pathname)))
    );
  }

  private async clearRuntimeCache() {
    try {
      await caches.delete(this.runtimeCacheName);
      cacheRecency.delete(this.runtimeCacheName);
    } catch (error) {
      console.warn('[offline] Could not clear the runtime cache.', error);
    }
  }

  /** Deletes strict-mount entries from every cache this worker owns. */
  private async purgeStrictEntries() {
    if (this.strictBypassPathPrefixes.length === 0) return;
    const custom = new Set(
      this.additionalCaching.flatMap((rule) =>
        rule.cacheName ? [rule.cacheName] : []
      )
    );
    const names = (await caches.keys()).filter(
      (name) =>
        name === this.runtimeCacheName ||
        this.ownPrecachePattern.test(name) ||
        custom.has(name)
    );
    await Promise.all(
      names.map(async (name) => {
        try {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          await Promise.all(
            keys
              .filter((key) => {
                const url = new URL(key.url, self.location.origin);
                return (
                  url.origin === self.location.origin &&
                  isUnderPrefix(url.pathname, this.strictBypassPathPrefixes)
                );
              })
              .map((key) => cache.delete(key))
          );
        } catch (error) {
          console.warn('[offline] Could not purge a strict mount.', error);
        }
      })
    );
  }

  private isStrictlyBypassedPath(event: FetchEvent) {
    if (this.strictBypassPathPrefixes.length === 0) return false;
    const url = new URL(event.request.url, self.location.origin);
    return (
      url.origin === self.location.origin &&
      isUnderPrefix(url.pathname, this.strictBypassPathPrefixes)
    );
  }

  private handleFetch(event: FetchEvent) {
    const { request } = event;

    if (request.method !== 'GET') {
      return null;
    }

    const url = new URL(request.url);
    if (this.isBypassedPath(url)) {
      // Another app owns this path on the shared origin. Answer navigations
      // with the preload response so they are not requested twice.
      return request.mode === 'navigate'
        ? (async () => (await event.preloadResponse) ?? fetch(request))()
        : null;
    }
    if (this.precacheUrls.has(url.href)) {
      return runStrategy('cache-first', request, this.precacheName);
    }
    if (request.mode !== 'navigate' && UNSTORED_PATH.test(url.pathname))
      return null;
    const rule = this.additionalCaching.find((candidate) =>
      matchesRule(candidate, request, url)
    );

    if (rule) {
      return runStrategy(
        rule.strategy,
        request,
        rule.cacheName ?? this.runtimeCacheName,
        event.preloadResponse,
        (promise) => event.waitUntil(promise),
        this.maxRuntimeCacheEntries
      );
    }

    if (request.mode === 'navigate') {
      return this.handleNavigation(event);
    }

    if (
      (!this.staticAssetsOnly || PUBLIC_ASSET_PATH.test(url.pathname)) &&
      url.origin === self.location.origin &&
      ['font', 'image', 'script', 'style', 'worker'].includes(
        request.destination
      )
    ) {
      return runStrategy(
        this.staticAssetsOnly ? 'cache-first' : 'stale-while-revalidate',
        request,
        this.runtimeCacheName,
        undefined,
        (promise) => event.waitUntil(promise),
        this.maxRuntimeCacheEntries
      );
    }

    return null;
  }

  private isBypassedPath(url: URL) {
    return (
      url.origin === self.location.origin &&
      isUnderPrefix(url.pathname, this.bypassPathPrefixes)
    );
  }

  private async handleNavigation(event: FetchEvent) {
    const response = this.cacheNavigations
      ? await runStrategy(
          'network-first',
          event.request,
          this.runtimeCacheName,
          event.preloadResponse
        )
      : await (async () =>
          (await event.preloadResponse) ?? fetch(event.request))().catch(() =>
          Response.error()
        );

    if (response.type !== 'error') {
      return response;
    }

    const precache = await caches.open(this.precacheName);
    const fallback = await precache.match(this.offlineFallbackUrl);
    return fallback ? safeFallback(fallback) : Response.error();
  }
}

/**
 * Creates the configured Tuturuuu-owned service worker instance.
 *
 * @param config - Configuration options for the service worker
 * @returns A configured service worker ready to add event listeners
 *
 * @example
 * ```ts
 * // In your sw.ts file:
 * import { createOfflineWorker } from '@tuturuuu/offline/worker';
 *
 * const worker = createOfflineWorker();
 * worker.addEventListeners();
 * ```
 */
export function createOfflineWorker(config: ServiceWorkerConfig = {}) {
  return new TuturuuuServiceWorker(config);
}

/** @deprecated Use `createOfflineWorker`. */
export const createServiceWorker = createOfflineWorker;
