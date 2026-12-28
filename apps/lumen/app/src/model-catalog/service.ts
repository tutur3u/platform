import { join } from 'node:path';
import { LumenError, offlineOn } from '../errors';
import { isOffline } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';
import { writePrivateFile } from '../server/token';
import { parseGateway } from './gateway';
import { CATALOG_URL, CLOUD_CATALOG_PROVIDERS, type CatalogSnapshot } from './types';

export const CATALOG_TTL_MS = 24 * 60 * 60_000;
const MAX_BODY = 4 * 1024 * 1024;
/** Until the first list is there no price is known. The packed list for the choice of a model is never put here. */
const EMPTY: CatalogSnapshot = { updatedAt: 0, models: [] };
/** How long a failed fetch is not tried again by itself. */
const PAUSE_MS = 5 * 60_000, FIRST_PAUSE_MS = 30_000;
/** The providers whose models the list has prices for. AI Studio names its models as the list does. */
const PRICED: ReadonlySet<string> = new Set([...CLOUD_CATALOG_PROVIDERS, 'tuturuuu-ai']);

export class ModelCatalog {
  private readonly path: string;
  private current?: CatalogSnapshot;
  private readonly readCache: Promise<void>;
  private refreshing?: Promise<CatalogSnapshot>;
  private lastAttempt = 0;
  private readonly over = new AbortController();

  constructor(home: string, private readonly fetcher: Fetch = fetch, private readonly paused = false) {
    this.path = join(home, 'model-catalog.json');
    this.readCache = this.load();
  }

  private async load() {
    try {
      const cache = Bun.file(this.path);
      if (!(await cache.exists()) || cache.size > MAX_BODY) return;
      const stored = await cache.json() as CatalogSnapshot;
      if (Number.isSafeInteger(stored.updatedAt) && Array.isArray(stored.models) && stored.models.length
        // A list saved by an earlier Lumen has no prices for cached input.
        && stored.models.some((model) => model.cacheRead)) {
        this.current = stored;
      }
    } catch {
      // An interrupted write or unreadable cache counts as none.
    }
  }

  /** Wait for the first disk read without starting or scheduling a refresh. */
  async forPicker() {
    await this.readCache;
    return this.get();
  }

  get(): CatalogSnapshot {
    return this.current ?? EMPTY;
  }

  /**
   * A request to `provider` is leaving. Its cost needs the price, so a list that was never fetched is fetched now.
   * The request does not wait for it, and a cost that is counted before it is there stays unknown.
   */
  wanted(provider: string) {
    if (!this.paused && PRICED.has(provider)) void this.readCache.then(() => this.current ? undefined : this.list());
  }

  /** Ends a fetch that is under way, so that nothing waits for it and no file is written afterwards. */
  close() { this.over.abort(); }

  async list() {
    await this.readCache;
    const due = !this.paused && Date.now() - this.get().updatedAt >= CATALOG_TTL_MS && Date.now() - this.lastAttempt >= (this.current ? PAUSE_MS : FIRST_PAUSE_MS);
    const fetched = (due ? this.refresh() : this.refreshing)?.catch(() => {});
    // An older list is shown at once. Without one, the answer waits for the first.
    if (!this.current) await fetched;
    return this.get();
  }

  refresh(): Promise<CatalogSnapshot> {
    if (isOffline()) return Promise.reject(offlineOn());
    if (this.refreshing) return this.refreshing;
    this.lastAttempt = Date.now();
    this.refreshing = this.readCache.then(() => this.fetch()).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async fetch() {
    const signal = AbortSignal.any([this.over.signal, AbortSignal.timeout(8_000)]);
    try {
      signal.throwIfAborted();
      const response = await this.fetcher(CATALOG_URL, { redirect: 'error', credentials: 'omit', signal });
      if (!response.ok || !response.body) throw new Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let json = '';
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > MAX_BODY) throw new Error();
          json += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      const models = parseGateway(JSON.parse(json + decoder.decode()));
      if (!models.length) throw new Error();
      signal.throwIfAborted();
      const next = { updatedAt: Date.now(), models };
      writePrivateFile(this.path, JSON.stringify(next));
      this.current = next;
      return next;
    } catch {
      throw new LumenError('catalog_refresh_failed', 502);
    }
  }
}
