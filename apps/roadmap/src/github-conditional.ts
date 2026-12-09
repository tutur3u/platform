import type { LedgerContext } from './activity-ledger.ts';

const PREFIX = 'http:';
/**
 * Bodies above this many UTF-8 bytes are not kept, so a stored row stays well
 * under the Durable Object value limit and storage writes stay bounded.
 */
const BODY_LIMIT = 500_000;
const encoder = new TextEncoder();

type Entry = { etag: string; body: string };

/** Only reads whose replies change slowly enough to revalidate are kept. */
function revalidated(url: string) {
  const { pathname } = new URL(url);
  return pathname.endsWith('/commits/main') || pathname.startsWith('/search/');
}

/**
 * Conditional GitHub reads. A stored ETag is sent as `If-None-Match`; a 304
 * does not count against GitHub's primary quota and replays the stored body,
 * so an unchanged hour costs no quota for these reads. No credential is ever
 * attached. Entries are written through the slot's ownership-checked commit.
 */
export function conditionalReads({ store, commit }: LedgerContext) {
  const touched = new Set<string>();
  const key = (url: string) => `${PREFIX}${url}`;
  /**
   * The cache only saves quota, so a refused or failed write is logged and the
   * slot carries on with the reply it already holds instead of failing.
   */
  const keep = (write: () => void) => {
    try {
      commit(write);
    } catch (error) {
      console.warn('roadmap.refresh.cache_write_failed', String(error));
    }
  };
  return {
    headers(url: string): Record<string, string> {
      if (!revalidated(url)) return {};
      const entry = store.get<Entry>(key(url));
      return entry ? { 'if-none-match': entry.etag } : {};
    },
    /** Maps a reply to the one the caller parses; a 304 becomes the stored 200. */
    async settle(url: string, response: Response): Promise<Response> {
      if (!revalidated(url)) return response;
      if (response.status === 304) {
        const entry = store.get<Entry>(key(url));
        if (!entry) throw new Error('GitHub revalidation without stored body');
        touched.add(key(url));
        return new Response(entry.body, {
          status: 200,
          headers: response.headers,
        });
      }
      const etag = response.headers.get('etag');
      if (!response.ok || !etag) return response;
      const body = await response.text();
      if (encoder.encode(body).byteLength <= BODY_LIMIT) {
        touched.add(key(url));
        if (store.get<Entry>(key(url))?.etag !== etag)
          keep(() => store.put<Entry>(key(url), { etag, body }));
      }
      return new Response(body, {
        status: response.status,
        headers: response.headers,
      });
    },
    /** Drops entries this complete run did not use (a past day's search). */
    prune() {
      const stale = [...store.list<Entry>({ prefix: PREFIX })]
        .map(([name]) => name)
        .filter((name) => !touched.has(name));
      if (stale.length)
        keep(() => {
          for (const name of stale) store.delete(name);
        });
    },
  };
}
