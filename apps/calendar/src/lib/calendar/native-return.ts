import { createNonce } from '@tuturuuu/start-bridge/csp';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { NextResponse } from 'next/server';
import { preferredCalendarLocale } from '@/runtime/request-locale';
import type { CalendarOAuthProvider } from './calendar-oauth-state';
import {
  hasNativeState,
  nativeClients,
  readNativeFlow,
  sealTicket,
} from './native-flow';

export function nativeCallbackProvider(
  method: string,
  path: string,
  params: URLSearchParams
) {
  if (
    method !== 'GET' ||
    (path !== '/api/v1/calendar/auth/callback' &&
      path !== '/api/v1/calendar/auth/microsoft/callback') ||
    !hasNativeState(params)
  )
    return null;
  return path === '/api/v1/calendar/auth/callback' ? 'google' : 'microsoft';
}

export async function nativeReturnPage(
  request: Request,
  provider: CalendarOAuthProvider
) {
  const params = new URL(request.url).searchParams;
  const flow = readNativeFlow(provider, params);
  const locale = preferredCalendarLocale(
    request.headers.get('accept-language')
  );
  const messages =
    locale === 'vi'
      ? (await import('../../../messages/vi.json')).default
      : (await import('../../../messages/en.json')).default;
  const t = messages.calendar.native_return;
  const nonce = maybeBridgeRequest()?.nonce ?? createNonce();
  let action = '';
  if (flow) {
    const codes = params.getAll('code');
    const code = codes.length === 1 ? codes[0] : null;
    const ticket = code ? sealTicket(flow, code) : null;
    const cancelled =
      !codes.some(Boolean) &&
      ['access_denied', 'consent_declined'].includes(params.get('error') ?? '');
    const result = ticket
      ? 'ticket=' + ticket
      : 'result=' + (cancelled ? 'cancelled' : 'failed');
    const href = `${nativeClients[flow.client]}://calendar-connected?flow=${flow.flowId}&amp;${result}`;
    action = `<a id="open" href="${href}">${t.open}</a>
<script nonce="${nonce}">location.replace(document.getElementById('open').href)</script>`;
  }
  const title = flow ? t.title : t.expired;
  return new NextResponse(
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style nonce="${nonce}">:root{color-scheme:light dark;font:100% system-ui}body{display:grid;place-items:center;min-height:90vh;text-align:center}main{padding:1rem;max-width:28rem}h1{font-size:1.4rem}a{display:inline-block;padding:.8rem 1.25rem;color:Canvas;background:CanvasText;border-radius:.5rem;text-decoration:none}</style>
</head><body><main><h1>${title}</h1>${action}</main></body></html>`,
    {
      status: flow ? 200 : 400,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Language': locale,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    }
  );
}
