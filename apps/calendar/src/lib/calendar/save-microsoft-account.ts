import {
  createGraphClient,
  MICROSOFT_CALENDAR_SCOPES,
  type MicrosoftOAuthConfig,
} from '@tuturuuu/microsoft';
import { fetchMicrosoftCalendars } from '@tuturuuu/microsoft/calendar';
import { microsoftOAuthClient } from './microsoft-oauth-client';
import { microsoftRefreshCredential } from './microsoft-refresh-credential';
import { logOAuthFailure } from './oauth-callback-logger';
import {
  type ConnectionTarget,
  saveConnectedAccount,
  type SaveResult,
} from './save-connected-account';

export async function saveMicrosoftAccount(
  target: ConnectionTarget,
  config: MicrosoftOAuthConfig,
  code: string,
  codeVerifier: string
): Promise<SaveResult> {
  const cca = microsoftOAuthClient(config);
  const token = await cca
    .acquireTokenByCode({
      code,
      scopes: MICROSOFT_CALENDAR_SCOPES,
      redirectUri: config.redirectUri,
      codeVerifier,
    })
    .catch(() => undefined);
  if (!token) {
    logOAuthFailure('microsoft', 'exchange', 'provider_unavailable');
    return {
      kind: 'failure',
      message:
        token === null
          ? 'No token received from Microsoft'
          : 'Authentication failed',
      status: 500,
    };
  }
  if (
    target.native &&
    !token.scopes?.some((scope) =>
      /^(?:https:\/\/graph\.microsoft\.com\/)?Calendars\.ReadWrite$/iu.test(
        scope
      )
    )
  ) {
    logOAuthFailure('microsoft', 'exchange', 'scope_missing');
    return { kind: 'scope_missing' };
  }
  const graph = createGraphClient(token.accessToken);
  const profile = await graph
    .api('/me')
    .get()
    .catch(() => null);
  if (!profile) {
    logOAuthFailure('microsoft', 'profile', 'provider_unavailable');
    return { kind: 'failure', message: 'Authentication failed', status: 500 };
  }
  const email =
    profile.mail || profile.userPrincipalName || token.account?.username;
  const name = profile.displayName || token.account?.name;
  const refreshToken = microsoftRefreshCredential(
    cca.getTokenCache().serialize(),
    token.account?.homeAccountId,
    config.clientId
  );
  return saveConnectedAccount(target, {
    provider: 'microsoft',
    email,
    name,
    accessToken: token.accessToken,
    refreshToken,
    expiresAt: token.expiresOn?.toISOString() || null,
    async calendars() {
      return (await fetchMicrosoftCalendars(graph)).flatMap((cal) =>
        cal.id
          ? {
              id: cal.id,
              name: cal.name || 'Untitled Calendar',
              color: cal.hexColor || '#0078D4',
              accessRole: cal.canEdit ? 'writer' : 'reader',
            }
          : []
      );
    },
  });
}
