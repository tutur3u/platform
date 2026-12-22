/** Rows that the schedule tests put into the in-memory client. */

/** A daily habit that a run schedules, 30 minutes from today on. */
export function dailyHabit(id: string, wsId: string) {
  return {
    id,
    ws_id: wsId,
    name: 'habit',
    color: 'BLUE',
    calendar_hours: 'personal_hours',
    priority: 'normal',
    duration_minutes: 30,
    is_splittable: false,
    frequency: 'daily',
    recurrence_interval: 1,
    start_date: new Date().toISOString().slice(0, 10),
    is_active: true,
    auto_schedule: true,
    is_visible_in_calendar: true,
    deleted_at: null,
  };
}

/** A `get_user_tasks_with_relations` row of a task its user schedules. */
export function schedulableTask(id: string, hours = 1) {
  return {
    task_id: id,
    task_name: 'task',
    sched_auto_schedule: true,
    sched_total_duration: hours,
    sched_is_splittable: false,
    sched_calendar_hours: 'work_hours',
  };
}
