import { resolveCanonicalRequestOrigin } from '@tuturuuu/auth/proxy';
import { guardApiProxyBody } from '@tuturuuu/utils/api-proxy-body';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { supportedLocales } from '@/i18n/routing';
import { WEB_APP_URL } from '@/lib/web-app-origin';
import {
  exchangePublicWikiShare,
  publicWikiNotFound,
} from '@/lib/wiki/public-share';
import { publicWikiHeaders } from '@/lib/wiki/public-share-policy';

const exchangeBody = z.strictObject({
  locale: z.enum(supportedLocales),
  token: z.string().regex(/^[A-Za-z0-9_-]{62}$/),
});

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  const canonicalOrigin = resolveCanonicalRequestOrigin(request, WEB_APP_URL, [
    WEB_APP_URL,
  ]);
  if (
    !canonicalOrigin ||
    origin !== canonicalOrigin ||
    (fetchSite !== null && fetchSite !== 'same-origin')
  ) {
    return new NextResponse(null, { status: 403, headers: publicWikiHeaders });
  }
  const type = request.headers
    .get('content-type')
    ?.split(';')[0]
    ?.trim()
    .toLowerCase();
  if (type !== 'application/json') {
    return new NextResponse(null, { status: 415, headers: publicWikiHeaders });
  }
  try {
    if (await guardApiProxyBody(request, 256)) {
      return new NextResponse(null, {
        status: 413,
        headers: publicWikiHeaders,
      });
    }
    const input = exchangeBody.safeParse(await request.json());
    if (!input.success) return publicWikiNotFound();
    return await exchangePublicWikiShare(input.data);
  } catch {
    // JSON parser errors may contain a snippet of the token-bearing body.
    return publicWikiNotFound();
  }
}
