import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { Json, TablesUpdate } from '@tuturuuu/types';
import type {
  HabitTracker,
  HabitTrackerEntry,
  HabitTrackerEntryInput,
  HabitTrackerInput,
} from '@tuturuuu/types/primitives/HabitTracker';
import { HabitTrackerError } from './errors';
import {
  chosenPlan,
  comeBack,
  type HabitPlan,
  isMissingColumn,
  isPlanTooLong,
  isReadableHistory,
  mapPlan,
  planColumns,
  planNotReady,
  planTooLong,
} from './plan';
import { habitTrackerUpdateSchema } from './schemas';
import {
  getTrackerOrThrow,
  mapEntryRow,
  mapTrackerRow,
  sanitizeEntryValues,
  sanitizeTrackerInput,
  serializeEntryValues,
} from './service';
import { keepWorkoutFacts } from './workouts';

type TrackerUpdate = TablesUpdate<'workspace_habit_trackers'>;
type Expected = { expected_updated_at?: string };

/** What `.single()` answers when no row matched. */
const isNoRow = (error: { code?: string } | null) => error?.code === 'PGRST116';

/**
 * An app that saves later, after working offline, sends the `updated_at` it
 * last read. If somebody changed the row since then, nothing is written.
 */
const changedElsewhere = (what: string) =>
  new HabitTrackerError(`This ${what} was changed somewhere else`, 409);

/** Writes only what the request names, so two edits of other fields both stay. */
export async function updateHabitTracker(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  input: Partial<HabitTrackerInput> & Expected
) {
  const { data: existing, error: existingError } = await supabase
    .from('workspace_habit_trackers')
    .select('*')
    .eq('ws_id', wsId)
    .eq('id', trackerId)
    .is('archived_at', null)
    .maybeSingle();

  if (existingError) {
    throw new HabitTrackerError('Failed to load habit tracker', 500);
  }

  if (!existing) {
    throw new HabitTrackerError('Habit tracker not found', 404);
  }

  const { expected_updated_at: expected, ...parsed } =
    habitTrackerUpdateSchema.parse(input);
  const row = existing as Record<string, unknown>;
  const current = mapTrackerRow(row);
  if (expected && expected !== current.updated_at) {
    throw changedElsewhere('habit');
  }

  let plan = planColumns(parsed);
  if (Object.keys(mapPlan(row)).length === 0) {
    if (Object.keys(chosenPlan(plan)).length > 0) throw planNotReady();
    plan = {};
  }

  // The whole habit is checked, without the stored plan: it is only read here.
  const {
    is_private: _private,
    rest_days: _rest,
    weekly_days: _weekly,
    plan_history: _history,
    ...stored
  } = current;
  const payload = sanitizeTrackerInput({
    ...stored,
    ...parsed,
    input_schema: parsed.input_schema ?? current.input_schema,
    quick_add_values: parsed.quick_add_values ?? current.quick_add_values,
    composer_config: parsed.composer_config ?? current.composer_config ?? {},
  });
  const fields: TrackerUpdate = {
    name: payload.name,
    description: payload.description ?? null,
    color: payload.color,
    icon: payload.icon,
    tracking_mode: payload.tracking_mode,
    target_period: payload.target_period,
    target_operator: payload.target_operator,
    target_value: payload.target_value,
    primary_metric_key: payload.primary_metric_key,
    aggregation_strategy: payload.aggregation_strategy,
    input_schema: payload.input_schema as unknown as NonNullable<Json>,
    quick_add_values: payload.quick_add_values as unknown as NonNullable<Json>,
    freeze_allowance: payload.freeze_allowance ?? 0,
    recovery_window_periods: payload.recovery_window_periods ?? 0,
    use_case: payload.use_case ?? 'generic',
    template_category: payload.template_category ?? 'custom',
    composer_mode: payload.composer_mode ?? 'advanced_custom',
    composer_config: (payload.composer_config ??
      {}) as unknown as NonNullable<Json>,
    start_date: payload.start_date ?? current.start_date,
    is_active: payload.is_active ?? true,
  };
  const changes: Record<string, unknown> = { ...plan };
  for (const [key, value] of Object.entries(fields)) {
    if (parsed[key as keyof typeof parsed] !== undefined) changes[key] = value;
  }
  if (Object.keys(changes).length === 0) return current;

  let query = supabase
    .from('workspace_habit_trackers')
    .update(changes as TrackerUpdate)
    .eq('ws_id', wsId)
    .eq('id', trackerId)
    .is('archived_at', null);
  if (expected) query = query.eq('updated_at', expected);
  const { data, error } = await query.select('*').single();

  if (isNoRow(error)) {
    if (expected) throw changedElsewhere('habit');
    throw new HabitTrackerError('Habit tracker not found', 404);
  }
  if (isPlanTooLong(error, plan)) throw planTooLong();
  if (isMissingColumn(error)) throw planNotReady();
  if (error) {
    throw new HabitTrackerError('Failed to update habit tracker', 500);
  }

  return mapTrackerRow(data as Record<string, unknown>);
}

export async function archiveHabitTracker(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string
) {
  const { error } = await supabase
    .from('workspace_habit_trackers')
    .update({
      archived_at: new Date().toISOString(),
      is_active: false,
    })
    .eq('ws_id', wsId)
    .eq('id', trackerId)
    .is('archived_at', null);

  if (error) {
    throw new HabitTrackerError('Failed to archive habit tracker', 500);
  }
}

/**
 * Brings an archived habit back, and notes the days without it, so they break
 * no streak. A repeat finds it back and changes nothing.
 */
export async function restoreHabitTracker(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  today = new Date().toISOString().slice(0, 10)
): Promise<HabitTracker> {
  const archived = await getTrackerOrThrow(supabase, wsId, trackerId, {
    archived: true,
  });
  if (!archived.archived_at) return archived;
  const plan: HabitPlan = archived.plan_history
    ? {
        plan_history: comeBack(
          archived.plan_history,
          archived.archived_at.slice(0, 10),
          today
        ),
      }
    : {};
  if (plan.plan_history && !isReadableHistory(plan.plan_history)) {
    throw planTooLong();
  }
  const { data, error } = await supabase
    .from('workspace_habit_trackers')
    .update({ archived_at: null, is_active: true, ...plan } as TrackerUpdate)
    .eq('ws_id', wsId)
    .eq('id', trackerId)
    .eq('updated_at', archived.updated_at)
    .select('*')
    .single();

  if (isNoRow(error)) throw changedElsewhere('habit');
  if (isPlanTooLong(error, plan)) throw planTooLong();
  if (isMissingColumn(error)) throw planNotReady();
  if (error?.code === '23505') {
    throw new HabitTrackerError('Another habit has taken its place', 409);
  }
  if (error) {
    throw new HabitTrackerError('Failed to restore habit tracker', 500);
  }
  return mapTrackerRow(data as Record<string, unknown>);
}

export interface HabitTrackerEntryPage {
  entries: HabitTrackerEntry[];
  /** Send it as `after` for the next page. Null: this was the last one. */
  next: string | null;
}

/**
 * The member's own entries, oldest day first, also of an archived habit. A page
 * goes on after a day and an ID, so entries added meanwhile shift nothing.
 */
export async function listOwnHabitTrackerEntries(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  userId: string,
  page: { limit: number; after?: string; from?: string; to?: string }
): Promise<HabitTrackerEntryPage> {
  await getTrackerOrThrow(supabase, wsId, trackerId, { archived: true });
  let query = supabase
    .from('workspace_habit_tracker_entries')
    .select('*')
    .eq('ws_id', wsId)
    .eq('tracker_id', trackerId)
    .eq('user_id', userId);
  if (page.from) query = query.gte('entry_date', page.from);
  if (page.to) query = query.lte('entry_date', page.to);
  if (page.after) {
    const [day, id] = page.after.split('_');
    query = query.or(
      `entry_date.gt.${day},and(entry_date.eq.${day},id.gt.${id})`
    );
  }
  const { data, error } = await query
    .order('entry_date', { ascending: true })
    .order('id', { ascending: true })
    .limit(page.limit);

  if (error) {
    throw new HabitTrackerError('Failed to load habit tracker entries', 500);
  }
  const entries = (data ?? []).map((row) =>
    mapEntryRow(row as Record<string, unknown>)
  );
  const last = entries.at(-1);
  return {
    entries,
    next:
      last && entries.length === page.limit
        ? `${last.entry_date}_${last.id}`
        : null,
  };
}

export async function updateHabitTrackerEntry(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  entryId: string,
  actorUserId: string,
  {
    expected_updated_at: expected,
    ...input
  }: Partial<HabitTrackerEntryInput> & Expected
) {
  const tracker = await getTrackerOrThrow(supabase, wsId, trackerId);
  const { data: existing, error: existingError } = await supabase
    .from('workspace_habit_tracker_entries')
    .select('*')
    .eq('ws_id', wsId)
    .eq('tracker_id', trackerId)
    .eq('id', entryId)
    .eq('user_id', actorUserId)
    .maybeSingle();

  if (existingError) {
    throw new HabitTrackerError('Failed to load habit tracker entry', 500);
  }

  if (!existing) {
    throw new HabitTrackerError('Habit tracker entry not found', 404);
  }

  const currentEntry = mapEntryRow(existing as Record<string, unknown>);
  if (expected && expected !== currentEntry.updated_at) {
    throw changedElsewhere('entry');
  }
  const sanitized = sanitizeEntryValues(tracker, {
    ...currentEntry,
    ...input,
    entry_date: input.entry_date ?? currentEntry.entry_date,
    // The database answers with an offset, which the check does not accept.
    occurred_at: input.occurred_at,
    values: keepWorkoutFacts(tracker, currentEntry.values, input.values),
    // New values count again. The stored amount belongs to the old ones.
    primary_value:
      input.primary_value === undefined && !input.values
        ? currentEntry.primary_value
        : input.primary_value,
    tags: input.tags ?? currentEntry.tags,
  });

  let query = supabase
    .from('workspace_habit_tracker_entries')
    .update({
      entry_date: sanitized.entry.entry_date,
      occurred_at: sanitized.entry.occurred_at ?? currentEntry.occurred_at,
      values: serializeEntryValues(sanitized.values),
      primary_value: sanitized.primaryValue,
      note: sanitized.entry.note ?? null,
      tags: sanitized.entry.tags ?? [],
    })
    .eq('id', entryId);
  if (expected) query = query.eq('updated_at', expected);
  const { data, error } = await query.select('*').single();

  if (expected && isNoRow(error)) throw changedElsewhere('entry');
  if (error) {
    throw new HabitTrackerError('Failed to update habit tracker entry', 500);
  }

  return mapEntryRow(data as Record<string, unknown>);
}

export async function deleteHabitTrackerEntry(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  entryId: string,
  actorUserId: string
) {
  const { error } = await supabase
    .from('workspace_habit_tracker_entries')
    .delete()
    .eq('ws_id', wsId)
    .eq('tracker_id', trackerId)
    .eq('id', entryId)
    .eq('user_id', actorUserId);

  if (error) {
    throw new HabitTrackerError('Failed to delete habit tracker entry', 500);
  }
}
