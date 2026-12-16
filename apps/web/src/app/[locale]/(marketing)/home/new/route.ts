import { documents } from '../../../../../components/landing/flagship/document';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;
  if (locale !== 'en' && locale !== 'vi')
    return new Response(null, { status: 404 });

  // The locale proxy can remove either prefix. Keep a shared link's language
  // stable without writing a preference cookie or caching negotiated HTML.
  const language = new URL(request.url).searchParams.get('lang');
  const selected = language === 'en' || language === 'vi' ? language : locale;
  return new Response(documents[selected], {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': selected,
      'Cache-Control': 'private, max-age=0',
    },
  });
}
