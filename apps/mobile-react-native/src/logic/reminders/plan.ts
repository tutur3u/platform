// Mirrors apps/mobile/lib/features/reminders/reminder_plan.dart and task_reminder_delivery.dart

import {
  getWorkingLocationKind,
  makeWallDateTime,
  projectCalendarEvent,
  wallDateTimeInZone,
  wallDateTimeToUtc,
  type CalendarEvent,
} from '../calendar';
import type { UserTask } from '../tasks/wire';

export type ReminderKind = 'task' | 'event';

export type ReminderOffsetKey = '3d' | '1d' | '12h' | '3h' | '1h';

export const TASK_OVERDUE_OFFSET = 'overdue';
export const TASK_OVERDUE_WINDOW_MS = 86_400_000;
export const OVERDUE_FALLBACK_DELAY_MS = 60_000;
export const RETRY_SCHEDULE_DELAY_MS = 10_000;
export const MAX_SCHEDULED_REMINDERS = 60;

export const DEFAULT_REMINDER_OFFSETS: readonly ReminderOffsetKey[] = [
  '3d',
  '1d',
  '12h',
  '3h',
  '1h',
];

export const REMINDER_INTERVAL_MS: Readonly<Record<ReminderOffsetKey, number>> =
  {
    '3d': 3 * 86_400_000,
    '1d': 86_400_000,
    '12h': 12 * 3_600_000,
    '3h': 3 * 3_600_000,
    '1h': 3_600_000,
  };

export interface ReminderPlanEntry {
  readonly kind: ReminderKind;
  readonly workspaceId: string;
  readonly entityId: string;
  readonly title: string;
  readonly dueAt: Date;
  readonly offset: string;
  readonly scheduledAt: Date;
  readonly notificationId: number;
  readonly boardId: string | null;
  readonly taskLocation: string | null;
  readonly isAllDay: boolean;
  readonly timeZone: string;
  readonly taskReceiptKey: string;
}

export interface BuildReminderPlanInput {
  readonly now: Date;
  readonly workspaceId: string;
  readonly timeZone: string;
  readonly tasks: readonly UserTask[];
  readonly events: readonly CalendarEvent[];
  readonly taskOffsets: readonly string[];
  readonly eventOffsets: readonly string[];
  readonly limit?: number;
  readonly includeOverdue?: boolean;
  readonly deliveredTaskKeys?: ReadonlySet<string>;
  readonly pendingOverdueTimes?: Readonly<Record<string, Date>>;
  readonly retryPendingTaskKeys?: ReadonlySet<string>;
}

export function getReminderIntervalMs(offset: string): number | null {
  switch (offset) {
    case '3d':
      return REMINDER_INTERVAL_MS['3d'];
    case '1d':
      return REMINDER_INTERVAL_MS['1d'];
    case '12h':
      return REMINDER_INTERVAL_MS['12h'];
    case '3h':
      return REMINDER_INTERVAL_MS['3h'];
    case '1h':
      return REMINDER_INTERVAL_MS['1h'];
    default:
      return null;
  }
}

export function taskReminderReceiptKey(
  workspaceId: string,
  entityId: string,
  offset: string,
  dueAt: Date
): string {
  return `${workspaceId}:${entityId}:${offset}:${dueAt.getTime()}`;
}

export function taskReminderWorkspaceId(
  task: UserTask,
  fallbackWorkspaceId: string
): string {
  const board = task.list?.board;
  return board?.workspace?.id ?? board?.wsId ?? fallbackWorkspaceId;
}

export function isUserTaskDone(task: UserTask): boolean {
  return (
    task.list?.status === 'done' ||
    task.list?.status === 'review' ||
    task.completed === true
  );
}

export function isTaskReminderEligible(
  task: UserTask,
  workspaceId: string
): boolean {
  return (
    taskReminderWorkspaceId(task, workspaceId) === workspaceId &&
    !isUserTaskDone(task) &&
    task.closedAt === null &&
    task.deletedAt === null &&
    task.list?.status !== 'closed' &&
    task.list?.archived !== true
  );
}

// FNV-1a 32-bit hash masked into [0x40000000, 0x7fffffff] using exact 32-bit multiplication.
export function reminderNotificationId(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
  }
  return (0x40000000 | (hash & 0x3fffffff)) >>> 0;
}

export function collectTaskReminderCandidates(
  workspaceIds: readonly string[],
  batches: readonly {
    readonly sourceWorkspaceId: string;
    readonly active: readonly UserTask[];
    readonly inactive?: readonly UserTask[];
  }[],
  userId: string
): Record<string, UserTask[]> {
  const byWorkspace = new Map<string, Map<string, UserTask | null>>();
  for (const id of workspaceIds) {
    byWorkspace.set(id, new Map<string, UserTask | null>());
  }

  for (const batch of batches) {
    const collect = (task: UserTask, candidate: UserTask | null): void => {
      const target = taskReminderWorkspaceId(task, batch.sourceWorkspaceId);
      const bucket = byWorkspace.get(target);
      if (bucket === undefined) return;
      if (target === batch.sourceWorkspaceId) {
        bucket.set(task.id, candidate);
      } else if (!task.assignees.some((assignee) => assignee.id === userId)) {
        if (!bucket.has(task.id)) {
          bucket.set(task.id, candidate);
        }
      }
    };

    for (const task of batch.active) {
      collect(task, task);
    }
    for (const task of batch.inactive ?? []) {
      collect(task, null);
    }
  }

  const result: Record<string, UserTask[]> = {};
  for (const [wsId, map] of byWorkspace.entries()) {
    const eligible: UserTask[] = [];
    for (const task of map.values()) {
      if (task !== null && isTaskReminderEligible(task, wsId)) {
        eligible.push(task);
      }
    }
    result[wsId] = eligible;
  }
  return result;
}

export function buildReminderPlan(
  input: BuildReminderPlanInput
): ReminderPlanEntry[] {
  const {
    now,
    workspaceId,
    timeZone,
    tasks,
    events,
    taskOffsets,
    eventOffsets,
  } = input;
  const limit = input.limit ?? MAX_SCHEDULED_REMINDERS;
  const includeOverdue = input.includeOverdue ?? true;
  const deliveredTaskKeys = input.deliveredTaskKeys ?? new Set<string>();
  const pendingOverdueTimes = input.pendingOverdueTimes ?? {};
  const retryPendingTaskKeys = input.retryPendingTaskKeys ?? new Set<string>();

  const entries: ReminderPlanEntry[] = [];

  const addEntries = (params: {
    kind: ReminderKind;
    entityId: string;
    title: string;
    dueAt: Date;
    offsets: readonly string[];
    boardId: string | null;
    taskLocation: string | null;
    isAllDay: boolean;
  }): void => {
    const {
      kind,
      entityId,
      title,
      dueAt,
      offsets,
      boardId,
      taskLocation,
      isAllDay,
    } = params;
    const isOverdue = dueAt.getTime() <= now.getTime();
    let availableOffsets: string[];
    if (isOverdue) {
      availableOffsets =
        includeOverdue &&
        kind === 'task' &&
        offsets.length > 0 &&
        now.getTime() - dueAt.getTime() < TASK_OVERDUE_WINDOW_MS
          ? [TASK_OVERDUE_OFFSET]
          : [];
    } else {
      availableOffsets = [...new Set(offsets)];
    }

    for (const offset of availableOffsets) {
      const durationMs = getReminderIntervalMs(offset);
      if (durationMs === null && offset !== TASK_OVERDUE_OFFSET) continue;
      const receiptKey = taskReminderReceiptKey(
        workspaceId,
        entityId,
        offset,
        dueAt
      );

      let scheduledAt: Date;
      if (durationMs === null) {
        scheduledAt =
          pendingOverdueTimes[receiptKey] ??
          new Date(now.getTime() + OVERDUE_FALLBACK_DELAY_MS);
      } else {
        const original = new Date(dueAt.getTime() - durationMs);
        const retryAt = new Date(now.getTime() + RETRY_SCHEDULE_DELAY_MS);
        scheduledAt =
          original.getTime() <= now.getTime() &&
          retryPendingTaskKeys.has(receiptKey) &&
          retryAt.getTime() < dueAt.getTime()
            ? retryAt
            : original;
      }

      if (scheduledAt.getTime() <= now.getTime()) continue;

      const notificationId = reminderNotificationId(
        kind === 'task'
          ? `task:${receiptKey}`
          : `event:${workspaceId}:${entityId}:${offset}`
      );

      entries.push({
        kind,
        workspaceId,
        entityId,
        title,
        dueAt,
        offset,
        scheduledAt,
        notificationId,
        boardId,
        taskLocation,
        isAllDay,
        timeZone,
        taskReceiptKey: receiptKey,
      });
    }
  };

  for (const task of tasks) {
    const dueAt = task.endDate;
    if (!isTaskReminderEligible(task, workspaceId) || dueAt === null) continue;
    const wall = wallDateTimeInZone(dueAt, timeZone);
    const board = task.list?.board;
    addEntries({
      kind: 'task',
      entityId: task.id,
      title: task.name ?? 'Task',
      dueAt,
      offsets: taskOffsets,
      boardId: board?.id ?? null,
      taskLocation: board?.name ?? task.list?.name ?? null,
      isAllDay: wall.hour === 23 && wall.minute === 59 && wall.second === 59,
    });
  }

  for (const event of events) {
    if (getWorkingLocationKind(event) !== null) continue;
    const start = event.startAt;
    if (start === null) continue;
    const projected = projectCalendarEvent(event, timeZone);
    const wallStart = projected.wallStart;
    if (wallStart === null) continue;
    const dueAt = projected.isAllDay
      ? wallDateTimeToUtc(
          makeWallDateTime(wallStart.year, wallStart.month, wallStart.day, 9),
          timeZone
        )
      : start;
    addEntries({
      kind: 'event',
      entityId: event.id,
      title: event.title ?? 'Event',
      dueAt,
      offsets: eventOffsets,
      boardId: null,
      taskLocation: null,
      isAllDay: projected.isAllDay,
    });
  }

  entries.sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());

  const seenIds = new Set<number>();
  const filtered: ReminderPlanEntry[] = [];
  for (const entry of entries) {
    if (filtered.length >= limit) break;
    if (entry.kind === 'task' && deliveredTaskKeys.has(entry.taskReceiptKey)) {
      continue;
    }
    if (seenIds.has(entry.notificationId)) continue;
    seenIds.add(entry.notificationId);
    filtered.push(entry);
  }
  return filtered;
}
