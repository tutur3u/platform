import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { MfaSessionProof } from '@tuturuuu/utils/required-mfa-policy';

/** A registered CLI session as listed to its owner. */
export type CliSessionSummary = {
  createdAt: string;
  expiresAt: string;
  id: string;
  label: string;
  lastRefreshedAt: string | null;
  minterSessionId: string | null;
  origin: 'interactive' | 'remote';
  revokedAt: string | null;
  targetHost: string | null;
};

export type CliRemoteTokenMintStatus =
  | 'chaining_denied'
  | 'minted'
  | 'minter_inactive'
  | 'rate_limited'
  | 'scope_escalation';

export type CliRemoteTokenExchangeResult =
  | {
      aiConsentRequired: boolean;
      label: string;
      mfa: MfaSessionProof | null;
      sessionId: string;
      status: 'exchanged';
      userId: string;
    }
  | { status: 'expired' | 'invalid' | 'minter_inactive' | 'replayed' };

export type CliSessionRevokeStatus =
  | 'actor_inactive'
  | 'already_revoked'
  | 'forbidden'
  | 'not_found'
  | 'revoked';

/**
 * The CLI session registry (`private.cli_sessions` and friends). Every
 * method maps to one service-role routine; the routine owns the atomicity,
 * the mint limit and the audit row.
 */
export interface CliSessionStore {
  exchangeRemoteToken(input: {
    refreshTtlSeconds: number;
    tokenHash: string;
  }): Promise<CliRemoteTokenExchangeResult>;
  list(input: {
    actorSessionId: string;
    userId: string;
  }): Promise<
    | { sessions: CliSessionSummary[]; status: 'ok' }
    | { status: 'actor_inactive' }
  >;
  mintRemoteToken(input: {
    aiConsentRequired: boolean;
    label: string;
    mfa: MfaSessionProof | null;
    minterSessionId: string;
    scopes: string[] | null;
    targetHost: string;
    tokenHash: string;
    ttlSeconds: number;
    userId: string;
  }): Promise<{ expiresAt: string | null; status: CliRemoteTokenMintStatus }>;
  refresh(input: {
    refreshTtlSeconds: number;
    sessionId: string;
    userId: string;
  }): Promise<
    | { label: string; origin: 'interactive' | 'remote'; status: 'active' }
    | { status: 'inactive' }
  >;
  register(input: {
    label: string;
    refreshTtlSeconds: number;
    userId: string;
  }): Promise<string>;
  revoke(input: {
    actorSessionId: string | null;
    sessionId: string;
    userId: string;
  }): Promise<{ status: CliSessionRevokeStatus }>;
}

type PrivateRpc = (
  name: string,
  args: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

async function privateRpc(): Promise<PrivateRpc> {
  const admin = await createAdminClient({ noCookie: true });
  const db = admin.schema('private') as unknown as { rpc: PrivateRpc };
  return (name, args) => db.rpc(name, args);
}

async function call<T>(name: string, args: Record<string, unknown>) {
  const rpc = await privateRpc();
  const { data, error } = await rpc(name, args);
  // The message names the routine only; inputs may hold a token digest.
  if (error) throw new Error(`${name} failed`);
  return data as T;
}

export const supabaseCliSessionStore: CliSessionStore = {
  exchangeRemoteToken: ({ refreshTtlSeconds, tokenHash }) =>
    call('cli_remote_token_exchange', {
      p_refresh_ttl_seconds: refreshTtlSeconds,
      p_token_hash: tokenHash,
    }),
  list: ({ actorSessionId, userId }) =>
    call('cli_session_list', {
      p_actor_session_id: actorSessionId,
      p_user_id: userId,
    }),
  mintRemoteToken: (input) =>
    call('cli_remote_token_mint', {
      p_ai_consent_required: input.aiConsentRequired,
      p_label: input.label,
      p_mfa: input.mfa,
      p_minter_session_id: input.minterSessionId,
      p_scopes: input.scopes,
      p_target_host: input.targetHost,
      p_token_hash: input.tokenHash,
      p_ttl_seconds: input.ttlSeconds,
      p_user_id: input.userId,
    }),
  refresh: ({ refreshTtlSeconds, sessionId, userId }) =>
    call('cli_session_refresh', {
      p_refresh_ttl_seconds: refreshTtlSeconds,
      p_session_id: sessionId,
      p_user_id: userId,
    }),
  register: async ({ label, refreshTtlSeconds, userId }) => {
    const id = await call<unknown>('cli_session_register', {
      p_label: label,
      p_refresh_ttl_seconds: refreshTtlSeconds,
      p_user_id: userId,
    });
    if (typeof id !== 'string') throw new Error('cli_session_register failed');
    return id;
  },
  revoke: ({ actorSessionId, sessionId, userId }) =>
    call('cli_session_revoke', {
      p_actor_session_id: actorSessionId,
      p_session_id: sessionId,
      p_user_id: userId,
    }),
};
