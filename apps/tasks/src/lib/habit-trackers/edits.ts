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
  changedPlanKeys,
  type HabitPlan,
  earliestDay,
  goAway,
  hasPlan,
  isMissingColumn,
  isPlanTooLong,
  isReadableHistory,
  mapPlan,
  nextHistory,
  PLAN_KEYS,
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
type ExpectedEntryVersion = Expected & { expected_revision?: number };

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
  input: Partial<HabitTrackerInput> & Expected,
  today = new Date().toISOString().slice(0, 10)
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
  const keepsPlans = Object.keys(mapPlan(row)).length > 0;
  if (!keepsPlans) {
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
  const planned = keepsPlans ? changedPlanKeys(current, changes) : [];
  if (planned.length > 0) {
    const writesPlan = Object.keys(chosenPlan(plan)).length > 0;
    if (!expected && (hasPlan(current) || writesPlan)) {
      // An app that cannot say what it last read may undo a newer plan. It shows
      // this text to the person, who cannot do anything about it by reloading.
      throw new HabitTrackerError(
        'Update the app to change the goal of this habit',
        409
      );
    }
    // The history holds goals and days, not the period or the comparison.
    const closes = planned.some(
      (key) => key !== 'target_period' && key !== 'target_operator'
    );
    if (expected && closes) {
      const plan_history = nextHistory(current, plan.plan_history, today);
      plan = { ...plan, plan_history };
      changes.plan_history = plan_history;
    }
    if (plan.plan_history && !isReadableHistory(plan.plan_history)) {
      throw planTooLong();
    }
  } else if (keepsPlans && !expected) {
    // A goal that only repeats what was read must not undo a newer one.
    for (const key of PLAN_KEYS) delete changes[key];
  }
  if (Object.keys(changes).length === 0) return current;
  const guard = expected ?? (planned.length > 0 ? current.updated_at : null);

  let query = supabase
    .from('workspace_habit_trackers')
    .update(changes as TrackerUpdate)
    .eq('ws_id', wsId)
    .eq('id', trackerId)
    .is('archived_at', null);
  if (guard) query = query.eq('updated_at', guard);
  const { data, error } = await query.select('*').single();

  if (isNoRow(error)) {
    if (guard) throw changedElsewhere('habit');
    throw new HabitTrackerError('Habit tracker not found', 404);
  }
  if (isPlanTooLong(error, plan)) throw planTooLong();
  if (isMissingColumn(error)) throw planNotReady();
  if (error) {
    throw new HabitTrackerError('Failed to update habit tracker', 500);
  }

  return mapTrackerRow(data as Record<string, unknown>);
}

/**
 * Archives a habit. With the person's own day, the pause starts here, so that
 * both its ends are days of one calendar. A repeat changes nothing.
 */
export async function archiveHabitTracker(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  { today, expected }: { today?: string; expected?: string } = {}
) {
  const read = () =>
    getTrackerOrThrow(supabase, wsId, trackerId, { archived: true });
  const current = await read();
  if (current.archived_at) return;
  if (expected && expected !== current.updated_at) {
    throw changedElsewhere('habit');
  }
  const history =
    today && current.plan_history
      ? goAway(current.plan_history, today)
      : undefined;
  // A full history takes no pause, but the habit can still be archived.
  const plan: HabitPlan =
    history && isReadableHistory(history) ? { plan_history: history } : {};
  const guarded = Boolean(expected || plan.plan_history);
  const write = async (pause: HabitPlan) => {
    let query = supabase
      .from('workspace_habit_trackers')
      .update({
        archived_at: new Date().toISOString(),
        is_active: false,
        ...pause,
      } as TrackerUpdate)
      .eq('ws_id', wsId)
      .eq('id', trackerId)
      .is('archived_at', null);
    if (guarded) query = query.eq('updated_at', current.updated_at);
    return (await query.select('id').single()).error;
  };

  let error = await write(plan);
  if (isPlanTooLong(error, plan) || isMissingColumn(error)) {
    error = await write({});
  }
  if (!error) return;
  if (!isNoRow(error)) {
    throw new HabitTrackerError('Failed to archive habit tracker', 500);
  }
  // Writing again could undo a restore, so the app decides after reading.
  if (!(await read()).archived_at) throw changedElsewhere('habit');
}

/**
 * Brings an archived habit back, and notes the days without it, so they break
 * no streak. A repeat finds it back and changes nothing.
 */
export async function restoreHabitTracker(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  today = earliestDay(),
  expected?: string
): Promise<HabitTracker> {
  const archived = await getTrackerOrThrow(supabase, wsId, trackerId, {
    archived: true,
  });
  if (!archived.archived_at) return archived;
  if (expected && expected !== archived.updated_at) {
    throw changedElsewhere('habit');
  }
  const plan: HabitPlan = archived.plan_history
    ? {
        plan_history: comeBack(
          archived.plan_history,
          archived.archived_at,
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

  if (isNoRow(error)) {
    // Two requests at once: the other one may have brought it back.
    const current = await getTrackerOrThrow(supabase, wsId, trackerId, {
      archived: true,
    });
    if (!current.archived_at) return current;
    throw changedElsewhere('habit');
  }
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
    expected_revision: expectedRevision,
    ...input
  }: Partial<HabitTrackerEntryInput> & ExpectedEntryVersion
) {
  const tracker = await getTrackerOrThrow(supabase, wsId, trackerId);
  const { data: existing, error: existingError } = await supabase
    .from('workspace_habit_tracker_entries')
    .select(expectedRevision === undefined ? '*' : '*,revision')
    .eq('ws_id', wsId)
    .eq('tracker_id', trackerId)
    .eq('id', entryId)
    .eq('user_id', actorUserId)
    .maybeSingle();

  if (expectedRevision !== undefined && isMissingColumn(existingError)) {
    throw new HabitTrackerError('Habit entry revisions are unavailable', 501);
  }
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
    .eq('id', entryId)
    .eq('ws_id', wsId)
    .eq('tracker_id', trackerId)
    .eq('user_id', actorUserId);
  if (expected) query = query.eq('updated_at', expected);
  if (expectedRevision !== undefined)
    query = query.eq('revision', expectedRevision);
  const { data, error } = await query.select('*').single();

  if (expectedRevision !== undefined && isMissingColumn(error)) {
    throw new HabitTrackerError('Habit entry revisions are unavailable', 501);
  }
  if ((expected || expectedRevision !== undefined) && isNoRow(error)) {
    throw changedElsewhere('entry');
  }
  if (error) {
    throw new HabitTrackerError('Failed to update habit tracker entry', 500);
  }

  return mapEntryRow(data as Record<string, unknown>);
}

/** Deletes an own entry. One that is gone already is no error. */
export async function deleteHabitTrackerEntry(
  supabase: TypedSupabaseClient,
  wsId: string,
  trackerId: string,
  entryId: string,
  actorUserId: string,
  expected?: string,
  expectedRevision?: number
) {
  const own = {
    ws_id: wsId,
    tracker_id: trackerId,
    id: entryId,
    user_id: actorUserId,
  };
  let query = supabase
    .from('workspace_habit_tracker_entries')
    .delete()
    .match(own);
  if (expected) query = query.eq('updated_at', expected);
  if (expectedRevision !== undefined)
    query = query.eq('revision', expectedRevision);
  const { data, error } = await query.select('id');

  if (expectedRevision !== undefined && isMissingColumn(error)) {
    throw new HabitTrackerError('Habit entry revisions are unavailable', 501);
  }
  if (error) {
    throw new HabitTrackerError('Failed to delete habit tracker entry', 500);
  }
  if ((!expected && expectedRevision === undefined) || data.length > 0) return;
  const { data: left, error: leftError } = await supabase
    .from('workspace_habit_tracker_entries')
    .select('id')
    .match(own)
    .maybeSingle();
  if (leftError) {
    throw new HabitTrackerError('Failed to load habit tracker entry', 500);
  }
  if (left) throw changedElsewhere('entry');
}
