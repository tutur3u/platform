import { documents } from './document';

/**
 * Serves the `/services` document in the request's locale. The page stays out
 * of search (`noindex`) and out of the sitemap, footer and navigation until
 * the team asks to list it.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;
  if (locale !== 'en' && locale !== 'vi')
    return new Response(null, { status: 404 });

  return new Response(documents[locale], {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': locale,
      'Cache-Control': 'private, max-age=0',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
