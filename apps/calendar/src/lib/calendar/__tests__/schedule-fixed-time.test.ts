import type { TaskWithScheduling } from '@tuturuuu/types';
import type { Habit } from '@tuturuuu/types/primitives/Habit';
import { describe, expect, it } from 'vitest';
import {
  type FixedTime,
  limitToPlan,
  loadFixedTime,
  withFixedMinutes,
} from '@/lib/calendar/schedule-fixed-time';
import { fakeSupabase } from '@/lib/calendar/test-fixtures/fake-supabase';
import { dailyHabit } from '@/lib/calendar/test-fixtures/schedule-rows';
import type { PreviewEvent } from '@/lib/calendar/unified-scheduler/preview-engine';

const NOW = new Date('2026-12-01T10:00:00.000Z');
const DAY = '2026-12-02';

function slot(start: string, minutes = 60, day = DAY) {
  const start_at = `${day}T${start}:00.000Z`;
  return {
    start_at,
    end_at: new Date(
      new Date(start_at).getTime() + minutes * 60_000
    ).toISOString(),
  };
}

function entry(type: 'habit' | 'task', start: string, minutes = 60) {
  return {
    type,
    source_id: type,
    title: type,
    occurrence_date: DAY,
    ...slot(start, minutes),
  } as PreviewEvent;
}

const task = (hours: number) =>
  ({ id: 'task', total_duration: hours }) as TaskWithScheduling;
const fixedTask = (...slots: ReturnType<typeof slot>[]): FixedTime => ({
  habitDays: new Map(),
  tasks: new Map([['task', slots]]),
});

describe('loadFixedTime', () => {
  it('counts what stays in place, and started events for tasks only', async () => {
    const outlook = { provider: 'microsoft', external_event_id: 'outlook' };
    const events = [
      { ...slot('08:00', 60, '2026-12-01'), locked: false },
      { ...slot('09:00'), locked: false },
      { ...slot('10:00'), locked: true },
      { ...slot('11:00'), locked: false, ...outlook },
    ];
    const { client } = fakeSupabase({
      habit_calendar_events: events.map((event) => ({
        habit_id: 'habit',
        occurrence_date: DAY,
        workspace_calendar_events: event,
      })),
      task_calendar_events: events.map((event) => ({
        task_id: 'task',
        workspace_calendar_events: event,
      })),
    });
    const fixed = await loadFixedTime(client, {
      endDate: new Date('2026-12-31T10:00:00.000Z'),
      now: NOW,
      taskIds: ['task'],
      wsId: 'ws',
    });

    const [started, , locked, provider] = events;
    expect(fixed.habitDays.get(`habit:${DAY}`)).toEqual([locked, provider]);
    expect(fixed.tasks.get('task')).toEqual([started, locked, provider]);
  });
});

describe('limitToPlan', () => {
  it('leaves out the entry that a fixed event already covers', () => {
    const plan = limitToPlan([entry('task', '09:00'), entry('task', '10:00')], {
      fixed: fixedTask(slot('09:00')),
      habits: [],
      tasks: [task(2)],
    });

    expect(plan.events).toEqual([entry('task', '10:00')]);
    expect(plan.shortTaskIds).toEqual(new Set());
  });

  it('reports a task that gets less time than it needs', () => {
    const plan = limitToPlan([entry('task', '10:00')], {
      fixed: fixedTask(),
      habits: [],
      tasks: [task(2)],
    });

    expect(plan.events).toHaveLength(1);
    expect(plan.shortTaskIds).toEqual(new Set(['task']));
  });

  it('fills the day of a habit with several events and no further', () => {
    const habit = {
      ...dailyHabit('habit', 'ws'),
      duration_minutes: 60,
      is_splittable: true,
      max_instances_per_day: 4,
    } as unknown as Habit;
    const plan = limitToPlan(
      ['12:00', '13:00', '14:00'].map((start) => entry('habit', start, 30)),
      {
        fixed: {
          habitDays: new Map([[`habit:${DAY}`, [slot('09:00', 30)]]]),
          tasks: new Map(),
        },
        habits: [habit],
        tasks: [],
      }
    );

    expect(plan.events).toEqual([entry('habit', '12:00', 30)]);
  });
});

describe('a task whose time was rounded', () => {
  it('needs no further event for the rest', () => {
    // 50 minutes were planned as 45.
    const fixed = fixedTask(slot('09:00', 45));
    const tasks = [task(50 / 60)];

    expect(withFixedMinutes(tasks, fixed)[0]?.scheduled_minutes).toBe(50);
    expect(
      limitToPlan([entry('task', '11:00', 15)], { fixed, habits: [], tasks })
    ).toEqual({ events: [], shortTaskIds: new Set() });
  });
});
