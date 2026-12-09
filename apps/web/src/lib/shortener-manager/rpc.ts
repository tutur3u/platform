import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { Database, Json } from '@tuturuuu/types';

export type ShortenerManagerAction =
  | 'list'
  | 'get'
  | 'stats'
  | 'create'
  | 'update'
  | 'delete'
  | 'invalid';

// The manager RPC exchanges JSON and is owned by the Shortener migration.
type ShortenerDatabase = Omit<Database, 'private'> & {
  private: Omit<Database['private'], 'Functions'> & {
    Functions: Database['private']['Functions'] & {
      manage_platform_shortener_links: {
        Args: { p_actor_id: string; p_action: string; p_input: Json };
        Returns: Json;
      };
    };
  };
};

/**
 * Runs one manager operation for a verified actor. The database function
 * rechecks staff identity, root membership, role management and suspensions on
 * every call, so the API and the manager page share one access decision.
 */
export async function callShortenerManager(
  actorId: string,
  action: ShortenerManagerAction,
  input: Json
) {
  const admin = await createAdminClient<ShortenerDatabase>({
    noCookie: true,
    auditActorId: actorId,
  });
  return admin.schema('private').rpc('manage_platform_shortener_links', {
    p_actor_id: actorId,
    p_action: action,
    p_input: input,
  });
}
