import type { CalendarEvent } from '../../calendar';
import type { UserTask } from '../../tasks/wire';
import {
  buildReminderPlan,
  collectTaskReminderCandidates,
  isTaskReminderEligible,
  MAX_SCHEDULED_REMINDERS,
  reminderNotificationId,
  TASK_OVERDUE_OFFSET,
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

describe('reminders plan: eligibility, timing, all-day, overdue, and cap', () => {
  test('filters ineligible tasks and working-location events, and anchors all-day events at 09:00 in zone', () => {
    const now = new Date('2026-06-10T00:00:00.000Z');
    const eligible = makeTask({
      id: 't-ok',
      endDate: new Date('2026-06-10T16:59:59.000Z'),
    });
    const doneTask = makeTask({ id: 't-done', completed: true });
    const reviewTask = makeTask({
      id: 't-rev',
      list: {
        id: 'l2',
        name: 'Rev',
        status: 'review',
        archived: false,
        board: null,
      },
    });
    const closedListTask = makeTask({
      id: 't-closed-list',
      list: {
        id: 'l3',
        name: 'Closed',
        status: 'closed',
        archived: false,
        board: null,
      },
    });
    const archivedListTask = makeTask({
      id: 't-arch',
      list: {
        id: 'l4',
        name: 'Arch',
        status: 'active',
        archived: true,
        board: null,
      },
    });
    const otherWsTask = makeTask({
      id: 't-other',
      list: {
        id: 'l5',
        name: 'Other',
        status: 'active',
        archived: false,
        board: { id: 'b2', name: 'B2', wsId: 'ws-2', workspace: null },
      },
    });

    expect(isTaskReminderEligible(eligible, 'ws-1')).toBe(true);
    expect(isTaskReminderEligible(doneTask, 'ws-1')).toBe(false);
    expect(isTaskReminderEligible(reviewTask, 'ws-1')).toBe(false);
    expect(isTaskReminderEligible(closedListTask, 'ws-1')).toBe(false);
    expect(isTaskReminderEligible(archivedListTask, 'ws-1')).toBe(false);
    expect(isTaskReminderEligible(otherWsTask, 'ws-1')).toBe(false);

    const allDayEvent = makeEvent({
      id: 'ev-allday',
      title: 'Hội nghị khách hàng',
      startAt: new Date('2026-06-10T00:00:00.000Z'),
      endAt: new Date('2026-06-11T00:00:00.000Z'),
    });
    const workLoc = makeEvent({
      id: 'ev-home',
      title: 'Home',
      startAt: new Date('2026-06-10T00:00:00.000Z'),
      endAt: new Date('2026-06-11T00:00:00.000Z'),
    });

    const plan = buildReminderPlan({
      now,
      workspaceId: 'ws-1',
      timeZone: 'Asia/Ho_Chi_Minh',
      tasks: [
        eligible,
        doneTask,
        reviewTask,
        closedListTask,
        archivedListTask,
        otherWsTask,
      ],
      events: [allDayEvent, workLoc],
      taskOffsets: ['1h'],
      eventOffsets: ['1h'],
    });

    expect(
      plan.map((e) => [e.entityId, e.isAllDay, e.scheduledAt.toISOString()])
    ).toEqual([
      ['ev-allday', true, '2026-06-10T01:00:00.000Z'],
      ['t-ok', true, '2026-06-10T15:59:59.000Z'],
    ]);
  });

  test('schedules overdue task within 24h when backgrounded and suppresses in foreground or >= 24h', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    const recentOverdue = makeTask({
      id: 't-recent',
      endDate: new Date('2026-06-15T10:00:00.000Z'),
    });
    const exact24hOverdue = makeTask({
      id: 't-old',
      endDate: new Date('2026-06-14T12:00:00.000Z'),
    });
    const pastEvent = makeEvent({
      id: 'ev-past',
      startAt: new Date('2026-06-15T11:00:00.000Z'),
      endAt: new Date('2026-06-15T11:30:00.000Z'),
    });

    const backgroundPlan = buildReminderPlan({
      now,
      workspaceId: 'ws-1',
      timeZone: 'UTC',
      tasks: [recentOverdue, exact24hOverdue],
      events: [pastEvent],
      taskOffsets: ['1h'],
      eventOffsets: ['1h'],
      includeOverdue: true,
    });
    expect(backgroundPlan).toHaveLength(1);
    expect(backgroundPlan[0]?.entityId).toBe('t-recent');
    expect(backgroundPlan[0]?.offset).toBe(TASK_OVERDUE_OFFSET);
    expect(backgroundPlan[0]?.scheduledAt.toISOString()).toBe(
      '2026-06-15T12:01:00.000Z'
    );

    const foregroundPlan = buildReminderPlan({
      now,
      workspaceId: 'ws-1',
      timeZone: 'UTC',
      tasks: [recentOverdue],
      events: [],
      taskOffsets: ['1h'],
      eventOffsets: [],
      includeOverdue: false,
    });
    expect(foregroundPlan).toEqual([]);
  });

  test('caps planned entries at 60 and produces deterministic FNV-1a notification IDs', () => {
    const now = new Date('2026-06-15T08:00:00.000Z');
    const manyEvents: CalendarEvent[] = [];
    for (let i = 0; i < 80; i += 1) {
      manyEvents.push(
        makeEvent({
          id: `ev-${i}`,
          startAt: new Date(now.getTime() + (i + 2) * 3_600_000),
          endAt: new Date(now.getTime() + (i + 3) * 3_600_000),
        })
      );
    }
    const capped = buildReminderPlan({
      now,
      workspaceId: 'ws-1',
      timeZone: 'UTC',
      tasks: [],
      events: manyEvents,
      taskOffsets: [],
      eventOffsets: ['1h'],
    });
    expect(capped).toHaveLength(MAX_SCHEDULED_REMINDERS);

    const idA = reminderNotificationId('event:ws-1:ev-1:1h');
    const idB = reminderNotificationId('event:ws-1:ev-1:1h');
    const idC = reminderNotificationId('event:ws-1:ev-2:1h');
    expect(idA).toBe(idB);
    expect(idA).not.toBe(idC);
    expect(idA).toBeGreaterThanOrEqual(0x40000000);
    expect(idA).toBeLessThanOrEqual(0x7fffffff);
  });

  test('collects cross-workspace shared tasks without clobbering assignee workspace', () => {
    const sharedFromPersonal = makeTask({
      id: 't-shared',
      assignees: [],
      list: {
        id: 'l-team',
        name: 'Team',
        status: 'active',
        archived: false,
        board: {
          id: 'b-team',
          name: 'Board',
          wsId: 'ws-team',
          workspace: null,
        },
      },
    });
    const assignedToMe = makeTask({
      id: 't-assigned',
      assignees: [
        { id: 'u-me', displayName: 'Me', email: null, avatarUrl: null },
      ],
      list: {
        id: 'l-team',
        name: 'Team',
        status: 'active',
        archived: false,
        board: {
          id: 'b-team',
          name: 'Board',
          wsId: 'ws-team',
          workspace: null,
        },
      },
    });

    const collected = collectTaskReminderCandidates(
      ['ws-personal', 'ws-team'],
      [
        {
          sourceWorkspaceId: 'ws-personal',
          active: [sharedFromPersonal, assignedToMe],
        },
      ],
      'u-me'
    );
    expect(collected['ws-team']?.map((t) => t.id)).toEqual(['t-shared']);
    expect(collected['ws-personal']).toEqual([]);
  });
});
