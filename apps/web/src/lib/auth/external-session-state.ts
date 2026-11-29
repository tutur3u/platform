import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { z } from 'zod';

const sessionState = z.object({
  authentication: z
    .object({
      authenticatedAt: z.string(),
      provider: z.enum(['google', 'password', 'magiclink']),
    })
    .nullable(),
  role: z.enum(['MEMBER', 'GUEST']).nullable(),
  roleIds: z.array(z.uuid()),
  sessionExpiresAt: z.iso.datetime({ offset: true }).nullable(),
});

export async function readExternalSessionState(
  admin: TypedSupabaseClient,
  userId: string,
  sessionId: string,
  workspaceId?: string
) {
  const { data, error } = await admin.rpc('get_external_app_session_state', {
    p_user_id: userId,
    p_session_id: sessionId,
    ...(workspaceId ? { p_workspace_id: workspaceId } : {}),
  });
  if (error) return { ok: false } as const;
  const result = sessionState.nullable().safeParse(data);
  return result.success
    ? ({ ok: true, session: result.data } as const)
    : ({ ok: false } as const);
}

export async function revokeExternalOriginSession(
  admin: TypedSupabaseClient,
  userId: string,
  sessionId: string
) {
  const { data, error } = await admin.rpc(
    'revoke_external_app_origin_session',
    { p_user_id: userId, p_session_id: sessionId }
  );
  return error || typeof data !== 'boolean' ? null : data;
}
