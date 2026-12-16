import { isClientChunkLoadError } from '@tuturuuu/utils/client-chunk-load';
import {
  type ComponentProps,
  type ComponentType,
  createElement,
  type LazyExoticComponent,
  lazy,
  type ReactNode,
  Suspense,
} from 'react';

/** Waits between attempts after a chunk fails to download. */
export const CHUNK_RETRY_DELAYS_MS = [300, 1000] as const;
const RELOAD_KEY = 'meet:chunk-reload-at';
/** A second failure within this window shows the error screen instead of reloading again. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Loads a route chunk, retrying only download failures. A deploy or a
 * dropped connection can fail one request; other errors surface at once.
 */
export async function loadChunk<T>(
  load: () => Promise<T>,
  delays: readonly number[] = CHUNK_RETRY_DELAYS_MS,
  sleep: (ms: number) => Promise<unknown> = wait
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await load();
    } catch (error) {
      const delay = delays[attempt];
      if (delay === undefined || !isClientChunkLoadError(error)) throw error;
      await sleep(delay);
    }
  }
}

/**
 * Reloads the page once so it picks up the current build's chunk names. A
 * second failure inside the window, or storage that cannot record the first
 * reload, returns false so the caller shows its error instead of looping.
 */
export function reloadOnceForNewBuild(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  reload: () => void,
  now: number
): boolean {
  try {
    const last = Number(storage.getItem(RELOAD_KEY));
    if (last > 0 && now - last < CHUNK_RELOAD_WINDOW_MS) return false;
    storage.setItem(RELOAD_KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}

export interface ChunkPage {
  /** Set once this page has started a reload. */
  reloading: boolean;
  /** Null when the page cannot use session storage. */
  storage: () => Pick<Storage, 'getItem' | 'setItem'> | null;
  reload: () => void;
  now: () => number;
}

const NEVER = () => new Promise<never>(() => {});

let page: ChunkPage | null = null;

function browserPage(): ChunkPage | null {
  if (typeof window === 'undefined') return null;
  page ??= {
    reloading: false,
    storage: () => {
      try {
        return window.sessionStorage;
      } catch {
        return null;
      }
    },
    reload: () => window.location.reload(),
    now: () => Date.now(),
  };
  return page;
}

/**
 * Loads a route chunk in the browser with download retries, then reloads the
 * page once onto the current build. Chunks that fail while that reload is
 * pending wait for it instead of reaching an error boundary. The server
 * loads once, since its modules ship with the Worker.
 */
export function createChunkLoader<T>(
  load: () => Promise<T>,
  target: ChunkPage | null = browserPage(),
  delays: readonly number[] = CHUNK_RETRY_DELAYS_MS,
  sleep?: (ms: number) => Promise<unknown>
): () => Promise<T> {
  if (!target) return load;
  return async () => {
    try {
      return await loadChunk(load, delays, sleep);
    } catch (error) {
      if (!isClientChunkLoadError(error)) throw error;
      if (target.reloading) return NEVER();
      const storage = target.storage();
      if (
        storage &&
        reloadOnceForNewBuild(storage, target.reload, target.now())
      ) {
        target.reloading = true;
        return NEVER();
      }
      throw error;
    }
  };
}

/**
 * `React.lazy` with download retries and one reload onto the current build,
 * inside its own Suspense boundary. React caches a rejected lazy component,
 * so a failure swaps in a fresh one for the next mount. The swap is read only
 * by this wrapper, which sits outside the boundary and has already rendered,
 * so the rejection still reaches the error boundary and its retry loads the
 * chunk again.
 */
// `any` matches React.lazy, so props infer from the loaded component.
export function lazyChunk<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
  fallback: ReactNode = null
) {
  const loader = createChunkLoader(load);
  const deferred = (): LazyExoticComponent<T> =>
    lazy(async () => {
      try {
        return await loader();
      } catch (error) {
        Current = deferred();
        throw error;
      }
    });
  let Current = deferred();
  return function ChunkComponent(props: ComponentProps<T>) {
    return createElement(Suspense, { fallback }, createElement(Current, props));
  };
}
