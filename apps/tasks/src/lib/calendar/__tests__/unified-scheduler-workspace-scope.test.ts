import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeSchedulerStore,
  eventDeletes,
  hasFilter,
  linkReads,
} from './fake-scheduler-store';

vi.mock('@/lib/workspace-encryption', () => ({
  getWorkspaceKeyForWrite: vi.fn(async () => null),
  encryptEventForStorage: vi.fn(
    async (_wsId: string, data: { title: string; description: string }) => ({
      ...data,
      is_encrypted: false,
    })
  ),
}));

const WS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_PERSONAL_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_A = '33333333-3333-4333-8333-333333333333';
const USER_B = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-14T09:00:00.000Z');

function at(hoursFromNow: number) {
  return new Date(NOW.getTime() + hoursFromNow * 3_600_000).toISOString();
}

function event(id: string, wsId: string, startHours: number, locked = false) {
  return {
    id,
    ws_id: wsId,
    start_at: at(startHours),
    end_at: at(startHours + 1),
    locked,
  };
}

function seedStore() {
  return createFakeSchedulerStore({
    tasks: [
      {
        id: 'shared-task',
        name: 'Shared',
        end_date: at(72),
        priority: 'normal',
        task_lists: { workspace_boards: { ws_id: WS_A } },
      },
    ],
    settings: [
      {
        task_id: 'shared-task',
        user_id: USER_A,
        total_duration: 1,
        is_splittable: false,
        calendar_hours: 'work_hours',
        auto_schedule: true,
      },
      {
        task_id: 'shared-task',
        user_id: USER_B,
        total_duration: 1,
        is_splittable: false,
        calendar_hours: 'work_hours',
        auto_schedule: true,
      },
    ],
    events: [
      event('a-future', WS_A, 6),
      event('a-locked', WS_A, 8, true),
      // The same shared task in another member's personal calendar.
      event('b-personal-future', WS_PERSONAL_B, 6),
      event('b-personal-habit', WS_PERSONAL_B, 10),
    ],
    links: [
      { task_id: 'shared-task', event_id: 'a-future', scheduled_minutes: 60 },
      { task_id: 'shared-task', event_id: 'a-locked', scheduled_minutes: 60 },
      {
        task_id: 'shared-task',
        event_id: 'b-personal-future',
        scheduled_minutes: 60,
      },
    ],
    habitLinks: [{ habit_id: 'habit-a', event_id: 'b-personal-habit' }],
  });
}

async function forceReschedule(store: ReturnType<typeof seedStore>) {
  const { scheduleWorkspace } =
    await import('@/lib/calendar/unified-scheduler');
  return scheduleWorkspace(store.client, WS_A, {
    forceReschedule: true,
    userId: USER_A,
    windowDays: 7,
  });
}

describe('scheduleWorkspace force reschedule workspace scope', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps another member's personal-workspace events", async () => {
    const store = seedStore();
    await forceReschedule(store);

    const remaining = store.events().map((row) => row.id);
    expect(remaining).toContain('b-personal-future');
    expect(remaining).toContain('b-personal-habit');
    expect(remaining).toContain('a-locked');
    expect(remaining).not.toContain('a-future');
  });

  it('fences every link read and event delete to the workspace in the query', async () => {
    const store = seedStore();
    await forceReschedule(store);

    const reads = linkReads(store, 'task_calendar_events');
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) {
      expect(hasFilter(read, 'workspace_calendar_events.ws_id', WS_A)).toBe(
        true
      );
    }
    const deletes = eventDeletes(store);
    expect(deletes.length).toBeGreaterThan(0);
    for (const entry of deletes) {
      expect(hasFilter(entry, 'ws_id', WS_A)).toBe(true);
    }
  });

  it('keeps names and times out of the console', async () => {
    const write = vi.fn();
    vi.stubGlobal('console', {
      ...console,
      log: write,
      warn: write,
      error: write,
    });
    const result = await forceReschedule(seedStore());

    expect(inspect(result.debugLogs)).toContain('Shared');
    const written = inspect(write.mock.calls, { depth: null });
    expect(written).toContain('[SmartSchedule]');
    expect(written).not.toContain('Shared');
    expect(written).not.toMatch(/\d{2}:\d{2}/);
  });

  it('ships the same fenced scheduler in the calendar and web apps', () => {
    const repoRoot = resolve(__dirname, '../../../../../..');
    for (const file of [
      'unified-scheduler.ts',
      'habit-scheduler.ts',
      'calendar-event-scope.ts',
      'task-scheduler.ts',
    ]) {
      const read = (app: string) =>
        readFileSync(
          resolve(repoRoot, 'apps', app, 'src/lib/calendar', file),
          'utf8'
        );
      expect(read('calendar')).toBe(read('tasks'));
      expect(read('web')).toBe(read('tasks'));
    }
  });
});

describe('habit event deletes stay in the habit workspace', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function habitStore() {
    return createFakeSchedulerStore({
      events: [
        event('a-habit', WS_A, 4),
        event('a-habit-locked', WS_A, 5, true),
        event('b-habit', WS_PERSONAL_B, 4),
      ],
      habitLinks: [
        { habit_id: 'habit-a', event_id: 'a-habit' },
        { habit_id: 'habit-a', event_id: 'a-habit-locked' },
        { habit_id: 'habit-a', event_id: 'b-habit' },
      ],
    });
  }

  it.each([
    ['deleteFutureHabitEvents', ['a-habit', 'a-habit-locked'], ['b-habit']],
    [
      'deleteFutureUnlockedHabitEvents',
      ['a-habit'],
      ['a-habit-locked', 'b-habit'],
    ],
  ] as const)(
    '%s only removes events in the workspace',
    async (name, removed, kept) => {
      const store = habitStore();
      const habitScheduler = await import('@/lib/calendar/habit-scheduler');
      const result = await habitScheduler[name](store.client, WS_A, 'habit-a');

      const remaining = store.events().map((row) => row.id);
      expect(result).toEqual({ deleted: removed.length });
      for (const id of removed) expect(remaining).not.toContain(id);
      for (const id of kept) expect(remaining).toContain(id);
      const deletes = eventDeletes(store);
      expect(deletes).toHaveLength(1);
      expect(hasFilter(deletes[0]!, 'ws_id', WS_A)).toBe(true);
    }
  );
});
