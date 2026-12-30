// Mirrors apps/mobile/lib/features/reminders/task_reminder_delivery.dart, reminder_settings.dart, and reminder_service.dart

import type { UserTask } from '../tasks/wire';
import {
  getReminderIntervalMs,
  MAX_SCHEDULED_REMINDERS,
  reminderNotificationId,
  TASK_OVERDUE_OFFSET,
  TASK_OVERDUE_WINDOW_MS,
  taskReminderReceiptKey,
  type ReminderOffsetKey,
  type ReminderPlanEntry,
} from './plan';

export const REMINDER_GROUP_WINDOW_MS = 5 * 60_000;
export const REMINDER_STALE_REFRESH_MS = 15 * 60_000;

export interface TaskReminderReceipt {
  readonly notificationId: number;
  readonly at: Date;
  readonly retry: boolean;
}

export interface DelayedReconciliationResult {
  readonly retain: ReadonlySet<number>;
  readonly cancel: ReadonlySet<number>;
  readonly retry: ReadonlySet<string>;
}

export interface ReminderTapTarget {
  readonly openTarget: 'calendar' | 'task' | 'tasks';
  readonly workspaceId: string;
  readonly entityId: string | null;
  readonly boardId: string | null;
}

export function sanitizeReminderOffsets(
  rawOffsets: readonly string[]
): ReminderOffsetKey[] {
  const seen = new Set<ReminderOffsetKey>();
  const result: ReminderOffsetKey[] = [];
  for (const offset of rawOffsets) {
    if (getReminderIntervalMs(offset) === null) continue;
    switch (offset) {
      case '3d':
      case '1d':
      case '12h':
      case '3h':
      case '1h':
        if (!seen.has(offset)) {
          seen.add(offset);
          result.push(offset);
        }
        break;
      default:
        break;
    }
  }
  return result;
}

export function groupReminderEntries(
  entries: readonly ReminderPlanEntry[],
  limit: number = MAX_SCHEDULED_REMINDERS
): ReminderPlanEntry[][] {
  const sorted = [...entries].sort((a, b) => {
    const byTime = a.scheduledAt.getTime() - b.scheduledAt.getTime();
    if (byTime !== 0) return byTime < 0 ? -1 : 1;
    if (a.notificationId === b.notificationId) return 0;
    return a.notificationId < b.notificationId ? -1 : 1;
  });

  const groups: ReminderPlanEntry[][] = [];
  const taskGroups = new Map<string, ReminderPlanEntry[]>();
  const seenIds = new Set<number>();

  for (const entry of sorted) {
    if (seenIds.has(entry.notificationId)) continue;
    seenIds.add(entry.notificationId);

    if (entry.kind === 'event') {
      groups.push([entry]);
      continue;
    }

    const isOverdue = entry.offset === TASK_OVERDUE_OFFSET;
    const bucketKey = `${entry.workspaceId}\u0000${isOverdue ? '1' : '0'}`;
    const existing = taskGroups.get(bucketKey);
    const anchor = existing?.[0];
    if (
      existing !== undefined &&
      anchor !== undefined &&
      entry.scheduledAt.getTime() - anchor.scheduledAt.getTime() <
        REMINDER_GROUP_WINDOW_MS
    ) {
      existing.push(entry);
    } else {
      const next = [entry];
      taskGroups.set(bucketKey, next);
      groups.push(next);
    }
  }

  return groups.slice(0, Math.max(0, limit));
}

export function reminderGroupId(group: readonly ReminderPlanEntry[]): number {
  const first = group[0];
  if (first === undefined) {
    throw new Error('reminderGroupId: group must be non-empty');
  }
  if (group.length === 1) return first.notificationId;
  return reminderNotificationId(
    `group:${group.map((entry) => String(entry.notificationId)).join(':')}`
  );
}

function parseStrictInt(raw: string | undefined): number | null {
  if (raw === undefined || !/^[+-]?\d+$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function readTaskReminderReceipts(
  stored: readonly string[],
  now: Date
): Record<string, TaskReminderReceipt> {
  const cutoff = now.getTime() - TASK_OVERDUE_WINDOW_MS;
  const receipts: Record<string, TaskReminderReceipt> = {};

  for (const line of stored) {
    const parts = line.split(' ');
    if (parts.length !== 3 && parts.length !== 4) continue;
    const key = parts[0];
    if (key === undefined) continue;
    const firedAt = parseStrictInt(parts[1]);
    const id = parseStrictInt(parts[2]);
    const keyParts = key.split(':');
    const dueAt = parseStrictInt(keyParts[keyParts.length - 1]);
    if (id !== null && firedAt !== null && dueAt !== null && dueAt > cutoff) {
      receipts[key] = {
        notificationId: id,
        at: new Date(firedAt),
        retry: parts.length === 4 && parts[3] === 'retry',
      };
    }
  }
  return receipts;
}

export function encodeTaskReminderReceipts(
  receipts: Readonly<Record<string, TaskReminderReceipt>>
): string[] {
  return Object.entries(receipts).map(([key, receipt]) => {
    const state = receipt.retry ? 'retry' : 'scheduled';
    return `${key} ${receipt.at.getTime()} ${receipt.notificationId} ${state}`;
  });
}

export function reconcileDelayedTaskReminders(input: {
  readonly elapsed: readonly (readonly [string, TaskReminderReceipt])[];
  readonly eligibleTasks: Readonly<Record<string, readonly UserTask[]>>;
  readonly offsets: readonly string[];
  readonly pendingIds: ReadonlySet<number>;
  readonly now: Date;
}): DelayedReconciliationResult {
  if (input.pendingIds.size === 0 || input.offsets.length === 0) {
    return {
      retain: new Set<number>(),
      cancel: new Set<number>(),
      retry: new Set<string>(),
    };
  }

  const activeKeys = new Set<string>();
  for (const [workspaceId, tasks] of Object.entries(input.eligibleTasks)) {
    for (const task of tasks) {
      const dueAt = task.endDate;
      if (
        dueAt === null ||
        input.now.getTime() - dueAt.getTime() >= TASK_OVERDUE_WINDOW_MS
      ) {
        continue;
      }
      const validOffsets =
        dueAt.getTime() > input.now.getTime()
          ? input.offsets
          : [TASK_OVERDUE_OFFSET];
      for (const offset of validOffsets) {
        activeKeys.add(
          taskReminderReceiptKey(workspaceId, task.id, offset, dueAt)
        );
      }
    }
  }

  const retained = new Set<number>();
  const invalid = new Set<number>();
  for (const [key, receipt] of input.elapsed) {
    const id = receipt.notificationId;
    if (!input.pendingIds.has(id)) continue;
    const canRetain = !receipt.retry && activeKeys.has(key);
    if (canRetain) {
      retained.add(id);
    } else {
      invalid.add(id);
    }
  }

  const finalRetain = new Set<number>();
  for (const id of retained) {
    if (!invalid.has(id)) finalRetain.add(id);
  }

  const retry = new Set<string>();
  for (const [key, receipt] of input.elapsed) {
    if (invalid.has(receipt.notificationId) && activeKeys.has(key)) {
      retry.add(key);
    }
  }

  return { retain: finalRetain, cancel: invalid, retry };
}

export function computeAvailableReminderSlots(
  retainedDelayedCount: number
): number {
  const remaining = MAX_SCHEDULED_REMINDERS - retainedDelayedCount;
  if (remaining < 0) return 0;
  if (remaining > MAX_SCHEDULED_REMINDERS) return MAX_SCHEDULED_REMINDERS;
  return remaining;
}

export function computeReminderCancellationIds(input: {
  readonly previousIds: ReadonlySet<number>;
  readonly scheduledIds: ReadonlySet<number>;
  readonly delayedCancelIds: ReadonlySet<number>;
  readonly legacyOverdueIds: ReadonlySet<number>;
  readonly pendingIds: ReadonlySet<number>;
}): Set<number> {
  const cancel = new Set<number>();
  for (const id of input.previousIds) {
    if (!input.scheduledIds.has(id)) cancel.add(id);
  }
  for (const id of input.delayedCancelIds) {
    cancel.add(id);
  }
  for (const id of input.legacyOverdueIds) {
    if (input.pendingIds.has(id) || input.scheduledIds.has(id)) {
      cancel.add(id);
    }
  }
  return cancel;
}

export function shouldRefreshRemindersIfStale(input: {
  readonly lastSuccessAt: Date | null;
  readonly scheduledCount: number;
  readonly now: Date;
}): boolean {
  if (input.lastSuccessAt === null || input.scheduledCount <= 0) return true;
  return (
    input.now.getTime() - input.lastSuccessAt.getTime() >=
    REMINDER_STALE_REFRESH_MS
  );
}

export function pruneTaskReceiptsForSignOut(
  receipts: Readonly<Record<string, TaskReminderReceipt>>,
  now: Date
): Record<string, TaskReminderReceipt> {
  const kept: Record<string, TaskReminderReceipt> = {};
  for (const [key, receipt] of Object.entries(receipts)) {
    if (receipt.at.getTime() <= now.getTime()) {
      kept[key] = receipt;
    }
  }
  return kept;
}

export function getReminderTapTarget(
  group: readonly ReminderPlanEntry[]
): ReminderTapTarget {
  const first = group[0];
  if (first === undefined) {
    throw new Error('getReminderTapTarget: group must be non-empty');
  }
  const openTarget: 'calendar' | 'task' | 'tasks' =
    first.kind === 'event'
      ? 'calendar'
      : group.length > 1 || first.boardId === null
        ? 'tasks'
        : 'task';

  return {
    openTarget,
    workspaceId: first.workspaceId,
    entityId: group.length === 1 ? first.entityId : null,
    boardId: group.length === 1 ? first.boardId : null,
  };
}
