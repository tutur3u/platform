export const publicWikiHeaders = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, nosnippet',
} as const;

export const publicWikiRoutePattern =
  /^\/(?:en\/|vi\/)?wiki\/(s|p)(?:\/([^/]+))?(?:\/|$)/;
