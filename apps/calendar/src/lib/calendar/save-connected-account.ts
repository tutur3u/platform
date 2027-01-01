import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { CalendarOAuthProvider } from './calendar-oauth-state';
import { reactivateCalendarAuthToken } from './calendar-token-reconnect';
import { isKnownPersonalWorkspace } from './known-personal-workspace';
import { logOAuthFailure } from './oauth-callback-logger';
import { saveNewCalendars } from './save-new-calendars';

export interface ConnectionTarget {
  supabase: TypedSupabaseClient;
  userId: string;
  wsId: string;
  accountId?: string;
  native: boolean;
}

export type SaveResult =
  | { kind: 'saved'; accountId: string | null }
  | { kind: 'other_account' | 'scope_missing' }
  | { kind: 'consent'; account: string; loginHint: string | null }
  | { kind: 'failure'; message: string; status: number };

type Credential = {
  provider: CalendarOAuthProvider;
  email: string | null;
  name: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  calendars: (
    refreshToken: string
  ) => Promise<Parameters<typeof saveNewCalendars>[1]['calendars']>;
};

export async function saveConnectedAccount(
  { supabase, userId, wsId, accountId, native }: ConnectionTarget,
  {
    provider,
    email,
    name,
    accessToken,
    refreshToken,
    expiresAt,
    calendars,
  }: Credential
): Promise<SaveResult> {
  if ((native || provider === 'microsoft') && !email?.trim()) {
    logOAuthFailure(provider, 'profile', 'missing_identity');
    return {
      kind: 'failure',
      message: 'Missing provider identity',
      status: 502,
    };
  }
  const query = supabase
    .from('calendar_auth_tokens')
    .select('*')
    .eq('user_id', userId)
    .eq('ws_id', wsId)
    .eq('provider', provider);
  const { data: existing, error } = await (
    email ? query.eq('account_email', email) : query.is('account_email', null)
  ).single();
  if (error && error.code !== 'PGRST116') {
    logOAuthFailure(provider, 'lookup', { databaseCode: error.code });
    return {
      kind: 'failure',
      message: 'Failed to fetch existing token',
      status: 500,
    };
  }

  // A reconnect can only reactivate the requested row, even if the newly
  // selected provider account already belongs to this person.
  if (accountId && (!email || existing?.id !== accountId)) {
    logOAuthFailure(provider, 'lookup', 'other_account');
    return { kind: 'other_account' };
  }
  if (!refreshToken && (native || provider === 'microsoft')) {
    logOAuthFailure(provider, 'exchange', 'scope_missing');
    if (native) return { kind: 'scope_missing' };
    return {
      kind: 'failure',
      message: 'Microsoft offline access was not granted. Please reconnect.',
      status: 502,
    };
  }
  const consent = {
    kind: 'consent',
    account: existing?.id ?? email ?? userId,
    loginHint: email,
  } as const;
  if (
    !refreshToken &&
    existing?.is_active === false &&
    existing.deactivated_reason
  )
    return consent;
  const refresh =
    refreshToken ||
    (existing?.refresh_token?.trim() ? existing.refresh_token : null);
  if (!refresh) return consent;
  const credential = {
    access_token: accessToken,
    refresh_token: refresh,
    expires_at: expiresAt,
    account_name: name,
  };
  // The native caller needs the exact inserted id even if another grant
  // changes the active accounts before the calendar list arrives.
  let savedId = existing?.id ?? (native ? randomUUID() : null);
  if (existing) {
    const write = await reactivateCalendarAuthToken(
      supabase,
      existing.id,
      credential,
      refreshToken ? undefined : { createdAt: existing.created_at },
      native && email ? { userId, wsId, provider, email } : undefined
    );
    if (write.error) {
      logOAuthFailure(provider, 'update', { databaseCode: write.error.code });
      return {
        kind: 'failure',
        message: 'Failed to update token',
        status: 500,
      };
    }
    if (!write.matched && native) {
      logOAuthFailure(provider, 'update', 'other_account');
      return { kind: 'other_account' };
    }
    if (!write.matched && !refreshToken) return consent;
  } else {
    const { error: insertError } = await supabase
      .from('calendar_auth_tokens')
      .insert({
        ...(savedId ? { id: savedId } : {}),
        user_id: userId,
        ws_id: wsId,
        provider,
        ...credential,
        account_email: email,
        is_active: true,
        created_at: new Date().toISOString(),
      });
    if (insertError) {
      logOAuthFailure(provider, 'insert', { databaseCode: insertError.code });
      return {
        kind: 'failure',
        message: 'Failed to insert token',
        status: 500,
      };
    }
  }
  const personal = await isKnownPersonalWorkspace(supabase, wsId, provider);
  try {
    if (!native) {
      const active = supabase
        .from('calendar_auth_tokens')
        .select('id')
        .eq('user_id', userId)
        .eq('ws_id', wsId)
        .eq('provider', provider)
        .eq('is_active', true);
      const { data } = await (
        email
          ? active.eq('account_email', email)
          : active.is('account_email', null)
      ).single();
      savedId = data?.id ?? null;
    }
    if (personal && savedId) {
      const list = await calendars(refresh);
      const admin = await createAdminClient({ noCookie: true });
      await saveNewCalendars(admin, {
        accountId: savedId,
        calendars: list,
        provider,
        wsId,
      });
    }
  } catch {
    // Account linking succeeds independently of best-effort calendar discovery.
    logOAuthFailure(provider, 'discovery', 'unavailable');
  }
  return { kind: 'saved', accountId: savedId };
}
