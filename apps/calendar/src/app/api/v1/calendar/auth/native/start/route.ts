import { MICROSOFT_CALENDAR_SCOPES } from '@tuturuuu/microsoft';
import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import {
  type CalendarOAuthProvider,
  deriveCalendarOAuthPkce,
} from '@/lib/calendar/calendar-oauth-state';
import { buildGoogleCalendarAuthUrl } from '@/lib/calendar/google-calendar-auth-url';
import { getGoogleCalendarOAuthConfig } from '@/lib/calendar/google-oauth-config';
import { resolveGoogleCalendarOAuthRedirectUri } from '@/lib/calendar/google-oauth-urls';
import {
  getMicrosoftOAuthConfig,
  isMicrosoftConfigComplete,
} from '@/lib/calendar/microsoft-config';
import { microsoftOAuthClient } from '@/lib/calendar/microsoft-oauth-client';
import { createNativeFlow, nativeStart } from '@/lib/calendar/native-flow';
import { nativeError } from '@/lib/calendar/native-response';
import { logOAuthFailure } from '@/lib/calendar/oauth-callback-logger';
import { normalizeWorkspaceId } from '@/lib/workspace-helper';

export const POST = withSessionAuth(
  async (request, { supabase, user }) => {
    let selected: CalendarOAuthProvider | 'unknown' = 'unknown';
    try {
      if (
        request.headers
          .get('content-type')
          ?.split(';')[0]
          ?.trim()
          .toLowerCase() !== 'application/json'
      )
        return nativeError('forbidden', 415);
      const parsed = nativeStart.safeParse(
        await request.json().catch(() => null)
      );
      if (!parsed.success) return nativeError('forbidden', 400);
      const { provider, accountId } = parsed.data;
      selected = provider;
      const wsId = await normalizeWorkspaceId(
        parsed.data.wsId,
        supabase,
        request
      );
      const membership = await verifyWorkspaceMembershipType({
        wsId,
        userId: user.id,
        supabase,
      });
      if (membership.error === 'membership_lookup_failed') {
        logOAuthFailure(provider, 'membership', 'database_error');
        return nativeError('provider_unavailable', 503);
      }
      if (!membership.ok) return nativeError('forbidden', 403);

      let loginHint: string | null = null;
      if (accountId) {
        const { data, error } = await supabase
          .from('calendar_auth_tokens')
          .select('account_email')
          .eq('user_id', user.id)
          .eq('ws_id', wsId)
          .eq('provider', provider)
          .eq('id', accountId)
          .maybeSingle();
        if (error) {
          logOAuthFailure(provider, 'lookup', { databaseCode: error.code });
          return nativeError('provider_unavailable', 503);
        }
        if (!data) return nativeError('other_account', 404);
        if (!data.account_email?.trim())
          return nativeError('other_account', 409);
        loginHint = data.account_email;
      }

      const input = { ...parsed.data, wsId, userId: user.id };
      if (provider === 'google') {
        const google = getGoogleCalendarOAuthConfig();
        if (!google.ok) return nativeError('provider_unavailable', 503);
        const flow = createNativeFlow(
          { ...input, redirectUri: resolveGoogleCalendarOAuthRedirectUri() },
          google.config.clientSecret
        );
        const authUrl = buildGoogleCalendarAuthUrl({
          ...google.config,
          request,
          userId: user.id,
          wsId,
          consent: true,
          loginHint,
          nativeFlow: flow,
        });
        return NextResponse.json({
          authUrl,
          flowId: flow.flowId,
          expiresAt: new Date(flow.expiresAt).toISOString(),
        });
      }
      const config = getMicrosoftOAuthConfig();
      if (!isMicrosoftConfigComplete(config))
        return nativeError('provider_unavailable', 503);
      const flow = createNativeFlow(
        { ...input, redirectUri: config.redirectUri },
        config.clientSecret
      );
      const { codeChallenge } = deriveCalendarOAuthPkce(
        provider,
        flow.flowId,
        config.clientSecret
      );
      const msal = microsoftOAuthClient(config);
      const authUrl = await msal.getAuthCodeUrl({
        scopes: MICROSOFT_CALENDAR_SCOPES,
        redirectUri: flow.redirectUri,
        state: flow.state,
        prompt: 'consent',
        codeChallenge,
        codeChallengeMethod: 'S256',
        ...(loginHint ? { loginHint } : {}),
      });
      return NextResponse.json({
        authUrl,
        flowId: flow.flowId,
        expiresAt: new Date(flow.expiresAt).toISOString(),
      });
    } catch {
      logOAuthFailure(selected, 'start', 'provider_unavailable');
      return nativeError('provider_unavailable', 503);
    }
  },
  { maxPayloadSize: 2048 }
);
