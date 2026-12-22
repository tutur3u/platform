import 'server-only';

import { randomBytes } from 'node:crypto';
import { getSquareOAuthAppConfig } from './app-credentials-store';
import {
  createSquareAuthorizeUrl,
  exchangeSquareOAuthCode,
  parseSquareScopes,
} from './client';
import { upsertConnectionToken, validateConnection } from './connection-store';
import {
  getPrivateAdmin,
  type SupabaseErrorLike,
  upsertSettings,
} from './settings-store';
import type { SquareEnvironment } from './types';

type SquareOAuthStateRow = {
  created_by: string | null;
  environment: SquareEnvironment;
  expires_at: string;
  return_to: string | null;
  state: string;
  ws_id: string;
};

export async function createInventorySquareOAuthStart({
  environment,
  origin,
  returnTo,
  userId,
  wsId,
}: {
  environment: SquareEnvironment;
  origin: string;
  returnTo?: string | null;
  userId: string;
  wsId: string;
}) {
  const config = await getSquareOAuthAppConfig({ environment, origin, wsId });
  const privateAdmin = await getPrivateAdmin();
  const state = randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const { error } = (await privateAdmin
    .from('inventory_square_oauth_states' as never)
    .insert({
      created_by: userId,
      environment,
      expires_at: expiresAt,
      return_to: returnTo ?? null,
      state,
      ws_id: wsId,
    } as never)) as { error: SupabaseErrorLike };

  if (error) throw new Error(error.message ?? 'Failed to create OAuth state');

  return {
    authorizeUrl: createSquareAuthorizeUrl({ config, environment, state }),
  };
}

/** The workspace a pending connection belongs to, so its caller can be checked. */
export async function getInventorySquareOAuthWorkspaceId(state: string) {
  const privateAdmin = await getPrivateAdmin();
  const { data, error } = (await privateAdmin
    .from('inventory_square_oauth_states' as never)
    .select('ws_id')
    .eq('state', state)
    .is('consumed_at', null)
    .maybeSingle()) as {
    data: Pick<SquareOAuthStateRow, 'ws_id'> | null;
    error: SupabaseErrorLike;
  };

  if (error) throw new Error(error.message ?? 'OAuth failed');
  return data?.ws_id ?? null;
}

/**
 * Finishes a connection for the person who started it. The caller must have
 * checked that `userId` may manage inventory setup in `wsId`.
 */
export async function completeInventorySquareOAuthCallback({
  code,
  origin,
  state,
  userId,
  wsId,
}: {
  code: string;
  origin: string;
  state: string;
  userId: string;
  wsId: string;
}) {
  const privateAdmin = await getPrivateAdmin();
  const now = new Date().toISOString();
  // One conditional update claims the state, so of two callbacks only one wins.
  const result = (await privateAdmin
    .from('inventory_square_oauth_states' as never)
    .update({ consumed_at: now } as never)
    .eq('state', state)
    .eq('ws_id', wsId)
    .eq('created_by', userId)
    .is('consumed_at', null)
    .gt('expires_at', now)
    .select('state, ws_id, environment, created_by, return_to, expires_at')
    .maybeSingle()) as {
    data: SquareOAuthStateRow | null;
    error: SupabaseErrorLike;
  };

  if (result.error) throw new Error(result.error.message ?? 'OAuth failed');
  if (!result.data) throw new Error('Square OAuth state is invalid');

  const config = await getSquareOAuthAppConfig({
    environment: result.data.environment,
    origin,
    wsId: result.data.ws_id,
  });
  const token = await exchangeSquareOAuthCode({
    code,
    config,
    environment: result.data.environment,
  });
  if (!token.access_token) throw new Error('Square OAuth returned no token');

  await upsertConnectionToken({
    accessToken: token.access_token,
    authMethod: 'oauth',
    environment: result.data.environment,
    expiresAt: token.expires_at ?? null,
    merchantId: token.merchant_id ?? null,
    refreshToken: token.refresh_token ?? null,
    scopes: parseSquareScopes(token.scope),
    userId: result.data.created_by,
    wsId: result.data.ws_id,
  });
  await upsertSettings({
    payload: { environment: result.data.environment },
    userId: result.data.created_by,
    wsId: result.data.ws_id,
  });
  await validateConnection({
    environment: result.data.environment,
    wsId: result.data.ws_id,
  });

  return {
    returnTo: result.data.return_to,
    wsId: result.data.ws_id,
  };
}
