// The landing page lives at `/`. `no-redirect` keeps a signed-in visitor on
// it, and `/en` or `/vi` keeps the language a shared link asks for.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;
  if (locale !== 'en' && locale !== 'vi')
    return new Response(null, { status: 404 });

  const asked = new URL(request.url).searchParams.get('lang');
  const path =
    asked === 'en' || asked === 'vi'
      ? `/${asked}`
      : locale === 'vi'
        ? '/vi'
        : '';
  return new Response(null, {
    status: 307,
    headers: {
      // Relative, so the visitor stays on the public host behind the gateway.
      Location: `${path || '/'}?no-redirect=1`,
      'Cache-Control': 'private, no-store',
    },
  });
}
