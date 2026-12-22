import { join } from 'node:path';
import { LumenError } from '../errors';
import { writePrivateFile } from '../server/token';
import snapshot from './snapshot.json';
import { parseGateway } from './gateway';
import { CATALOG_URL, type CatalogSnapshot } from './types';

export const CATALOG_TTL_MS = 24 * 60 * 60_000;
const MAX_BODY = 4 * 1024 * 1024;

export class ModelCatalog {
  private readonly path: string;
  private current?: CatalogSnapshot;
  private readonly readCache: Promise<void>;
  private refreshing?: Promise<CatalogSnapshot>;
  private lastAttempt = 0;

  constructor(home: string, private readonly fetcher: typeof fetch = fetch) {
    this.path = join(home, 'model-catalog.json');
    this.readCache = this.load();
  }

  private async load() {
    try {
      const cache = Bun.file(this.path);
      if (!(await cache.exists()) || cache.size > MAX_BODY) return;
      const stored = await cache.json() as CatalogSnapshot;
      if (Number.isSafeInteger(stored.updatedAt) && Array.isArray(stored.models) && stored.models.length) {
        this.current = stored;
      }
    } catch {
      // An interrupted write or unreadable cache leaves the bundled catalog available.
    }
  }

  get(): CatalogSnapshot {
    return this.current ?? snapshot as CatalogSnapshot;
  }

  async list() {
    await this.readCache;
    if (Date.now() - this.get().updatedAt >= CATALOG_TTL_MS && Date.now() - this.lastAttempt >= 5 * 60_000) {
      // Keep the model picker responsive and retain the offline snapshot on network failure.
      void this.refresh().catch(() => {});
    }
    return this.get();
  }

  refresh(): Promise<CatalogSnapshot> {
    if (this.refreshing) return this.refreshing;
    this.lastAttempt = Date.now();
    this.refreshing = this.readCache.then(() => this.fetch()).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async fetch() {
    try {
      const response = await this.fetcher(CATALOG_URL, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8_000) });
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
      const next = { updatedAt: Date.now(), models };
      writePrivateFile(this.path, JSON.stringify(next));
      this.current = next;
      return next;
    } catch {
      throw new LumenError('catalog_refresh_failed', 502);
    }
  }
}
