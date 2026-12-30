import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type {
  HabitTracker,
  HabitTrackerInput,
} from '@tuturuuu/types/primitives/HabitTracker';
import { readWorkspaceSecretValues } from '@tuturuuu/utils/workspace-secrets/read';
import { HABITS_ENABLED_SECRET } from '@/lib/habits/constants';
import { HabitTrackerError } from './errors';

export interface HabitTrackerAccess {
  isOn: boolean;
  isPersonal: boolean;
}

/**
 * Habit trackers are on in every personal workspace, unless somebody has
 * switched them off there. A team has to switch them on. Whether a workspace is
 * personal comes from its own row, never from the request. This is not about
 * the older scheduled habits, which still need the setting everywhere.
 */
export async function readHabitTrackerAccess(
  sbAdmin: TypedSupabaseClient,
  wsId: string
): Promise<HabitTrackerAccess> {
  const [settings, { data, error }] = await Promise.all([
    readWorkspaceSecretValues(sbAdmin, wsId, [HABITS_ENABLED_SECRET]),
    sbAdmin.from('workspaces').select('personal').eq('id', wsId).maybeSingle(),
  ]);
  // Without an answer nothing is on, and no app takes it for a "no".
  if (error) throw new HabitTrackerError('Failed to load the workspace', 500);
  const isPersonal = data?.personal === true;
  const [newest] = settings;
  return { isPersonal, isOn: newest ? newest.value === 'true' : isPersonal };
}

/** A habit that is private is there for the person who made it, and no other. */
export const maySee = (
  tracker: Pick<HabitTracker, 'is_private' | 'created_by'>,
  viewerId: string
) => !tracker.is_private || tracker.created_by === viewerId;

/** A habit is private in the workspace of one person, never in a team. */
export function assertMayBePrivate(
  input: Pick<HabitTrackerInput, 'is_private'>,
  { isPersonal }: HabitTrackerAccess
) {
  if (input.is_private && !isPersonal)
    throw new HabitTrackerError(
      'A private habit needs a personal workspace',
      422
    );
}
