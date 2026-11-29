import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { z } from 'zod';

export async function readGoogleLoginFlow(code: string) {
  try {
    const admin = await createAdminClient({ noCookie: true });
    const { data, error } = await admin.rpc('read_external_app_google_flow', {
      p_code: code,
    });
    const actor = z.uuid().safeParse(data);
    if (!error && actor.success) return actor.data;
  } catch {
    console.warn('Google sign-in flow evidence unavailable');
  }
}

export async function recordGoogleLogin(
  client: TypedSupabaseClient,
  accessToken: string,
  userId: string
) {
  try {
    const { data, error } = await client.auth.getClaims(accessToken);
    const claims = data?.claims;
    const sessionId = z.uuid().safeParse(claims?.session_id);
    if (error || claims?.sub !== userId || !sessionId.success) return;

    const admin = await createAdminClient({ noCookie: true });
    const result = await admin.rpc('record_external_app_google_login', {
      p_user_id: userId,
      p_session_id: sessionId.data,
    });
    if (result.error) console.warn('Unable to record Google sign-in event');
  } catch {
    console.warn('Unable to record Google sign-in event');
  }
}
