import 'server-only';

import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { EasyLink } from './easy-links';

export const partners = ['easy', 'easy-test'] as const;
export type Partner = (typeof partners)[number];

export type Environment =
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; entry: boolean; push: boolean; families: number | null };

export async function readEnvironment(
  client: TypedSupabaseClient,
  partner: Partner,
  link?: EasyLink
): Promise<Environment> {
  try {
    const db = client.schema('private');
    const { data, error } = link
      ? { data: link.ws_id ? link : null, error: null }
      : await db
          .from('parent_portal_partners')
          .select('ws_id, enabled, push_enabled')
          .eq('partner', partner)
          .maybeSingle();
    if (error) return { kind: 'error' };
    if (!data?.ws_id) return { kind: 'missing' };

    const result = await db
      .from('parent_portal_verifications')
      .select('id', { count: 'exact', head: true })
      .eq('partner', partner)
      .eq('ws_id', data.ws_id)
      .is('revoked_at', null);
    const families = result.error ? null : result.count;
    if (!link && families === null) return { kind: 'error' };
    return {
      kind: 'ready',
      entry: data.enabled,
      push: data.push_enabled,
      families,
    };
  } catch {
    return { kind: 'error' };
  }
}
