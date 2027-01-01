import { google, OAuth2Client } from '@tuturuuu/google';
import type { exchangeGoogleCalendarCode } from './google-oauth-code-exchange';
import type { GoogleCalendarOAuthConfig } from './google-oauth-config';
import { logOAuthFailure } from './oauth-callback-logger';
import {
  type ConnectionTarget,
  saveConnectedAccount,
  type SaveResult,
} from './save-connected-account';

export async function saveGoogleAccount(
  target: ConnectionTarget,
  config: GoogleCalendarOAuthConfig & { redirectUri: string },
  tokens: Extract<
    Awaited<ReturnType<typeof exchangeGoogleCalendarCode>>,
    { ok: true }
  >['tokens']
): Promise<SaveResult> {
  const auth = new OAuth2Client(config);
  auth.setCredentials(tokens);
  const oauth = google.oauth2({ version: 'v2', auth });
  let email: string | null = null;
  let name: string | null = null;
  try {
    const { data } = await oauth.userinfo.get();
    email = data.email || null;
    name = data.name || null;
  } catch {
    logOAuthFailure('google', 'profile', 'provider_unavailable');
    if (target.native)
      return {
        kind: 'failure',
        message: 'Google profile unavailable',
        status: 502,
      };
    // Web supports legacy Google accounts without a provider email.
  }
  return saveConnectedAccount(target, {
    provider: 'google',
    email,
    name,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token?.trim() ? tokens.refresh_token : null,
    expiresAt: new Date(tokens.expiry_date).toISOString(),
    async calendars(refreshToken) {
      auth.setCredentials({ ...tokens, refresh_token: refreshToken });
      const calendar = google.calendar({ version: 'v3', auth });
      const { data } = await calendar.calendarList.list({
        minAccessRole: 'reader',
        showHidden: false,
        showDeleted: false,
      });
      return (data.items ?? []).flatMap((cal) =>
        cal.id
          ? {
              id: cal.id,
              name: cal.summary || 'Untitled Calendar',
              color: cal.backgroundColor || '#4285F4',
              accessRole: cal.accessRole || 'reader',
            }
          : []
      );
    },
  });
}
