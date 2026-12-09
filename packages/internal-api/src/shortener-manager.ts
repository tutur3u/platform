import type { z } from 'zod';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';
import type {
  shortLinkPage,
  shortLinkRecord,
  shortLinkStats,
} from './shortener-links';
import { SHORTENER_LINKS_PATH } from './shortener-links';

// Browser client for the staff Shortener manager. It stays out of
// `./shortener-links`, which the SDK's portable build bundles without the
// internal API client.

export type ShortenerLink = z.infer<typeof shortLinkRecord>;
export type ShortenerLinkPage = z.infer<typeof shortLinkPage>;
export type ShortenerLinkStats = z.infer<typeof shortLinkStats>;

export interface CreateShortenerLinkInput {
  url: string;
  customSlug?: string;
  title?: string;
  protected?: boolean;
  expires?: string;
}

export interface UpdateShortenerLinkInput {
  url?: string;
  title?: string;
  protected?: boolean;
  forceProtected?: boolean;
}

const jsonHeaders = { 'Content-Type': 'application/json' };

function linkPath(slug: string) {
  return `${SHORTENER_LINKS_PATH}/${encodePathSegment(slug)}`;
}

export function listShortenerLinks(
  params: { search?: string; after?: string } = {},
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ShortenerLinkPage>(
    SHORTENER_LINKS_PATH,
    {
      cache: 'no-store',
      query: { search: params.search || undefined, after: params.after },
    }
  );
}

export function getShortenerLinkStats(
  slug: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ShortenerLinkStats>(
    linkPath(slug),
    { cache: 'no-store', query: { view: 'stats' } }
  );
}

export function createShortenerLink(
  input: CreateShortenerLinkInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ShortenerLink>(
    SHORTENER_LINKS_PATH,
    {
      cache: 'no-store',
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(input),
    }
  );
}

export function updateShortenerLink(
  slug: string,
  input: UpdateShortenerLinkInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ShortenerLink>(linkPath(slug), {
    cache: 'no-store',
    method: 'PATCH',
    headers: jsonHeaders,
    body: JSON.stringify(input),
  });
}

/** Deletes by slug; a protected link needs `forceProtected`. */
export function deleteShortenerLink(
  slug: string,
  params: { forceProtected?: boolean } = {},
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ deleted: true; slug: string }>(
    linkPath(slug),
    {
      cache: 'no-store',
      method: 'DELETE',
      headers: jsonHeaders,
      body: JSON.stringify({ yes: true, ...params }),
    }
  );
}
