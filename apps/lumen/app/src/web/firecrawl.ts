import { z } from 'zod';
import { LumenError } from '../errors';
import { type Fetch, pinnedFetch } from '../net/pinned-fetch';
import { containsSecret } from '../secrets/redact';
import { CREDITS, WEB_LIMITS } from './types';

export const FIRECRAWL = 'firecrawl';
const HOST = 'api.firecrawl.dev';

const found = z.object({
  success: z.literal(true),
  creditsUsed: z.number().nonnegative().optional().catch(undefined),
  data: z.object({ web: z.array(z.object({ url: z.string(), title: z.string().nullish(), description: z.string().nullish() })).nullish() }),
});
const page = z.object({
  success: z.literal(true),
  data: z.object({
    markdown: z.string().nullish(),
    metadata: z.object({ url: z.string().nullish(), statusCode: z.number().nullish(), title: z.union([z.string(), z.array(z.string())]).nullish(), creditsUsed: z.number().nonnegative().optional().catch(undefined),
      numPages: z.number().int().positive().optional().catch(undefined) }),
  }),
});

const FAILED: Record<number, string> = { 401: 'web_key', 402: 'web_credits', 403: 'web_key', 408: 'web_timeout', 429: 'web_busy' };

/** Reads an answer up to a size. What is larger is not worth having and could fill the memory. */
async function limited(response: Response) {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader?.read() ?? { done: true, value: undefined };
    if (done) break;
    size += value!.length;
    if (size > WEB_LIMITS.bytes) {
      void reader!.cancel().catch(() => {});
      throw new LumenError('web_failed', 502);
    }
    parts.push(value!);
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * Firecrawl's own service on the internet. Its address is fixed, it follows no redirect with a key, and only search words or
 * the address of a page go there. Without a key it works up to a daily limit that Firecrawl sets for each internet address.
 */
export class Firecrawl {
  private readonly fetch: Fetch;

  constructor(fetcher?: Fetch) { this.fetch = pinnedFetch((host) => host === HOST, fetcher); }

  async search(query: string, key: string | null, signal: AbortSignal) {
    const { data, creditsUsed } = await this.ask('search', { query, limit: WEB_LIMITS.results, sources: ['web'], ignoreInvalidURLs: true,
      highlights: { maxCharacters: WEB_LIMITS.lines }, timeout: WEB_LIMITS.ms - 5_000 }, key, found, signal);
    return { credits: creditsUsed ?? CREDITS.search, results: (data.web ?? []).slice(0, WEB_LIMITS.results).map(({ url, title, description }) => ({ url, title: title ?? '', lines: description ?? '' })) };
  }

  /** One page as text. It is not kept there for others, and a certificate that is wrong stays wrong. */
  async read(url: string, key: string | null, signal: AbortSignal) {
    const { data: { markdown, metadata } } = await this.ask('scrape', { url, formats: ['markdown'], onlyMainContent: true, storeInCache: false, skipTlsVerification: false,
      removeBase64Images: true, proxy: 'basic', parsers: [{ type: 'pdf', maxPages: CREDITS.filePages }], timeout: WEB_LIMITS.ms - 5_000 }, key, page, signal);
    const { title, statusCode, numPages } = metadata;
    if (statusCode && statusCode >= 400) throw new LumenError('web_page', 502);
    // Where the page led has to be known, or it cannot be checked.
    if (!metadata.url) throw new LumenError('web_page', 502);
    return { url: metadata.url, title: (Array.isArray(title) ? title[0] : title) ?? '', text: markdown ?? '', credits: metadata.creditsUsed ?? CREDITS.page + Math.min(numPages ?? 0, CREDITS.filePages) };
  }

  private async ask<T>(what: 'search' | 'scrape', body: object, key: string | null, shape: z.ZodType<T>, signal: AbortSignal): Promise<T> {
    let text: string;
    try {
      const response = await this.fetch(`https://${HOST}/v2/${what}`, { method: 'POST', signal, body: JSON.stringify(body),
        // Says which program asks, and nothing about the person or the computer.
        headers: { 'content-type': 'application/json', 'user-agent': 'Lumen', ...(key ? { authorization: `Bearer ${key}` } : {}) } });
      // Without a key a refusal only means that the free use is over for now.
      if (!response.ok) throw new LumenError(!key && [401, 402, 403, 429].includes(response.status) ? 'web_free_over' : FAILED[response.status] ?? 'web_failed', 502);
      text = await limited(response);
    } catch (error) {
      if (error instanceof LumenError) throw error;
      const name = error instanceof Error ? error.name : '';
      throw new LumenError(name === 'TimeoutError' || name === 'AbortError' ? 'web_timeout' : 'web_failed', 502);
    }
    if (key && containsSecret(text, key)) throw new LumenError('provider_key_echoed', 502);
    let value: unknown;
    try { value = JSON.parse(text); } catch { /* Not an answer. */ }
    const result = shape.safeParse(value);
    if (!result.success) throw new LumenError('web_failed', 502);
    return result.data;
  }
}
