import 'server-only';

import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export const partners = ['easy', 'easy-test'] as const;
export type Partner = (typeof partners)[number];

export type Environment =
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; entry: boolean; push: boolean; families: number };

export async function readEnvironment(
  client: TypedSupabaseClient,
  partner: Partner
): Promise<Environment> {
  try {
    const db = client.schema('private');
    const { data, error } = await db
      .from('parent_portal_partners')
      .select('ws_id, enabled, push_enabled')
      .eq('partner', partner)
      .maybeSingle();
    if (error) return { kind: 'error' };
    if (!data) return { kind: 'missing' };

    const result = await db
      .from('parent_portal_verifications')
      .select('id', { count: 'exact', head: true })
      .eq('partner', partner)
      .eq('ws_id', data.ws_id)
      .is('revoked_at', null);
    if (result.error || result.count === null) return { kind: 'error' };
    return {
      kind: 'ready',
      entry: data.enabled,
      push: data.push_enabled,
      families: result.count,
    };
  } catch {
    return { kind: 'error' };
  }
}
