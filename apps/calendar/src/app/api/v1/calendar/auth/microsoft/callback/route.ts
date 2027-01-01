import {
  ConfidentialClientApplication,
  createGraphClient,
  createMsalConfig,
  MICROSOFT_CALENDAR_SCOPES,
} from '@tuturuuu/microsoft';
import { fetchMicrosoftCalendars } from '@tuturuuu/microsoft/calendar';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MAX_LONG_TEXT_LENGTH } from '@tuturuuu/utils/constants';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CALENDAR_CONNECT_ERROR_PARAM } from '@/lib/calendar/calendar-connect-failure';
import { authorizeCalendarOAuthCallback } from '@/lib/calendar/calendar-oauth-callback-guard';
import {
  buildCalendarPostAuthRedirectUrl,
  checkCalendarOAuthRuntime,
} from '@/lib/calendar/calendar-oauth-runtime';
import { verifyCalendarOAuthState } from '@/lib/calendar/calendar-oauth-state';
import { reactivateCalendarAuthToken } from '@/lib/calendar/calendar-token-reconnect';
import { isKnownPersonalWorkspace } from '@/lib/calendar/known-personal-workspace';
import {
  getMicrosoftOAuthConfig,
  isMicrosoftConfigComplete,
} from '@/lib/calendar/microsoft-config';
import { microsoftRefreshCredential } from '@/lib/calendar/microsoft-refresh-credential';
import {
  calendarOAuthDebug,
  calendarOAuthError,
} from '@/lib/calendar/oauth-callback-logger';
import { saveNewCalendars } from '@/lib/calendar/save-new-calendars';

const microsoftCallbackQuerySchema = z.object({
  // Work and school accounts get a code far longer than a name.
  code: z.string().max(MAX_LONG_TEXT_LENGTH).optional().nullable(),
  state: z.string().max(MAX_LONG_TEXT_LENGTH).optional().nullable(),
  error: z.string().max(MAX_LONG_TEXT_LENGTH).optional().nullable(),
  error_description: z.string().max(MAX_LONG_TEXT_LENGTH).optional().nullable(),
});

export async function GET(request: Request): Promise<NextResponse> {
  calendarOAuthDebug('🔍 [DEBUG] Microsoft OAuth callback route called');

  const url = new URL(request.url);
  const queryParams = Object.fromEntries(url.searchParams.entries());

  const result = microsoftCallbackQuerySchema.safeParse(queryParams);
  if (!result.success) {
    return NextResponse.json(
      { error: 'Invalid callback parameters' },
      { status: 400 }
    );
  }

  const { code, state, error } = result.data;
  const runtime = checkCalendarOAuthRuntime();
  if (!runtime.ok) return runtime.response;
  const config = getMicrosoftOAuthConfig();
  const configComplete = isMicrosoftConfigComplete(config);
  // The state is signed at initiation and binds this flow to the initiating
  // user and workspace; never trust a workspace taken from the URL alone.
  const verifiedState = configComplete
    ? verifyCalendarOAuthState('microsoft', state, config.clientSecret)
    : null;
  // Browser redirects use the configured Calendar origin, never the request
  // host.
  const redirectWsId = verifiedState?.ok ? verifiedState.wsId : null;

  const cancelled = error === 'access_denied' || error === 'consent_declined';
  if (error) {
    // The provider's own text can name the account, so it stays out of logs.
    calendarOAuthError('Microsoft OAuth error', {
      reason: cancelled ? 'cancelled' : 'provider_error',
    });
    const redirectUrl = buildCalendarPostAuthRedirectUrl(
      runtime.publicOrigin,
      redirectWsId,
      {
        provider: 'microsoft',
        [CALENDAR_CONNECT_ERROR_PARAM]: cancelled ? 'cancelled' : 'unavailable',
      }
    );

    return NextResponse.redirect(redirectUrl, 302);
  }

  if (!state) {
    calendarOAuthDebug('❌ [DEBUG] Missing state in callback');
    return NextResponse.json({ error: 'state is required' }, { status: 400 });
  }

  if (!code) {
    calendarOAuthDebug('❌ [DEBUG] Missing code in callback');
    return NextResponse.json({ error: 'No code provided' }, { status: 400 });
  }

  if (!configComplete) {
    return NextResponse.json(
      { error: 'Microsoft OAuth not configured' },
      { status: 500 }
    );
  }

  if (!verifiedState?.ok) {
    calendarOAuthDebug('❌ [DEBUG] Rejected OAuth state', {
      reason: verifiedState?.reason,
    });
    return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 });
  }
  const { wsId } = verifiedState;

  // Retrieve the PKCE code verifier from the cookie
  const cookieStore = await cookies();
  const codeVerifier = cookieStore.get('ms_pkce_verifier')?.value;

  if (!codeVerifier) {
    calendarOAuthError('❌ [DEBUG] Missing PKCE code verifier');
    const redirectUrl = buildCalendarPostAuthRedirectUrl(
      runtime.publicOrigin,
      redirectWsId,
      {
        provider: 'microsoft',
        [CALENDAR_CONNECT_ERROR_PARAM]: 'expired',
      }
    );
    return NextResponse.redirect(redirectUrl, 302);
  }

  // Same signed-in user, current workspace member, and first use of the state.
  const authorization = await authorizeCalendarOAuthCallback({
    provider: 'microsoft',
    request,
    verifiedState,
  });
  if (!authorization.ok) return authorization.response;
  const { supabase, user } = authorization;

  try {
    calendarOAuthDebug('🔍 [DEBUG] Creating MSAL client...');
    const msalConfig = createMsalConfig(config);
    const cca = new ConfidentialClientApplication(msalConfig);

    calendarOAuthDebug(
      '🔍 [DEBUG] Exchanging authorization code for tokens...'
    );
    const tokenResponse = await cca.acquireTokenByCode({
      code,
      scopes: MICROSOFT_CALENDAR_SCOPES,
      redirectUri: config.redirectUri,
      codeVerifier, // Include the PKCE code verifier
    });

    if (!tokenResponse) {
      calendarOAuthDebug('❌ [DEBUG] No token response from Microsoft');
      return NextResponse.json(
        { error: 'No token received from Microsoft' },
        { status: 500 }
      );
    }

    calendarOAuthDebug('🔍 [DEBUG] Token exchange result:', {
      hasAccessToken: !!tokenResponse.accessToken,
      hasAccount: !!tokenResponse.account,
      expiresOn: tokenResponse.expiresOn,
    });

    // Get user info from Microsoft Graph
    calendarOAuthDebug('🔍 [DEBUG] Fetching user info from Microsoft Graph...');
    const graphClient = createGraphClient(tokenResponse.accessToken);
    const userInfo = await graphClient.api('/me').get();

    const accountEmail =
      userInfo.mail ||
      userInfo.userPrincipalName ||
      tokenResponse.account?.username;
    const accountName = userInfo.displayName || tokenResponse.account?.name;

    calendarOAuthDebug('🔍 [DEBUG] User info:', {
      email: accountEmail,
      name: accountName,
    });

    // Check if this Microsoft account is already connected
    calendarOAuthDebug('🔍 [DEBUG] Checking for existing Microsoft token...');
    const { data: existingToken, error: fetchError } = await supabase
      .from('calendar_auth_tokens')
      .select('*')
      .eq('user_id', user.id)
      .eq('ws_id', wsId)
      .eq('provider', 'microsoft')
      .eq('account_email', accountEmail)
      .single();

    if (fetchError && fetchError.code !== 'PGRST116') {
      calendarOAuthError(
        '❌ [DEBUG] Error fetching existing token:',
        fetchError
      );
      return NextResponse.json(
        { error: 'Failed to fetch existing token' },
        { status: 500 }
      );
    }

    // Persist the account-bound refresh credential before the request-local
    // MSAL cache disappears. An access token alone cannot power scheduled sync.
    const refreshToken = microsoftRefreshCredential(
      cca.getTokenCache().serialize(),
      tokenResponse.account?.homeAccountId,
      config.clientId
    );
    if (!refreshToken) {
      return NextResponse.json(
        {
          error: 'Microsoft offline access was not granted. Please reconnect.',
        },
        { status: 502 }
      );
    }
    const expiresAt = tokenResponse.expiresOn?.toISOString() || null;

    if (existingToken) {
      calendarOAuthDebug('🔍 [DEBUG] Updating existing Microsoft token...');
      const { error: updateError } = await reactivateCalendarAuthToken(
        supabase,
        existingToken.id,
        {
          access_token: tokenResponse.accessToken,
          refresh_token: refreshToken,
          expires_at: expiresAt,
          account_name: accountName,
        }
      );

      if (updateError) {
        calendarOAuthError('❌ [DEBUG] Error updating token:', updateError);
        return NextResponse.json(
          { error: 'Failed to update token' },
          { status: 500 }
        );
      }
      calendarOAuthDebug('✅ [DEBUG] Microsoft token updated successfully');
    } else {
      calendarOAuthDebug('🔍 [DEBUG] Inserting new Microsoft token...');
      const { error: insertError } = await supabase
        .from('calendar_auth_tokens')
        .insert({
          user_id: user.id,
          ws_id: wsId,
          provider: 'microsoft',
          access_token: tokenResponse.accessToken,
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
      calendarOAuthDebug('✅ [DEBUG] Microsoft token inserted successfully');
    }

    // Auto-add all calendars to calendar_connections after successful
    // authentication; in a team the person switches them on one by one
    const isPersonal = await isKnownPersonalWorkspace(supabase, wsId);
    try {
      calendarOAuthDebug(
        '🔍 [DEBUG] Fetching Microsoft calendars to auto-add...'
      );

      // Get the newly inserted/updated token ID
      const { data: tokenRecord } = await supabase
        .from('calendar_auth_tokens')
        .select('id')
        .eq('user_id', user.id)
        .eq('ws_id', wsId)
        .eq('provider', 'microsoft')
        .eq('account_email', accountEmail)
        .eq('is_active', true)
        .single();

      if (isPersonal && tokenRecord?.id) {
        // Fetch all calendars for this Microsoft account
        const calendars = await fetchMicrosoftCalendars(graphClient);
        calendarOAuthDebug(
          `🔍 [DEBUG] Found ${calendars.length} Microsoft calendars to add`
        );

        const sbAdmin = await createAdminClient({ noCookie: true });
        await saveNewCalendars(sbAdmin, {
          accountId: tokenRecord.id,
          calendars: calendars.flatMap((cal) =>
            cal.id
              ? {
                  id: cal.id,
                  name: cal.name || 'Untitled Calendar',
                  color: cal.hexColor || '#0078D4',
                  accessRole: cal.canEdit ? 'writer' : 'reader',
                }
              : []
          ),
          provider: 'microsoft',
          wsId,
        });
      }
    } catch (calendarAddError) {
      calendarOAuthError(
        '⚠️ [DEBUG] Error auto-adding Microsoft calendars:',
        calendarAddError
      );
      // Don't fail the authentication flow if calendar add fails
    }

    calendarOAuthDebug('🔍 [DEBUG] Redirecting to calendar page...');

    // Create redirect response and clear the PKCE cookie
    const redirectUrl = buildCalendarPostAuthRedirectUrl(
      runtime.publicOrigin,
      wsId,
      {
        provider: 'microsoft',
        connected: 'true',
      }
    );

    const redirectResponse = NextResponse.redirect(redirectUrl, 302);

    // Clear the PKCE verifier cookie
    redirectResponse.cookies.delete('ms_pkce_verifier');

    return redirectResponse;
  } catch (error) {
    calendarOAuthError('❌ [DEBUG] Error during Microsoft OAuth callback:', {
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json(
      { error: 'Authentication failed' },
      { status: 500 }
    );
  }
}
