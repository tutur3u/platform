// This file is compiled inside the deployed route at request time. Keep the
// worker implementation as a physical monorepo-relative import so esbuild does
// not depend on workspace package symlinks that Vercel omits from the function.
import { createOfflineWorker } from '../../../../packages/offline/src/worker';

/**
 * Apps mounted on the shared `tuturuuu.com` origin. Web's worker is registered
 * at scope `/`, so without this it would control their pages and serve Web's
 * offline page for them. See docs: platform/architecture/one-origin-super-app.
 */
const ONE_ORIGIN_APP_PREFIXES = [
  '/apps',
  '/calendar',
  '/chat',
  '/cms',
  '/contacts',
  '/design',
  '/drive',
  '/finance',
  '/forms',
  '/inventory',
  '/learn',
  '/mail',
  '/meet',
  '/mind',
  '/pay',
  '/roadmap',
  '/store',
  '/tasks',
  '/teach',
  '/tools',
  '/track',
] as const;

/**
 * Mounts this worker must never answer at all, navigations included: a
 * response from Cache Storage or the offline page could stand in for the
 * mounted document, and any apex script can write Cache Storage. Activation
 * purges their cached entries, and a registration scoped under one
 * unregisters itself. See docs: build/devops/mastermind-web.
 */
const STRICT_ONE_ORIGIN_APP_PREFIXES = [
  '/mastermind',
  '/native-integrity/desktop-sign-in',
] as const;

const worker = createOfflineWorker({
  // Web's original cache names; changing this orphans installed caches.
  cacheNamespace: 'tuturuuu-offline',
  bypassPathPrefixes: ONE_ORIGIN_APP_PREFIXES,
  strictBypassPathPrefixes: STRICT_ONE_ORIGIN_APP_PREFIXES,
  // Route families deploy independently, so stored HTML can name chunks the
  // serving version no longer has. Pages always come from the network; only
  // the precached offline page answers a failed navigation.
  cacheNavigations: false,
  // Only build assets and app icons are stored.
  staticAssetsOnly: true,
});
worker.addEventListeners();

/** Storage names this app no longer uses, matched exactly. */
const RETIRED_CACHE_NAMES = new Set([
  'apis',
  'cross-origin',
  'google-fonts-stylesheets',
  'google-fonts-webfonts',
  'next-data',
  'next-image',
  'next-static-js-assets',
  'others',
  'pages',
  'pages-rsc',
  'pages-rsc-prefetch',
  'static-audio-assets',
  'static-data-assets',
  'static-font-assets',
  'static-image-assets',
  'static-js-assets',
  'static-style-assets',
  'static-video-assets',
]);
const RETIRED_PRECACHE_PREFIX = 'serwist-precache-';
const RETIRED_DATABASE = 'serwist-expiration';
const DATABASE_REMOVAL_LIMIT_MS = 3000;

/** Never rejects: a failed or slow cleanup must not stop activation. */
async function removeRetiredStorage() {
  try {
    const names = (await caches.keys()).filter(
      (name) =>
        RETIRED_CACHE_NAMES.has(name) ||
        name.startsWith(RETIRED_PRECACHE_PREFIX)
    );
    const results = await Promise.allSettled(
      names.map((name) => caches.delete(name))
    );
    for (const result of results) {
      if (result.status === 'rejected')
        console.warn('[offline] Could not remove a cache.', result.reason);
    }
  } catch (error) {
    console.warn('[offline] Could not list caches.', error);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve) => {
      // Page requests wait for activation, so this wait is limited.
      timer = setTimeout(resolve, DATABASE_REMOVAL_LIMIT_MS);
      const request = indexedDB.deleteDatabase(RETIRED_DATABASE);
      // A blocked deletion finishes by itself once the last user closes it.
      request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
  } catch (error) {
    console.warn('[offline] Could not remove a database.', error);
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('activate', (event) => {
  (event as ExtendableEvent).waitUntil(removeRetiredStorage());
});
