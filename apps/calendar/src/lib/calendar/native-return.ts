import { createNonce } from '@tuturuuu/start-bridge/csp';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { preferredCalendarLocale } from '@/runtime/request-locale';
import type { CalendarOAuthProvider } from './calendar-oauth-state';
import { escapeHtml } from './invitations/email';
import {
  hasNativeState,
  nativeClients,
  readNativeFlow,
  sealTicket,
} from './native-flow';
import { logOAuthFailure } from './oauth-callback-logger';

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

// The external browser has no session. Only the verified initiator's public
// display name belongs here, never private profile details or a login hint.
async function accountName(userId: string) {
  try {
    const admin = await createAdminClient({ noCookie: true });
    const { data, error } = await admin
      .from('users')
      .select('display_name')
      .eq('id', userId)
      .maybeSingle();
    return error ? null : data?.display_name?.trim() || null;
  } catch {
    return null;
  }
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
  let status = 400;
  let title = t.expired;
  if (flow) {
    const codes = params.getAll('code');
    const code = codes.length === 1 ? codes[0] : null;
    const cancelled =
      !codes.some(Boolean) &&
      ['access_denied', 'consent_declined'].includes(params.get('error') ?? '');
    const href = `${nativeClients[flow.client]}://calendar-connected?flow=${flow.flowId}&amp;`;
    const ticket = code ? sealTicket(flow, code) : null;
    status = 200;
    if (!ticket) {
      title = cancelled ? t.cancelled : t.failed;
      action = `<a href="${href}result=${cancelled ? 'cancelled' : 'failed'}">${t.open}</a>`;
    } else {
      const name = await accountName(flow.userId);
      if (!name) {
        logOAuthFailure(provider, 'account_name', 'unavailable');
        title = t.unavailable;
        status = 503;
      } else {
        title = t.title.replace(
          '{provider}',
          provider === 'google' ? 'Google' : 'Microsoft'
        );
        action = `<p><bdi>${escapeHtml(name)}</bdi></p>
<a href="${href}ticket=${ticket}">${t.open}</a>
<a class="cancel" href="${href}result=cancelled">${t.cancel}</a>`;
      }
    }
  }
  return new NextResponse(
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style nonce="${nonce}">:root{color-scheme:light dark;font:100% system-ui}body{display:grid;place-items:center;min-height:90vh;text-align:center}main{padding:1rem;max-width:28rem;overflow-wrap:anywhere}p{font-weight:600}.cancel{color:CanvasText;background:Canvas}h1{font-size:1.4rem}a{display:inline-block;padding:.8rem 1.25rem;color:Canvas;background:CanvasText;border-radius:.5rem;text-decoration:none}</style>
</head><body><main><h1>${title}</h1>${action}</main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Language': locale,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': `default-src 'none'; script-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    }
  );
}
