import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { MiraToolContext } from '../../mira-tool-types';

/**
 * Admin client for a tool call. Stream tool calls run after the response has
 * started, where `cookies()` throws, so this prefers the client the route
 * resolved at request start and otherwise builds one that reads no cookies.
 */
export async function resolveToolAdminClient(
  ctx: Pick<MiraToolContext, 'adminSupabase'>
): Promise<TypedSupabaseClient> {
  if (ctx.adminSupabase) return ctx.adminSupabase;
  return (await createAdminClient({
    noCookie: true,
  })) as TypedSupabaseClient;
}
