import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type {
  HabitTracker,
  HabitTrackerInput,
} from '@tuturuuu/types/primitives/HabitTracker';
import { HabitTrackerError } from './errors';

/**
 * Private habits stay on the device of the person for now. The order counts:
 * a server that knows `is_private` has to refuse it before the database gets
 * that column. This goes on last, after the database has its own rule for it,
 * in a change of its own that is reviewed.
 */
const PRIVATE_HABITS_SYNC: boolean = false;

export interface HabitTrackerAccess {
  isPersonal: boolean;
  /** Whether a habit may be marked as private here. */
  takesPrivate: boolean;
}

/**
 * Habit trackers are there in every workspace, for its members. Whether a
 * workspace is personal comes from its own row, never from the request.
 */
export async function readHabitTrackerAccess(
  sbAdmin: TypedSupabaseClient,
  wsId: string
): Promise<HabitTrackerAccess> {
  const { data, error } = await sbAdmin
    .from('workspaces')
    .select('personal')
    .eq('id', wsId)
    .maybeSingle();
  if (error) throw new HabitTrackerError('Failed to load the workspace', 500);
  const isPersonal = data?.personal === true;
  return { isPersonal, takesPrivate: isPersonal && PRIVATE_HABITS_SYNC };
}

/** A habit that is private is there for the person who made it, and no other. */
export const maySee = (
  tracker: Pick<HabitTracker, 'is_private' | 'created_by'>,
  viewerId: string
) => !tracker.is_private || tracker.created_by === viewerId;

/** A habit is private in the workspace of one person, never in a team. */
export function assertMayBePrivate(
  input: Pick<HabitTrackerInput, 'is_private'>,
  { isPersonal, takesPrivate }: HabitTrackerAccess
) {
  if (input.is_private && !takesPrivate)
    throw new HabitTrackerError(
      isPersonal
        ? "Private habits can't sync yet. They stay on this device."
        : 'A private habit needs a personal workspace',
      422
    );
}
