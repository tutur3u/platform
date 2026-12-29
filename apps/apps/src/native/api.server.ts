import { forwardToCentralApi } from '@tuturuuu/start-bridge/api-forward';
import { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { guardApiProxyRequest } from '@tuturuuu/utils/api-proxy-guard';
import { createBuildInfoHandler } from '@tuturuuu/utils/build-info-route';
import { guardBrowserApiSession } from '@tuturuuu/utils/required-mfa-api-session';

export async function apiRequest(
  request: Request,
  webOrigin: string,
  fetcher: typeof fetch = fetch
) {
  const guardRequest = new NextRequest(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.clone().body,
    redirect: request.redirect,
    signal: request.signal,
    duplex: 'half',
  });
  let refused = false;
  const guarded = await guardBrowserApiSession(guardRequest, async () => {
    const refusal = await guardApiProxyRequest(guardRequest, {
      prefixBase: 'proxy:apps:api',
    });
    refused = refusal !== null;
    return refusal;
  });
  if (refused) return guarded;

  // The owner gets the session the guard checked, and the browser its renewal.
  const response = await answer(
    new Request(request, { headers: guardRequest.headers }),
    webOrigin,
    fetcher
  );
  const renewed = guarded.headers.getSetCookie();
  if (!renewed.length) return response;
  const headers = new Headers(response.headers);
  for (const cookie of renewed) headers.append('set-cookie', cookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function answer(
  request: Request,
  webOrigin: string,
  fetcher: typeof fetch
) {
  const url = new URL(request.url);
  if (url.pathname === '/api/build-info') {
    if (request.method === 'OPTIONS')
      return new Response(null, {
        status: 204,
        headers: { Allow: 'GET, HEAD, OPTIONS' },
      });
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD, OPTIONS' },
      });
    return createBuildInfoHandler('apps')();
  }
  return forwardToCentralApi(request, webOrigin, { fetcher });
}
