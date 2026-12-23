import { isProviderCalendarEvent } from '@tuturuuu/utils/calendar-preview-blocked';
import { sanitizeLogValue } from '@tuturuuu/utils/log-sanitizer';
import { NextResponse } from 'next/server';
import { revokeHabitSkip } from '@/lib/calendar/habit-skips';
import type { PreviewEvent } from '@/lib/calendar/unified-scheduler/preview-engine';
import {
  decryptField,
  encryptEventForStorage,
  getWorkspaceKeyForWrite,
} from '@/lib/workspace-encryption';

type SchedulingMetadataRow = {
  bumped_habits: number | null;
  events_created: number | null;
  habits_scheduled: number | null;
  last_message: string | null;
  last_scheduled_at: string | null;
  last_status: string | null;
  tasks_scheduled: number | null;
  window_days: number | null;
};

type UpsertSchedulingMetadataArgs = {
  p_bumped_habits: number;
  p_events_created: number;
  p_habits_scheduled: number;
  p_message: string;
  p_status: string;
  p_tasks_scheduled: number;
  p_window_days: number;
  p_ws_id: string;
};

type PrivateSchedulingClient = {
  from(table: 'workspace_scheduling_metadata'): {
    select(columns: '*'): {
      eq(
        column: 'ws_id',
        value: string
      ): {
        single(): Promise<{ data: SchedulingMetadataRow | null }>;
      };
    };
  };
  rpc(
    fn: 'upsert_scheduling_metadata',
    args: UpsertSchedulingMetadataArgs
  ): Promise<{ data: SchedulingMetadataRow | null }>;
};

export function getPrivateSchedulingClient(client: {
  schema: (schema: 'private') => unknown;
}) {
  return client.schema('private') as PrivateSchedulingClient;
}

/** The habits and tasks a run plans. Events of anything else stay as they are. */
export interface PlannedSources {
  habitIds: ReadonlySet<string>;
  taskIds: ReadonlySet<string>;
  /** Planned tasks that get less time than they need: they keep their events. */
  shortTaskIds?: ReadonlySet<string>;
}

/** Limits a write to events that are still unlocked and in no provider calendar. */
function whereMovable(query: any) {
  return query
    .eq('locked', false)
    .is('external_event_id', null)
    .is('google_event_id', null)
    .or('provider.is.null,provider.eq.tuturuuu');
}

/**
 * Apply preview events using min-max strategy
 *
 * Strategy: Prioritize UPDATING existing events over delete/insert
 * 1. Fetch the existing events of the planned habits and tasks in the window
 * 2. Match preview events with existing events by source_id + occurrence
 * 3. UPDATE matched events (reposition them)
 * 4. INSERT only when no existing event can be reused
 * 5. DELETE orphaned events that aren't in the preview, except those of a
 *    task that did not get all the time it needs
 *
 * Only events whose every habit and task is in `planned` are updated or
 * deleted, and only while they are unlocked and in no provider calendar.
 *
 * This minimizes database writes and preserves event IDs where possible.
 */
export async function createEventsFromPreview(
  supabase: any,
  wsId: string,
  previewEvents: PreviewEvent[],
  windowDays: number,
  planned: PlannedSources
) {
  const warnings: string[] = [];
  const stats = {
    updated: 0,
    created: 0,
    deleted: 0,
    reused: 0,
    clearedHabitEvents: 0,
  };

  // Get workspace encryption key (if encryption is enabled)
  const workspaceKey = await getWorkspaceKeyForWrite(wsId);

  // Calculate the scheduling window
  const windowStart = new Date();
  const windowEnd = new Date();
  windowEnd.setDate(windowEnd.getDate() + windowDays);

  // ============================================================================
  // STEP 1: Fetch all existing scheduled events in the window
  // ============================================================================

  interface ExistingEvent {
    id: string;
    title: string;
    start_at: string;
    end_at: string;
    habit_id: string | null;
    task_id: string | null;
    locked: boolean;
    color: string | null;
    is_encrypted: boolean | null;
    occurrence_date?: string;
    junction_type?: 'habit' | 'task';
  }

  const linkedEvents: ExistingEvent[] = [];
  const keptEventIds = new Set<string>();
  const usedEventIds = new Set<string>();

  // Fetch habit events linked via junction table
  const { data: junctionHabitEvents, error: habitLinksError } = await supabase
    .from('habit_calendar_events')
    .select(`
      habit_id,
      occurrence_date,
      event_id,
      workspace_calendar_events!inner(id, title, start_at, end_at, locked, color, is_encrypted, ws_id, provider, external_event_id, google_event_id)
    `)
    .eq('workspace_calendar_events.ws_id', wsId)
    .eq('workspace_calendar_events.locked', false)
    .gte('workspace_calendar_events.start_at', windowStart.toISOString())
    .lte('workspace_calendar_events.start_at', windowEnd.toISOString());

  if (habitLinksError) throw habitLinksError;

  if (junctionHabitEvents) {
    for (const link of junctionHabitEvents as any[]) {
      const event = link.workspace_calendar_events;
      if (
        !planned.habitIds.has(link.habit_id) ||
        isProviderCalendarEvent(event)
      ) {
        keptEventIds.add(event.id);
      }
      if (!linkedEvents.find((e) => e.id === event.id)) {
        linkedEvents.push({
          id: event.id,
          title: event.title,
          start_at: event.start_at,
          end_at: event.end_at,
          habit_id: link.habit_id,
          task_id: null,
          locked: event.locked,
          color: event.color,
          is_encrypted: event.is_encrypted,
          occurrence_date: link.occurrence_date,
          junction_type: 'habit',
        });
      }
    }
  }

  // Fetch task events linked via junction table
  const { data: junctionTaskEvents, error: taskLinksError } = await supabase
    .from('task_calendar_events')
    .select(`
      task_id,
      event_id,
      workspace_calendar_events!inner(id, title, start_at, end_at, locked, color, is_encrypted, ws_id, provider, external_event_id, google_event_id)
    `)
    .eq('workspace_calendar_events.ws_id', wsId)
    .eq('workspace_calendar_events.locked', false)
    .gte('workspace_calendar_events.start_at', windowStart.toISOString())
    .lte('workspace_calendar_events.start_at', windowEnd.toISOString());

  if (taskLinksError) throw taskLinksError;

  if (junctionTaskEvents) {
    for (const link of junctionTaskEvents as any[]) {
      const event = link.workspace_calendar_events;
      if (
        !planned.taskIds.has(link.task_id) ||
        isProviderCalendarEvent(event)
      ) {
        keptEventIds.add(event.id);
      }
      if (!linkedEvents.find((e) => e.id === event.id)) {
        linkedEvents.push({
          id: event.id,
          title: event.title,
          start_at: event.start_at,
          end_at: event.end_at,
          habit_id: null,
          task_id: link.task_id,
          locked: event.locked,
          color: event.color,
          is_encrypted: event.is_encrypted,
          junction_type: 'task',
        });
      }
    }
  }

  const existingEvents = linkedEvents.filter((e) => !keptEventIds.has(e.id));

  // Build lookup maps for efficient matching
  // For habits: group by habit_id, then by occurrence_date
  const habitEventsByIdAndDate = new Map<string, ExistingEvent[]>();
  // For tasks: group by task_id
  const taskEventsById = new Map<string, ExistingEvent[]>();

  for (const event of existingEvents) {
    if (event.habit_id) {
      const occurrenceDate =
        event.occurrence_date || event.start_at.split('T')[0];
      const key = `${event.habit_id}:${occurrenceDate}`;
      if (!habitEventsByIdAndDate.has(key)) {
        habitEventsByIdAndDate.set(key, []);
      }
      habitEventsByIdAndDate.get(key)!.push(event);
    } else if (event.task_id) {
      if (!taskEventsById.has(event.task_id)) {
        taskEventsById.set(event.task_id, []);
      }
      taskEventsById.get(event.task_id)!.push(event);
    }
  }

  // ============================================================================
  // STEP 2: Process preview events - UPDATE or INSERT
  // ============================================================================

  const resultEvents: Array<{
    id: string;
    type: 'habit' | 'task' | 'break';
    source_id: string;
    title: string;
    start_at: string;
    end_at: string;
    color: string;
    locked: boolean;
    action: 'updated' | 'created';
  }> = [];

  let habitsScheduled = 0;
  let tasksScheduled = 0;
  const taskIdsScheduled = new Set<string>();

  for (const previewEvent of previewEvents) {
    // Log each event for debugging
    console.log(
      `[Schedule] Processing event: type=${sanitizeLogValue(previewEvent.type)}, source_id=${sanitizeLogValue(previewEvent.source_id)}`
    );

    const isHabit = previewEvent.type === 'habit';
    const isTask = previewEvent.type === 'task';
    const sourceId = previewEvent.source_id;
    const occurrenceDate =
      previewEvent.occurrence_date || previewEvent.start_at?.split('T')[0];

    // Validate required fields
    if (!previewEvent.start_at || !previewEvent.end_at || !previewEvent.title) {
      console.error(
        '[Schedule] Invalid event data:',
        sanitizeLogValue(previewEvent.source_id)
      );
      warnings.push(`Skipped invalid event: missing required fields`);
      continue;
    }

    let existingEvent: ExistingEvent | undefined;

    // Try to find an existing event to reuse
    if (isHabit) {
      const key = `${sourceId}:${occurrenceDate}`;
      const candidates = habitEventsByIdAndDate.get(key) || [];
      existingEvent = candidates.find((e) => !usedEventIds.has(e.id));
    } else if (isTask) {
      const candidates = taskEventsById.get(sourceId) || [];
      existingEvent = candidates.find((e) => !usedEventIds.has(e.id));
    }

    // IMPORTANT: Do NOT update events that have already started
    // Events that started before "now" should not be moved - create new ones instead
    if (existingEvent) {
      const existingEventStart = new Date(existingEvent.start_at);
      if (existingEventStart < windowStart) {
        console.log(
          `[Schedule] Skipping in-progress/past event ${sanitizeLogValue(existingEvent.id)} (started ${existingEvent.start_at}) - will create new event instead`
        );
        existingEvent = undefined; // Force creation of new event
      }
    }

    if (existingEvent && !usedEventIds.has(existingEvent.id)) {
      // ============================================================================
      // UPDATE existing event
      // ============================================================================
      usedEventIds.add(existingEvent.id);

      // Compare titles correctly based on encryption status
      // For encrypted events: decrypt both and compare plaintext
      // For plaintext events: compare directly
      let titleMatches = false;
      if (existingEvent.is_encrypted && workspaceKey) {
        // Decrypt both titles and compare plaintext
        try {
          const decryptedExisting = decryptField(
            existingEvent.title || '',
            workspaceKey
          );
          // Preview title is already plaintext, compare directly
          titleMatches = decryptedExisting === previewEvent.title;
        } catch {
          // On decryption error, fall back to assuming titles don't match
          // This ensures the event gets updated with fresh encryption
          titleMatches = false;
        }
      } else {
        // Compare plaintext titles directly
        titleMatches = existingEvent.title === previewEvent.title;
      }

      const needsUpdate =
        existingEvent.start_at !== previewEvent.start_at ||
        existingEvent.end_at !== previewEvent.end_at ||
        !titleMatches ||
        existingEvent.color !== (previewEvent.color || 'BLUE');

      if (needsUpdate) {
        // Encrypt the event data if encryption is enabled
        const eventData = await encryptEventForStorage(
          wsId,
          {
            title: previewEvent.title,
            description: '', // Schedule events don't have descriptions
            start_at: previewEvent.start_at,
            end_at: previewEvent.end_at,
            color: previewEvent.color || 'BLUE',
          },
          workspaceKey
        );

        const { data: updatedRows, error: updateError } = await whereMovable(
          supabase
            .from('workspace_calendar_events')
            .update({
              title: eventData.title,
              start_at: eventData.start_at,
              end_at: eventData.end_at,
              color: eventData.color || 'BLUE',
              is_encrypted: eventData.is_encrypted,
            })
            .eq('id', existingEvent.id)
            .eq('ws_id', wsId)
        ).select('id');

        if (updateError) {
          console.error('Event update failed:', sanitizeLogValue(updateError));
          warnings.push('Failed to update an event');
          continue;
        }
        if (!updatedRows?.length) {
          warnings.push('An event changed during scheduling and was kept');
          continue;
        }
        stats.updated++;
      } else {
        stats.reused++;
      }

      // Update junction tables for habit/task links
      if (isHabit) {
        // Upsert habit junction record
        await supabase.from('habit_calendar_events').upsert(
          {
            habit_id: sourceId,
            event_id: existingEvent.id,
            occurrence_date: occurrenceDate,
          },
          { onConflict: 'event_id' }
        );
        await revokeHabitSkip(supabase, wsId, sourceId, occurrenceDate || '');
      }

      if (isTask) {
        const startTime = new Date(previewEvent.start_at).getTime();
        const endTime = new Date(previewEvent.end_at).getTime();
        const scheduledMinutes = Math.round((endTime - startTime) / 60000);

        // Upsert task junction record
        await supabase.from('task_calendar_events').upsert(
          {
            task_id: sourceId,
            event_id: existingEvent.id,
            scheduled_minutes: scheduledMinutes,
            completed: false,
          },
          { onConflict: 'event_id' }
        );
      }

      resultEvents.push({
        id: existingEvent.id,
        type: previewEvent.type,
        source_id: sourceId,
        title: previewEvent.title,
        start_at: previewEvent.start_at,
        end_at: previewEvent.end_at,
        color: previewEvent.color || 'BLUE',
        locked: false,
        action: needsUpdate ? 'updated' : 'updated', // Mark as updated even if reused
      });

      if (isHabit) habitsScheduled++;
      if (isTask) taskIdsScheduled.add(sourceId);
    } else {
      // ============================================================================
      // INSERT new event (no existing event to reuse)
      // ============================================================================
      console.log(
        `[Schedule] Creating new event (${sanitizeLogValue(previewEvent.type)})`
      );

      // Encrypt the event data if encryption is enabled
      const eventData = await encryptEventForStorage(
        wsId,
        {
          title: previewEvent.title,
          description: '', // Schedule events don't have descriptions
          start_at: previewEvent.start_at,
          end_at: previewEvent.end_at,
          color: previewEvent.color || 'BLUE',
        },
        workspaceKey
      );

      const insertData = {
        title: eventData.title,
        start_at: eventData.start_at,
        end_at: eventData.end_at,
        ws_id: wsId,
        color: eventData.color || 'BLUE',
        locked: false, // Auto-scheduled events are not locked
        is_encrypted: eventData.is_encrypted,
      };

      const { data: newEvent, error: insertError } = await supabase
        .from('workspace_calendar_events')
        .insert(insertData)
        .select()
        .single();

      if (insertError) {
        console.error(
          '[Schedule] Failed to create event:',
          sanitizeLogValue(insertError)
        );
        warnings.push('Failed to create an event');
        continue;
      }

      stats.created++;

      // Create junction records for habit/task links
      if (isHabit) {
        await supabase.from('habit_calendar_events').insert({
          habit_id: sourceId,
          event_id: newEvent.id,
          occurrence_date: occurrenceDate,
        });
        await revokeHabitSkip(supabase, wsId, sourceId, occurrenceDate || '');
      }

      if (isTask) {
        const startTime = new Date(previewEvent.start_at).getTime();
        const endTime = new Date(previewEvent.end_at).getTime();
        const scheduledMinutes = Math.round((endTime - startTime) / 60000);

        await supabase.from('task_calendar_events').insert({
          task_id: sourceId,
          event_id: newEvent.id,
          scheduled_minutes: scheduledMinutes,
          completed: false,
        });
      }

      resultEvents.push({
        id: newEvent.id,
        type: previewEvent.type,
        source_id: sourceId,
        title: previewEvent.title,
        start_at: newEvent.start_at,
        end_at: newEvent.end_at,
        color: previewEvent.color || 'BLUE',
        locked: false,
        action: 'created',
      });

      if (isHabit) habitsScheduled++;
      if (isTask) taskIdsScheduled.add(sourceId);
    }
  }

  tasksScheduled = taskIdsScheduled.size;

  // ============================================================================
  // STEP 3: Delete orphaned events (existing events not in preview)
  // Only delete if we successfully processed at least some events
  // Otherwise, we might have hit an error and shouldn't delete everything
  // ============================================================================

  console.log(
    `[Schedule] Processed: ${resultEvents.length} events (${stats.created} created, ${stats.updated} updated, ${stats.reused} reused)`
  );

  let deletedEventIds: string[] = [];
  const isShort = (event: ExistingEvent) =>
    Boolean(event.task_id && planned.shortTaskIds?.has(event.task_id));
  const unusedEvents = existingEvents.filter((e) => !usedEventIds.has(e.id));
  const orphanedEventIds = unusedEvents
    .filter((e) => !isShort(e))
    .map((e) => e.id);
  if (unusedEvents.some(isShort)) {
    warnings.push('A task did not fit completely, so its events were kept');
  }

  // Safety check: only delete orphans if we actually processed some events
  // If resultEvents is empty but we expected events, something went wrong
  if (orphanedEventIds.length > 0 && resultEvents.length > 0) {
    // The habit and task links go with their event (ON DELETE CASCADE), so an
    // event that is kept also keeps its links.
    const { data: deletedRows, error: deleteError } = await whereMovable(
      supabase
        .from('workspace_calendar_events')
        .delete()
        .eq('ws_id', wsId)
        .in('id', orphanedEventIds)
    ).select('id');

    if (deleteError) {
      console.error('Orphan delete failed:', sanitizeLogValue(deleteError));
      warnings.push('Failed to clean up orphaned events');
    } else {
      deletedEventIds = ((deletedRows ?? []) as Array<{ id: string }>).map(
        (row) => row.id
      );
      stats.deleted = deletedEventIds.length;
      stats.clearedHabitEvents = existingEvents.filter(
        (event) =>
          deletedEventIds.includes(event.id) && event.junction_type === 'habit'
      ).length;
    }
  } else if (orphanedEventIds.length > 0 && resultEvents.length === 0) {
    console.warn(
      `[Schedule] Skipping orphan deletion: 0 events processed but ${orphanedEventIds.length} orphans found. This might indicate an error.`
    );
    warnings.push('Orphan cleanup skipped due to processing issues');
  }

  // ============================================================================
  // STEP 4: Update scheduling metadata
  // ============================================================================

  const eventsTotal = resultEvents.length;

  try {
    const privateAdmin = getPrivateSchedulingClient(supabase);

    await privateAdmin.rpc('upsert_scheduling_metadata', {
      p_ws_id: wsId,
      p_status:
        warnings.length > 0
          ? eventsTotal === 0
            ? 'failed'
            : 'partial'
          : 'success',
      p_message:
        warnings.length > 0
          ? [...new Set(warnings)].join('; ')
          : `Scheduled ${habitsScheduled} habits and ${tasksScheduled} tasks (${stats.updated} updated, ${stats.created} created, ${stats.deleted} removed)`,
      p_habits_scheduled: habitsScheduled,
      p_tasks_scheduled: tasksScheduled,
      p_events_created: eventsTotal,
      p_bumped_habits: 0,
      p_window_days: windowDays,
    });
  } catch (e) {
    console.error('Error updating scheduling metadata:', sanitizeLogValue(e));
  }

  return NextResponse.json({
    success: true,
    summary: {
      habitsScheduled,
      tasksScheduled,
      eventsTotal,
      eventsUpdated: stats.updated,
      eventsCreated: stats.created,
      eventsDeleted: stats.deleted,
      eventsReused: stats.reused,
      clearedHabitEvents: stats.clearedHabitEvents,
      windowDays,
    },
    events: resultEvents,
    deletedEventIds,
    warnings,
  });
}
