import { NextResponse } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { authorizeCalendarOAuthCallback } from '@/lib/calendar/calendar-oauth-callback-guard';
import {
  buildCalendarPostAuthRedirectUrl,
  checkCalendarOAuthRuntime,
} from '@/lib/calendar/calendar-oauth-runtime';
import { CONNECT_FAILURE_HEADER } from '@/lib/calendar/calendar-oauth-return';
import {
  deriveCalendarOAuthPkce,
  verifyCalendarOAuthState,
} from '@/lib/calendar/calendar-oauth-state';
import { buildGoogleCalendarAuthUrl } from '@/lib/calendar/google-calendar-auth-url';
import { admitGoogleConsentRestart } from '@/lib/calendar/google-consent-restart';
import { exchangeGoogleCalendarCode } from '@/lib/calendar/google-oauth-code-exchange';
import { getGoogleCalendarOAuthConfig } from '@/lib/calendar/google-oauth-config';
import {
  resolveGoogleCalendarOAuthRedirectUri,
  resolveMountedGoogleCalendarOrigin,
} from '@/lib/calendar/google-oauth-urls';
import { hasNativeState } from '@/lib/calendar/native-flow';
import { nativeReturnPage } from '@/lib/calendar/native-return';
import { saveGoogleAccount } from '@/lib/calendar/save-google-account';
import {
  calendarOAuthDebug,
  calendarOAuthError,
} from '@/lib/calendar/oauth-callback-logger';
import { resolveCalendarLocale } from '@/runtime/request-locale';

export async function GET(request: Request) {
  calendarOAuthDebug('🔍 [DEBUG] OAuth callback route called');

  const url = new URL(request.url);
  if (request.method === 'GET' && hasNativeState(url.searchParams))
    return nativeReturnPage(request, 'google');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');

  calendarOAuthDebug('🔍 [DEBUG] OAuth callback parameters:', {
    hasCode: !!code,
    hasState: !!state,
  });

  if (!state) {
    calendarOAuthDebug('❌ [DEBUG] Missing state in callback');
    return NextResponse.json({ error: 'state is required' }, { status: 400 });
  }

  if (!code) {
    calendarOAuthDebug('❌ [DEBUG] Missing code in callback');
    return NextResponse.json({ error: 'No code provided' }, { status: 400 });
  }

  const oauthConfig = getGoogleCalendarOAuthConfig();
  if (!oauthConfig.ok) {
    calendarOAuthError('Google Calendar OAuth is not configured');
    return NextResponse.json(
      {
        code: 'google_calendar_not_configured',
        error: 'Google Calendar integration is not configured',
      },
      { status: 503 }
    );
  }

  const runtime = checkCalendarOAuthRuntime(
    resolveMountedGoogleCalendarOrigin() ?? undefined
  );
  if (!runtime.ok) return runtime.response;

  // The state is signed at initiation and binds this flow to the initiating
  // user and workspace; never trust a workspace taken from the URL alone.
  const verifiedState = verifyCalendarOAuthState(
    'google',
    state,
    oauthConfig.config.clientSecret
  );
  if (!verifiedState.ok) {
    console.warn('calendar.oauth.state_rejected', {
      provider: 'google',
      reason: verifiedState.reason,
    });
    return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 });
  }

  // Same signed-in user, current workspace member, and first use of the state.
  const authorization = await authorizeCalendarOAuthCallback({
    provider: 'google',
    request,
    verifiedState,
  });
  if (!authorization.ok) return authorization.response;
  const { supabase, user, wsId } = authorization;
  const { codeVerifier } = deriveCalendarOAuthPkce(
    'google',
    verifiedState.nonce,
    oauthConfig.config.clientSecret
  );

  const redirectUri = resolveGoogleCalendarOAuthRedirectUri(request);
  const exchange = await exchangeGoogleCalendarCode({
    ...oauthConfig.config,
    code,
    codeVerifier,
    redirectUri,
  });

  if (!exchange.ok) {
    console.error('calendar.oauth.google_code_exchange_failed', {
      providerCode: exchange.providerCode,
      status: exchange.status,
    });
    const locale = resolveCalendarLocale(request);
    const t = await getTranslations({ locale, namespace: 'calendar' });
    let message = t('oauth_google_unavailable');
    let status = 502;
    if (exchange.providerCode === 'invalid_grant') {
      status = 400;
      message = t('oauth_google_restart');
    } else if (exchange.providerCode === 'calendar_scope_missing') {
      status = 400;
      message = t('oauth_google_calendar_scope_missing');
    }
    return new Response(message, {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Language': locale,
        'Content-Type': 'text/plain; charset=utf-8',
        'Referrer-Policy': 'no-referrer',
        ...(exchange.providerCode === 'calendar_scope_missing'
          ? { [CONNECT_FAILURE_HEADER]: 'scope' }
          : {}),
      },
    });
  }

  try {
    const saved = await saveGoogleAccount(
      {
        supabase,
        userId: user.id,
        wsId,
        accountId: verifiedState.accountId,
        native: false,
      },
      { ...oauthConfig.config, redirectUri },
      exchange.tokens
    );
    if (saved.kind === 'failure')
      return NextResponse.json(
        { error: saved.message },
        { status: saved.status }
      );
    if (saved.kind === 'other_account') {
      const t = await getTranslations({
        locale: resolveCalendarLocale(request),
        namespace: 'calendar',
      });
      return NextResponse.json(
        {
          code: 'calendar_oauth_account_mismatch',
          error: t('oauth_account_mismatch'),
        },
        {
          status: 409,
          headers: {
            'Cache-Control': 'no-store',
            [CONNECT_FAILURE_HEADER]: 'provider_account',
          },
        }
      );
    }

    if (saved.kind === 'consent') {
      const { account, loginHint } = saved;
      const admission = await admitGoogleConsentRestart({
        userId: user.id,
        wsId,
        account,
        clientSecret: oauthConfig.config.clientSecret,
      });
      if (admission.kind !== 'allowed') {
        const t = await getTranslations({
          locale: resolveCalendarLocale(request),
          namespace: 'calendar',
        });
        const unavailable = admission.kind === 'unavailable';
        return NextResponse.json(
          {
            code: unavailable
              ? 'google_calendar_consent_restart_unavailable'
              : 'google_calendar_consent_restart_limited',
            error: t(
              unavailable
                ? 'consent_restart_unavailable'
                : 'consent_restart_limited'
            ),
          },
          {
            status: unavailable ? 503 : 429,
            headers: {
              'Retry-After': String(admission.retryAfterSeconds),
              'Cache-Control': 'no-store',
            },
          }
        );
      }
      return NextResponse.redirect(
        buildGoogleCalendarAuthUrl({
          request,
          userId: user.id,
          wsId,
          clientId: oauthConfig.config.clientId,
          clientSecret: oauthConfig.config.clientSecret,
          consent: true,
          accountId: verifiedState.accountId,
          loginHint,
        })
      );
    }
    // Redirect to the calendar page with success indicator
    return NextResponse.redirect(
      buildCalendarPostAuthRedirectUrl(runtime.publicOrigin, wsId, {
        provider: 'google',
        connected: 'true',
      }),
      302
    );
  } catch (error) {
    calendarOAuthError('❌ [DEBUG] Error during OAuth callback:', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json(
      { error: 'authentication failed' },
      { status: 500 }
    );
  }
}
