import { verifyWorkspaceMembershipType } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { consumeCalendarOAuthNonce } from '@/lib/calendar/calendar-oauth-nonce-store';
import {
  type CalendarOAuthProvider,
  deriveCalendarOAuthPkce,
} from '@/lib/calendar/calendar-oauth-state';
import { exchangeGoogleCalendarCode } from '@/lib/calendar/google-oauth-code-exchange';
import { getGoogleCalendarOAuthConfig } from '@/lib/calendar/google-oauth-config';
import { isGoogleCalendarRedirectUri } from '@/lib/calendar/google-oauth-urls';
import { getMicrosoftOAuthConfig } from '@/lib/calendar/microsoft-config';
import {
  matchesVerifier,
  nativeFinish,
  openTicket,
} from '@/lib/calendar/native-flow';
import { nativeError } from '@/lib/calendar/native-response';
import { logOAuthFailure } from '@/lib/calendar/oauth-callback-logger';
import type { SaveResult } from '@/lib/calendar/save-connected-account';
import { saveGoogleAccount } from '@/lib/calendar/save-google-account';
import { saveMicrosoftAccount } from '@/lib/calendar/save-microsoft-account';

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
      const parsed = nativeFinish.safeParse(
        await request.json().catch(() => null)
      );
      if (!parsed.success) return nativeError('forbidden', 400);
      const flow = openTicket(parsed.data);
      if (!flow) return nativeError('forbidden', 400);
      selected = flow.provider;
      if (flow.userId !== user.id) return nativeError('other_account', 409);
      if (!matchesVerifier(flow, parsed.data.verifier))
        return nativeError('forbidden', 403);
      if (flow.expiresAt <= Date.now()) return nativeError('expired', 410);

      const {
        accountId,
        provider,
        userId,
        wsId,
        code,
        redirectUri,
        flowId,
        expiresAt,
      } = flow;
      const allowed =
        provider === 'google'
          ? isGoogleCalendarRedirectUri(redirectUri)
          : redirectUri === getMicrosoftOAuthConfig().redirectUri;
      if (!allowed) return nativeError('forbidden', 400);

      const membership = await verifyWorkspaceMembershipType({
        wsId,
        userId,
        supabase,
      });
      if (membership.error === 'membership_lookup_failed') {
        logOAuthFailure(provider, 'membership', 'database_error');
        return nativeError('provider_unavailable', 503);
      }
      if (!membership.ok) return nativeError('forbidden', 403);

      const consumed = await consumeCalendarOAuthNonce({
        nonce: flowId,
        expiresAt,
        provider,
        userId,
      });
      if (consumed === 'replayed') return nativeError('used', 409);
      if (consumed !== 'consumed')
        return nativeError('provider_unavailable', 503);

      const target = { supabase, userId, wsId, accountId, native: true };
      let saved: SaveResult;
      if (provider === 'google') {
        const google = getGoogleCalendarOAuthConfig();
        if (!google.ok) return nativeError('provider_unavailable', 503);
        const { codeVerifier } = deriveCalendarOAuthPkce(
          provider,
          flowId,
          google.config.clientSecret
        );
        const config = { ...google.config, redirectUri };
        const exchange = await exchangeGoogleCalendarCode({
          ...config,
          code,
          codeVerifier,
        });
        if (!exchange.ok) {
          logOAuthFailure(
            provider,
            'exchange',
            exchange.providerCode,
            exchange.status
          );
          if (exchange.providerCode === 'calendar_scope_missing')
            return nativeError('scope_missing', 422);
          if (exchange.providerCode === 'access_denied')
            return nativeError('cancelled', 400);
          if (exchange.providerCode === 'invalid_grant')
            return nativeError('expired', 410);
          return nativeError('provider_unavailable', 502);
        }
        saved = await saveGoogleAccount(target, config, exchange.tokens);
      } else {
        const config = { ...getMicrosoftOAuthConfig(), redirectUri };
        const { codeVerifier } = deriveCalendarOAuthPkce(
          provider,
          flowId,
          config.clientSecret
        );
        saved = await saveMicrosoftAccount(target, config, code, codeVerifier);
      }
      if (saved.kind === 'other_account')
        return nativeError('other_account', 409);
      if (saved.kind === 'scope_missing' || saved.kind === 'consent')
        return nativeError('scope_missing', 422);
      if (saved.kind !== 'saved' || !saved.accountId)
        return nativeError('provider_unavailable', 502);
      return NextResponse.json({ accountId: saved.accountId, provider, wsId });
    } catch {
      logOAuthFailure(selected, 'finish', 'provider_unavailable');
      return nativeError('provider_unavailable', 502);
    }
  },
  { maxPayloadSize: 10_240 }
);
