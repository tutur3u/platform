import {
  fromTutoringLearnerPreferencesRow,
  type TutoringLearnerPreferences,
} from '@tuturuuu/internal-api/tutoring-learner-preferences';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  readAllRows,
  readByIds,
} from '@/app/api/v1/workspaces/[wsId]/tutoring/queue/all-rows';

const TABLE = 'workspace_tutoring_learner_preferences';
const COLUMNS =
  'user_id,campus_label,available_weekdays,skip_absence_make_up,note';

/**
 * The app can deploy before the migration that creates the table applies.
 * PostgREST then reports the relation as missing; callers fall back to
 * class-level tutoring behaviour instead of failing the request.
 */
export function isMissingLearnerPreferencesTable(error: unknown) {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  return code === '42P01' || code === 'PGRST205';
}

export interface LearnerPreferencesRead {
  data: Map<string, TutoringLearnerPreferences>;
  /** False while the table does not exist yet. */
  available: boolean;
  error: unknown;
}

type Row = {
  user_id: string;
  campus_label: string | null;
  available_weekdays: number[] | null;
  skip_absence_make_up: boolean;
  note: string | null;
};

/** A thrown client error reads like a returned one, so callers can degrade. */
async function guard(
  read: () => Promise<{ data: Row[]; error: unknown }>
): Promise<{ data: Row[]; error: unknown }> {
  try {
    return await read();
  } catch (error) {
    return { data: [], error };
  }
}

function missingTable(): LearnerPreferencesRead {
  return { data: new Map(), available: false, error: null };
}

/** Preferences of the given learners in one workspace, keyed by user id. */
export async function readTutoringLearnerPreferences(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userIds: readonly string[]
): Promise<LearnerPreferencesRead> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return { data: new Map(), available: true, error: null };
  const result = await guard(() =>
    readByIds(ids, (chunk) =>
      sbAdmin
        .schema('private')
        .from(TABLE)
        .select(COLUMNS)
        .eq('ws_id', wsId)
        .in('user_id', chunk)
    )
  );
  if (result.error) {
    if (isMissingLearnerPreferencesTable(result.error)) return missingTable();
    return { data: new Map(), available: true, error: result.error };
  }
  return {
    data: new Map(
      result.data.map((row) => [
        row.user_id,
        fromTutoringLearnerPreferencesRow(row),
      ])
    ),
    available: true,
    error: null,
  };
}

/**
 * Every stored preference row of one workspace. Rows exist only for learners
 * with non-default settings, so the read stays small; it is paged anyway.
 */
export async function readWorkspaceLearnerPreferences(
  sbAdmin: TypedSupabaseClient,
  wsId: string
): Promise<LearnerPreferencesRead> {
  const result = await guard(() =>
    readAllRows((from, to) =>
      sbAdmin
        .schema('private')
        .from(TABLE)
        .select(COLUMNS)
        .eq('ws_id', wsId)
        .order('user_id', { ascending: true })
        .range(from, to)
    )
  );
  if (result.error) {
    if (isMissingLearnerPreferencesTable(result.error)) return missingTable();
    return { data: new Map(), available: true, error: result.error };
  }
  return {
    data: new Map(
      result.data.map((row) => [
        row.user_id,
        fromTutoringLearnerPreferencesRow(row),
      ])
    ),
    available: true,
    error: null,
  };
}

/** Display-only campus lookup: a read failure is logged and ignored. */
export async function readLearnerCampusMap(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userIds: readonly string[]
) {
  const read = await readTutoringLearnerPreferences(sbAdmin, wsId, userIds);
  if (read.error)
    console.error('Failed to load tutoring learner campuses', {
      error: read.error,
      wsId,
    });
  return new Map(
    [...read.data].flatMap(([userId, preferences]) =>
      preferences.campusLabel ? [[userId, preferences.campusLabel]] : []
    )
  );
}
