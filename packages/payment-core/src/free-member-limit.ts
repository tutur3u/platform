import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { FREE_MEMBER_LIMIT_REACHED } from '@tuturuuu/utils/free-member-limit';

export { FREE_MEMBER_LIMIT_REACHED };

export type WorkspaceMemberType = 'GUEST' | 'MEMBER';

/** Places of a workspace on the Free plan. Guests take none. */
export interface FreeMemberPlaces {
  maxMembers: number;
  used: number;
  /** Open invitations for full members. They reserve nothing. */
  pending: number;
}

type PlacesRow = { max_members: number; used: number; pending: number };
type PlacesClient = {
  rpc: (
    name: 'get_free_member_places',
    args: { p_ws_id: string }
  ) => PromiseLike<{
    data: PlacesRow[] | null;
    error: { message?: string } | null;
  }>;
};

/**
 * The places of a workspace the Free member limit applies to, or null when no
 * limit applies. A failed lookup also gives null: this only shapes the answer,
 * and the database rule still decides when somebody joins.
 */
export async function getFreeMemberPlaces(
  admin: TypedSupabaseClient,
  wsId: string
): Promise<FreeMemberPlaces | null> {
  try {
    const db = admin.schema('private') as unknown as PlacesClient;
    const { data, error } = await db.rpc('get_free_member_places', {
      p_ws_id: wsId,
    });
    if (error) throw new Error(error.message);
    const row = data?.[0];
    return row
      ? { maxMembers: row.max_members, pending: row.pending, used: row.used }
      : null;
  } catch (error) {
    console.error('Failed to read the free member places', { error, wsId });
    return null;
  }
}

export function freeMemberLimitMessage(maxMembers?: number): string {
  const full = maxMembers
    ? `This workspace is full: the Free plan has room for ${maxMembers} members.`
    : 'This workspace is full: the Free plan has no place left.';
  return `${full} An administrator can remove someone or choose a paid plan.`;
}

/** Whether a database error says that the workspace is full. */
export function isFreeMemberLimitError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string' &&
    error.message.includes(FREE_MEMBER_LIMIT_REACHED)
  );
}
