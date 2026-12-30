import type { CalendarEvent } from '../../calendar';
import type { UserTask } from '../../tasks/wire';
import {
  buildReminderPlan,
  computeAvailableReminderSlots,
  computeReminderCancellationIds,
  DEFAULT_REMINDER_OFFSETS,
  encodeTaskReminderReceipts,
  getReminderTapTarget,
  groupReminderEntries,
  pruneTaskReceiptsForSignOut,
  readTaskReminderReceipts,
  reconcileDelayedTaskReminders,
  REMINDER_STALE_REFRESH_MS,
  reminderGroupId,
  sanitizeReminderOffsets,
  shouldRefreshRemindersIfStale,
  taskReminderReceiptKey,
} from '../index';

function makeTask(overrides: Partial<UserTask> = {}): UserTask {
  return {
    id: 't-1',
    name: 'Pay invoice',
    description: null,
    priority: 'normal',
    startDate: null,
    endDate: new Date('2026-06-15T14:00:00.000Z'),
    listId: 'l-1',
    createdAt: null,
    closedAt: null,
    deletedAt: null,
    completed: false,
    assignees: [],
    labels: [],
    list: {
      id: 'l-1',
      name: 'Active',
      status: 'active',
      archived: false,
      board: {
        id: 'b-1',
        name: 'Sprint',
        wsId: 'ws-1',
        workspace: { id: 'ws-1', name: 'Team', personal: false },
      },
    },
    ...overrides,
  };
}

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'ev-1',
    title: 'Design Review',
    description: null,
    location: null,
    startAt: new Date('2026-06-15T12:00:00.000Z'),
    endAt: new Date('2026-06-15T13:00:00.000Z'),
    color: 'BLUE',
    sourceColor: null,
    sourceCalendarId: null,
    provider: null,
    schedulingMetadata: null,
    wsId: 'ws-1',
    createdAt: null,
    isAllDayOverride: null,
    ...overrides,
  };
}

describe('reminders delivery: grouping, reconciliation, cancellation, and sign-out', () => {
  test('groups tasks within <5 min per workspace and overdue flag while keeping events independent', () => {
    const now = new Date('2026-06-15T08:00:00.000Z');
    const t1 = makeTask({
      id: 't-1',
      endDate: new Date('2026-06-15T10:00:00.000Z'),
    });
    const t2 = makeTask({
      id: 't-2',
      endDate: new Date('2026-06-15T10:04:59.000Z'),
    });
    const t3 = makeTask({
      id: 't-3',
      endDate: new Date('2026-06-15T10:05:00.000Z'),
    });
    const ev1 = makeEvent({
      id: 'e-1',
      startAt: new Date('2026-06-15T10:01:00.000Z'),
    });

    const plan = buildReminderPlan({
      now,
      workspaceId: 'ws-1',
      timeZone: 'UTC',
      tasks: [t1, t2, t3],
      events: [ev1],
      taskOffsets: ['1h'],
      eventOffsets: ['1h'],
    });
    const groups = groupReminderEntries(plan);
    expect(groups.map((g) => g.map((e) => e.entityId))).toEqual([
      ['t-1', 't-2'],
      ['e-1'],
      ['t-3'],
    ]);

    expect(getReminderTapTarget(groups[0] ?? [])).toEqual({
      openTarget: 'tasks',
      workspaceId: 'ws-1',
      entityId: null,
      boardId: null,
    });
    expect(getReminderTapTarget(groups[1] ?? [])).toEqual({
      openTarget: 'calendar',
      workspaceId: 'ws-1',
      entityId: 'e-1',
      boardId: null,
    });
    expect(getReminderTapTarget(groups[2] ?? [])).toEqual({
      openTarget: 'task',
      workspaceId: 'ws-1',
      entityId: 't-3',
      boardId: 'b-1',
    });

    expect(reminderGroupId(groups[0] ?? [])).toBeGreaterThanOrEqual(0x40000000);
    expect(computeAvailableReminderSlots(5)).toBe(55);
    expect(computeAvailableReminderSlots(70)).toBe(0);
  });

  test('reads/encodes receipts, reconciles delayed reminders, and computes cancellations', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const dueValid = new Date('2026-06-15T14:00:00.000Z');
    const dueExpired = new Date('2026-06-14T12:00:00.000Z');
    const kActive = taskReminderReceiptKey('ws-1', 't-1', '1h', dueValid);
    const kRetry = taskReminderReceiptKey('ws-1', 't-2', '1h', dueValid);
    const kExpired = taskReminderReceiptKey('ws-1', 't-old', '1h', dueExpired);

    const parsed = readTaskReminderReceipts(
      [
        `${kActive} ${now.getTime() - 1000} 1001 scheduled`,
        `${kRetry} ${now.getTime() - 1000} 1002 retry`,
        `${kExpired} ${now.getTime() - 5000} 1003 scheduled`,
        'malformed line',
      ],
      now
    );
    expect(Object.keys(parsed).sort()).toEqual([kActive, kRetry].sort());
    expect(parsed[kRetry]?.retry).toBe(true);
    expect(encodeTaskReminderReceipts(parsed)).toHaveLength(2);

    const eligibleTasks = {
      'ws-1': [
        makeTask({ id: 't-1', endDate: dueValid }),
        makeTask({ id: 't-2', endDate: dueValid }),
      ],
    };
    const reconciled = reconcileDelayedTaskReminders({
      elapsed: Object.entries(parsed),
      eligibleTasks,
      offsets: ['1h'],
      pendingIds: new Set([1001, 1002]),
      now,
    });
    expect([...reconciled.retain]).toEqual([1001]);
    expect([...reconciled.cancel]).toEqual([1002]);
    expect([...reconciled.retry]).toEqual([kRetry]);

    const cancelIds = computeReminderCancellationIds({
      previousIds: new Set([1001, 1002, 1003, 1004]),
      scheduledIds: new Set([1001, 1005]),
      delayedCancelIds: new Set([1002]),
      legacyOverdueIds: new Set([1001, 1006]),
      pendingIds: new Set([1006]),
    });
    expect([...cancelIds].sort((a, b) => a - b)).toEqual([
      1001, 1002, 1003, 1004, 1006,
    ]);
  });

  test('handles sign-out receipt pruning, 15-minute staleness check, and offset sanitization', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const dueValid = new Date('2026-06-15T14:00:00.000Z');
    const kPast = taskReminderReceiptKey('ws-1', 't-1', '1h', dueValid);
    const kFuture = taskReminderReceiptKey('ws-1', 't-2', '1h', dueValid);

    const pruned = pruneTaskReceiptsForSignOut(
      {
        [kPast]: {
          notificationId: 1001,
          at: new Date(now.getTime() - 1000),
          retry: false,
        },
        [kFuture]: {
          notificationId: 1002,
          at: new Date(now.getTime() + 60_000),
          retry: false,
        },
      },
      now
    );
    expect(pruned[kFuture]).toBeUndefined();
    expect(pruned[kPast]).toBeDefined();

    expect(
      shouldRefreshRemindersIfStale({
        lastSuccessAt: new Date(now.getTime() - REMINDER_STALE_REFRESH_MS + 1),
        scheduledCount: 3,
        now,
      })
    ).toBe(false);
    expect(
      shouldRefreshRemindersIfStale({
        lastSuccessAt: new Date(now.getTime() - REMINDER_STALE_REFRESH_MS),
        scheduledCount: 3,
        now,
      })
    ).toBe(true);
    expect(
      shouldRefreshRemindersIfStale({
        lastSuccessAt: new Date(now.getTime() - 1000),
        scheduledCount: 0,
        now,
      })
    ).toBe(true);

    expect(sanitizeReminderOffsets(['1h', 'bogus', '1h', '3d'])).toEqual([
      '1h',
      '3d',
    ]);
    expect(DEFAULT_REMINDER_OFFSETS).toEqual(['3d', '1d', '12h', '3h', '1h']);
  });
});
