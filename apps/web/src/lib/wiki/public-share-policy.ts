export const publicWikiHeaders = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, nosnippet',
} as const;

export const publicDocsHeaders = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Public documentation remains unindexed.
  'X-Robots-Tag': 'noindex, nofollow',
} as const;

export const PUBLIC_DOCS_HANDLE = 'tuturuuu';
export const PUBLIC_DOCS_SPACE_SLUG = 'public-docs';
export const PUBLIC_DOCS_BASE_PATH = `/wiki/${PUBLIC_DOCS_HANDLE}`;
export const PUBLIC_LUMEN_BASE_PATH = '/wiki/lumen';
export type PublicWikiDocsHandle = typeof PUBLIC_DOCS_HANDLE | 'lumen';

export const publicWikiRoutePattern =
  /^\/(?:en\/|vi\/)?wiki\/(s|p)(?:\/([^/]+))?(?:\/|$)/;

export const publicDocsRoutePattern =
  /^\/(?:en\/|vi\/)?wiki\/(tuturuuu|lumen)(?:\/|$)/;
