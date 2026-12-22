import type { TaskWithScheduling } from '@tuturuuu/types';
import type { Habit } from '@tuturuuu/types/primitives/Habit';
import { isProviderCalendarEvent } from '@tuturuuu/utils/calendar-preview-blocked';
import {
  getHabitDurationTargets,
  getTargetHabitInstances,
  type PreviewEvent,
} from '@/lib/calendar/unified-scheduler/preview-engine';

type Slot = { start_at: string; end_at: string };

/**
 * Time that a run counts but never moves: locked events and events of a
 * Google or Outlook calendar, and for tasks also events that have started.
 */
export interface FixedTime {
  /** Keyed by 'habitId:YYYY-MM-DD', the habit's day and not the event's. */
  habitDays: Map<string, Slot[]>;
  /** Keyed by task id. */
  tasks: Map<string, Slot[]>;
}

const DAY_MS = 86_400_000;
/** How far back the events of a task count, as in the preview. */
const TASK_HISTORY_DAYS = 90;
const EVENT_COLUMNS =
  'id, start_at, end_at, locked, ws_id, provider, external_event_id, google_event_id';

/**
 * Planned times are rounded to 15 minutes, so a smaller rest than half of
 * that can't become an event of its own.
 */
const SMALLEST_REST_MINUTES = 7.5;

const time = (value: string) => new Date(value).getTime();
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function slotMinutes(slots: readonly Slot[]) {
  return slots.reduce(
    (sum, slot) =>
      sum + Math.max(0, (time(slot.end_at) - time(slot.start_at)) / 60_000),
    0
  );
}

const isEnough = (minutes: number, needed: number) =>
  needed - minutes < SMALLEST_REST_MINUTES;

const neededMinutes = (task: TaskWithScheduling) =>
  (task.total_duration ?? 0) * 60;

function add(map: Map<string, Slot[]>, key: string, slot: Slot) {
  const slots = map.get(key);
  if (slots) slots.push(slot);
  else map.set(key, [slot]);
}

export async function loadFixedTime(
  sbAdmin: any,
  {
    endDate,
    now,
    taskIds,
    wsId,
  }: { endDate: Date; now: Date; taskIds: readonly string[]; wsId: string }
): Promise<FixedTime> {
  const [habitLinks, taskLinks] = await Promise.all([
    // An event can be moved to another day, so the habit's day is what counts.
    // One more day on each side covers every workspace timezone.
    sbAdmin
      .from('habit_calendar_events')
      .select(
        `habit_id, occurrence_date, workspace_calendar_events!inner(${EVENT_COLUMNS})`
      )
      .eq('workspace_calendar_events.ws_id', wsId)
      .gte('occurrence_date', isoDay(now.getTime() - DAY_MS))
      .lte('occurrence_date', isoDay(endDate.getTime() + DAY_MS)),
    taskIds.length > 0
      ? sbAdmin
          .from('task_calendar_events')
          .select(`task_id, workspace_calendar_events!inner(${EVENT_COLUMNS})`)
          .eq('workspace_calendar_events.ws_id', wsId)
          .in('task_id', taskIds)
          .gte(
            'workspace_calendar_events.start_at',
            new Date(now.getTime() - TASK_HISTORY_DAYS * DAY_MS).toISOString()
          )
      : { data: [], error: null },
  ]);
  if (habitLinks.error) throw habitLinks.error;
  if (taskLinks.error) throw taskLinks.error;

  const fixed: FixedTime = { habitDays: new Map(), tasks: new Map() };
  const staysInPlace = (event: any) =>
    event.locked === true || isProviderCalendarEvent(event);

  for (const link of habitLinks.data ?? []) {
    const event = link.workspace_calendar_events;
    if (!link.habit_id || !link.occurrence_date || !staysInPlace(event)) {
      continue;
    }
    add(fixed.habitDays, `${link.habit_id}:${link.occurrence_date}`, event);
  }
  for (const link of taskLinks.data ?? []) {
    const event = link.workspace_calendar_events;
    if (staysInPlace(event) || time(event.start_at) < now.getTime()) {
      add(fixed.tasks, link.task_id, event);
    }
  }
  return fixed;
}

/** The tasks with the minutes that their fixed events already cover. */
export function withFixedMinutes(
  tasks: readonly TaskWithScheduling[],
  fixed: FixedTime
): TaskWithScheduling[] {
  return tasks.map((task) => {
    const minutes = slotMinutes(fixed.tasks.get(task.id) ?? []);
    const needed = neededMinutes(task);
    return {
      ...task,
      scheduled_minutes: isEnough(minutes, needed) ? needed : minutes,
    };
  });
}

/**
 * Limits a plan to the entries that still need an event. An entry is left out
 * when its habit or task is not planned by this run, when fixed time of the
 * same habit day or task already covers its slot, or when that habit day or
 * task already has all the time it needs.
 *
 * `shortTaskIds` are the tasks for which the plan has less time than they need.
 */
export function limitToPlan(
  events: readonly PreviewEvent[],
  {
    fixed,
    habits,
    tasks,
  }: {
    fixed: FixedTime;
    habits: readonly Habit[];
    tasks: readonly TaskWithScheduling[];
  }
): { events: PreviewEvent[]; shortTaskIds: Set<string> } {
  const needs = new Map<string, { minutes: number; instances: number }>();
  for (const habit of habits) {
    const targets = getTargetHabitInstances(habit);
    needs.set(`habit:${habit.id}`, {
      minutes: getHabitDurationTargets(habit, targets).totalPerDay,
      instances: targets.max,
    });
  }
  for (const task of tasks) {
    needs.set(`task:${task.id}`, {
      minutes: neededMinutes(task),
      instances: Number.POSITIVE_INFINITY,
    });
  }

  const kept = new Map<string, Slot[]>();
  const needed = events.filter((event) => {
    if (event.type !== 'habit' && event.type !== 'task') return true;
    const need = needs.get(`${event.type}:${event.source_id}`);
    if (!need) return false;
    // The apply step reports an entry without times.
    if (!event.start_at || !event.end_at) return true;

    const day = event.occurrence_date || event.start_at.split('T')[0];
    const key =
      event.type === 'habit' ? `${event.source_id}:${day}` : event.source_id;
    const inPlace =
      (event.type === 'habit' ? fixed.habitDays : fixed.tasks).get(key) ?? [];
    const covered = inPlace.some(
      (slot) =>
        time(slot.start_at) < time(event.end_at) &&
        time(slot.end_at) > time(event.start_at)
    );
    if (covered) return false;

    const placed = [...inPlace, ...(kept.get(`${event.type}:${key}`) ?? [])];
    if (
      placed.length >= need.instances ||
      isEnough(slotMinutes(placed), need.minutes)
    ) {
      return false;
    }
    add(kept, `${event.type}:${key}`, event);
    return true;
  });

  const shortTaskIds = tasks
    .filter((task) => {
      const placed = [
        ...(fixed.tasks.get(task.id) ?? []),
        ...(kept.get(`task:${task.id}`) ?? []),
      ];
      return !isEnough(slotMinutes(placed), neededMinutes(task));
    })
    .map((task) => task.id);
  return { events: needed, shortTaskIds: new Set(shortTaskIds) };
}
