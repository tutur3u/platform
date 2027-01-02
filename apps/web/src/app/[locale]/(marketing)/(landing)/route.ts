import { documents } from '../../../../components/landing/flagship/document';

// The proxy picks the language and sends signed-in people on to their
// workspace before this runs.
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
    },
  });
}
