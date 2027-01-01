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
import {
  getMicrosoftOAuthConfig,
  isMicrosoftConfigComplete,
} from '@/lib/calendar/microsoft-config';
import { hasNativeState } from '@/lib/calendar/native-flow';
import { nativeReturnPage } from '@/lib/calendar/native-return';
import { saveMicrosoftAccount } from '@/lib/calendar/save-microsoft-account';
import {
  calendarOAuthDebug,
  calendarOAuthError,
} from '@/lib/calendar/oauth-callback-logger';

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
  if (request.method === 'GET' && hasNativeState(url.searchParams))
    return nativeReturnPage(request, 'microsoft');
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
    const saved = await saveMicrosoftAccount(
      { supabase, userId: user.id, wsId, native: false },
      config,
      code,
      codeVerifier
    );
    if (saved.kind === 'failure')
      return NextResponse.json(
        { error: saved.message },
        { status: saved.status }
      );
    if (saved.kind !== 'saved')
      return NextResponse.json(
        { error: 'Authentication failed' },
        { status: 500 }
      );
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
