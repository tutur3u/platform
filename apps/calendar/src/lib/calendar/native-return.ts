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

function displayName(value: string) {
  const chars = Array.from(
    value
      .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')
      .replace(/[\p{Cc}\s]+/gu, ' ')
      .trim()
  );
  return chars.length > 64 ? chars.slice(0, 63).join('') + '…' : chars.join('');
}

// Only the signed initiator identifies the account. The external browser
// supplies neither a session nor any of the text used to confirm the link.
async function confirmationAccount(userId: string) {
  try {
    const admin = await createAdminClient({ noCookie: true });
    const [profile, identity] = await Promise.all([
      admin.from('users').select('display_name').eq('id', userId).maybeSingle(),
      admin.auth.admin.getUserById(userId),
    ]);
    if (profile.error || identity.error || identity.data.user?.id !== userId)
      return null;

    const name = displayName(profile.data?.display_name ?? '');
    const email = identity.data.user.email;
    // Do not truncate or rewrite the sign-in address into a different one.
    if (
      !email ||
      email.length > 254 ||
      /[\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(email)
    )
      return null;
    return { name, email };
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
      const account = await confirmationAccount(flow.userId);
      if (flow.expiresAt <= Date.now()) {
        status = 400;
      } else if (!account) {
        logOAuthFailure(provider, 'account_name', 'unavailable');
        title = t.unavailable;
        status = 503;
      } else {
        title = t.title.replace(
          '{provider}',
          provider === 'google' ? 'Google' : 'Microsoft'
        );
        const nameLine = account.name
          ? `<dt>${t.name}</dt><dd class="name"><bdi dir="auto">${escapeHtml(account.name)}</bdi></dd>`
          : '';
        action = `<dl>
<dt>${t.email}</dt><dd class="email"><bdi dir="ltr">${escapeHtml(account.email)}</bdi></dd>
${nameLine}
</dl>
<a href="${href}ticket=${ticket}">${t.open}</a>
<a class="cancel" href="${href}result=cancelled">${t.cancel}</a>`;
      }
    }
  }
  return new NextResponse(
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="format-detection" content="email=no,telephone=no">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style nonce="${nonce}">
:root{color-scheme:light dark;font:100% system-ui}
body{display:grid;place-items:center;min-height:90vh;text-align:center}
main{padding:1rem;min-width:0;max-width:28rem;overflow-wrap:anywhere}
h1{font-size:1.4rem}
dt{font-size:.875rem}
dd{margin:.25rem 0 1rem;line-height:1.6}
.email{font-weight:650;font-size:1.125rem}
.email bdi{unicode-bidi:isolate-override}
.name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* Delay interaction without motion. Hidden links cannot receive keyboard focus. */
@keyframes hold{from,to{visibility:hidden;pointer-events:none}}
a{animation:hold 1s step-end;display:inline-block;padding:.8rem 1.25rem;color:Canvas;background:CanvasText;border-radius:.5rem;text-decoration:none}
.cancel{color:CanvasText;background:Canvas}
</style>
</head><body><main><h1>${title}</h1>${action}</main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Language': locale,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Content-Security-Policy': `default-src 'none'; script-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      },
    }
  );
}
