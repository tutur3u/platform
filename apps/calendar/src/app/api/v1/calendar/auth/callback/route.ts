import { google, OAuth2Client } from '@tuturuuu/google';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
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
import { reactivateCalendarAuthToken } from '@/lib/calendar/calendar-token-reconnect';
import { buildGoogleCalendarAuthUrl } from '@/lib/calendar/google-calendar-auth-url';
import { admitGoogleConsentRestart } from '@/lib/calendar/google-consent-restart';
import { exchangeGoogleCalendarCode } from '@/lib/calendar/google-oauth-code-exchange';
import { getGoogleCalendarOAuthConfig } from '@/lib/calendar/google-oauth-config';
import {
  resolveGoogleCalendarOAuthRedirectUri,
  resolveMountedGoogleCalendarOrigin,
} from '@/lib/calendar/google-oauth-urls';
import { isKnownPersonalWorkspace } from '@/lib/calendar/known-personal-workspace';
import {
  calendarOAuthDebug,
  calendarOAuthError,
} from '@/lib/calendar/oauth-callback-logger';
import { saveNewCalendars } from '@/lib/calendar/save-new-calendars';
import { resolveCalendarLocale } from '@/runtime/request-locale';

export async function GET(request: Request) {
  calendarOAuthDebug('🔍 [DEBUG] OAuth callback route called');

  const url = new URL(request.url);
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

  const { tokens } = exchange;
  const auth = new OAuth2Client({
    clientId: oauthConfig.config.clientId,
    clientSecret: oauthConfig.config.clientSecret,
    redirectUri,
  });

  try {
    const expiresAt = new Date(tokens.expiry_date).toISOString();

    // Fetch user info from Google to get account email
    calendarOAuthDebug('🔍 [DEBUG] Fetching Google user info...');
    auth.setCredentials(tokens);
    const oauth2 = google.oauth2({ version: 'v2', auth });
    let accountEmail: string | null = null;
    let accountName: string | null = null;

    try {
      const userInfoResponse = await oauth2.userinfo.get();
      accountEmail = userInfoResponse.data.email || null;
      accountName = userInfoResponse.data.name || null;
      calendarOAuthDebug('🔍 [DEBUG] Google user info:', {
        email: accountEmail,
        name: accountName,
      });
    } catch (userInfoError) {
      calendarOAuthError(
        '⚠️ [DEBUG] Failed to fetch Google user info:',
        userInfoError
      );
      // Continue without user info - token will still be saved
    }

    calendarOAuthDebug('🔍 [DEBUG] Checking for existing tokens...');
    // Check if this specific Google account is already connected
    // For multi-account support, we check by account_email if available
    let existingToken = null;
    let fetchError = null;

    if (accountEmail) {
      // Multi-account: Check for existing token with same email
      const result = await supabase
        .from('calendar_auth_tokens')
        .select('*')
        .eq('user_id', user.id)
        .eq('ws_id', wsId)
        .eq('provider', 'google')
        .eq('account_email', accountEmail)
        .single();
      existingToken = result.data;
      fetchError = result.error;
    } else {
      // Fallback: Check for any Google token without email (legacy)
      const result = await supabase
        .from('calendar_auth_tokens')
        .select('*')
        .eq('user_id', user.id)
        .eq('ws_id', wsId)
        .eq('provider', 'google')
        .is('account_email', null)
        .single();
      existingToken = result.data;
      fetchError = result.error;
    }

    calendarOAuthDebug('🔍 [DEBUG] Existing token check:', {
      hasExistingToken: !!existingToken,
      hasError: !!fetchError,
      errorCode: fetchError?.code,
      errorMessage: fetchError?.message,
    });

    if (fetchError && fetchError.code !== 'PGRST116') {
      // PGRST116 means no rows found
      calendarOAuthError(
        '❌ [DEBUG] Error fetching existing token:',
        fetchError
      );
      return NextResponse.json(
        { error: 'Failed to fetch existing token' },
        { status: 500 }
      );
    }

    if (
      verifiedState.accountId &&
      (!accountEmail || existingToken?.id !== verifiedState.accountId)
    ) {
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

    const receivedRefreshToken =
      typeof tokens.refresh_token === 'string' && tokens.refresh_token.trim()
        ? tokens.refresh_token
        : null;
    // Asking again with consent makes Google issue a new refresh token.
    const askAgainWithConsent = async (account: string) => {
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
          loginHint: accountEmail,
        })
      );
    };
    // A quarantined row's stored refresh token is the one Google rejected;
    // never revive it.
    if (
      !receivedRefreshToken &&
      existingToken?.is_active === false &&
      existingToken.deactivated_reason
    )
      return askAgainWithConsent(existingToken.id);

    const refreshToken =
      receivedRefreshToken ||
      (typeof existingToken?.refresh_token === 'string' &&
      existingToken.refresh_token.trim()
        ? existingToken.refresh_token
        : null);

    // Google sends one only on the first grant or with consent. A disconnected
    // account has none stored, and neither has one that is new here.
    if (!refreshToken)
      return askAgainWithConsent(existingToken?.id ?? accountEmail ?? user.id);

    const oauthCredentials = {
      ...tokens,
      refresh_token: refreshToken,
    };

    if (existingToken) {
      calendarOAuthDebug('🔍 [DEBUG] Updating existing token...');
      // Update existing token
      const { error: updateError, matched } = await reactivateCalendarAuthToken(
        supabase,
        existingToken.id,
        {
          access_token: tokens.access_token,
          refresh_token: refreshToken,
          expires_at: expiresAt,
          account_name: accountName,
        },
        // Reusing the stored token is only safe if sync has not rejected
        // it since this callback read the row.
        receivedRefreshToken
          ? undefined
          : { createdAt: existingToken.created_at }
      );

      if (updateError) {
        calendarOAuthError('❌ [DEBUG] Error updating token:', updateError);
        return NextResponse.json(
          { error: 'Failed to update token' },
          { status: 500 }
        );
      }
      if (!receivedRefreshToken && !matched)
        return askAgainWithConsent(existingToken.id);
      calendarOAuthDebug('✅ [DEBUG] Token updated successfully');
    } else {
      calendarOAuthDebug('🔍 [DEBUG] Inserting new token...');
      // Insert new token with multi-account fields
      const { error: insertError } = await supabase
        .from('calendar_auth_tokens')
        .insert({
          user_id: user.id,
          ws_id: wsId,
          provider: 'google',
          access_token: tokens.access_token,
          refresh_token: refreshToken,
          account_email: accountEmail,
          account_name: accountName,
          expires_at: expiresAt,
          is_active: true,
          created_at: new Date().toISOString(),
        });

      if (insertError) {
        calendarOAuthError('❌ [DEBUG] Error inserting token:', insertError);
        return NextResponse.json(
          { error: 'Failed to insert token' },
          { status: 500 }
        );
      }
      calendarOAuthDebug('✅ [DEBUG] Token inserted successfully');
    }

    // Auto-add all calendars to calendar_connections after successful
    // authentication; in a team the person switches them on one by one. Their
    // events come with the next sync, under each calendar's own id.
    const isPersonal = await isKnownPersonalWorkspace(supabase, wsId);
    try {
      calendarOAuthDebug('🔍 [DEBUG] Fetching user calendars to auto-add...');

      // Get the newly inserted/updated token ID
      let tokenQuery = supabase
        .from('calendar_auth_tokens')
        .select('id')
        .eq('user_id', user.id)
        .eq('ws_id', wsId)
        .eq('provider', 'google')
        .eq('is_active', true);

      if (accountEmail) {
        tokenQuery = tokenQuery.eq('account_email', accountEmail);
      } else {
        tokenQuery = tokenQuery.is('account_email', null);
      }

      const { data: tokenRecord } = await tokenQuery.single();

      if (isPersonal && tokenRecord?.id) {
        // Create calendar client with the new tokens
        auth.setCredentials(oauthCredentials);
        const calendar = google.calendar({ version: 'v3', auth });

        // Fetch all calendars for this account
        const calendarListResponse = await calendar.calendarList.list({
          minAccessRole: 'reader',
          showHidden: false,
          showDeleted: false,
        });

        const calendars = calendarListResponse.data.items || [];
        calendarOAuthDebug(
          `🔍 [DEBUG] Found ${calendars.length} calendars to add`
        );

        const sbAdmin = await createAdminClient({ noCookie: true });
        await saveNewCalendars(sbAdmin, {
          accountId: tokenRecord.id,
          calendars: calendars.flatMap((cal) =>
            cal.id
              ? {
                  id: cal.id,
                  name: cal.summary || 'Untitled Calendar',
                  color: cal.backgroundColor || '#4285F4',
                  accessRole: cal.accessRole || 'reader',
                }
              : []
          ),
          provider: 'google',
          wsId,
        });
      }
    } catch (calendarAddError) {
      calendarOAuthError(
        '⚠️ [DEBUG] Error auto-adding calendars:',
        calendarAddError
      );
      // Don't fail the authentication flow if calendar add fails
    }

    calendarOAuthDebug('🔍 [DEBUG] Redirecting to calendar page...');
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
