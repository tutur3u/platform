import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFakeSchedulerStore,
  eventDeletes,
  hasFilter,
  linkReads,
  touchedEventWorkspaces,
} from './fake-scheduler-store';

vi.mock('@/lib/workspace-encryption', () => ({
  getWorkspaceKey: vi.fn(async () => null),
  encryptEventForStorage: vi.fn(
    async (_wsId: string, data: { title: string; description: string }) => ({
      ...data,
      is_encrypted: false,
    })
  ),
}));

vi.mock('@/lib/calendar/unified-scheduler', () => ({
  scheduleWorkspace: vi.fn(),
}));

const WS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-12-14T09:00:00.000Z');

function at(hoursFromNow: number) {
  return new Date(NOW.getTime() + hoursFromNow * 3_600_000).toISOString();
}

function event(id: string, wsId: string, startHours: number) {
  return {
    id,
    ws_id: wsId,
    start_at: at(startHours),
    end_at: at(startHours + 1),
  };
}

function link(taskId: string, eventId: string) {
  return { task_id: taskId, event_id: eventId, scheduled_minutes: 60 };
}

const urgentTask = {
  id: 'task-urgent',
  name: 'Urgent',
  end_date: at(24),
  total_duration: 1,
  calendar_hours: 'work_hours',
} as any;

function seedStore() {
  return createFakeSchedulerStore({
    tasks: [
      { id: 'task-urgent', end_date: at(24) },
      { id: 'task-later-a', end_date: null },
      { id: 'task-sooner-a', end_date: at(12) },
      { id: 'task-foreign-b', end_date: null },
    ],
    events: [
      event('a-less-urgent', WS_A, 2),
      event('a-more-urgent', WS_A, 4),
      event('a-own-future', WS_A, 6),
      event('b-foreign-blocker', WS_B, 2),
      event('b-own-task-other-member', WS_B, 6),
      event('unscoped-event', null as unknown as string, 8),
    ],
    links: [
      link('task-later-a', 'a-less-urgent'),
      link('task-sooner-a', 'a-more-urgent'),
      link('task-urgent', 'a-own-future'),
      link('task-foreign-b', 'b-foreign-blocker'),
      // The same shared task scheduled into another member's calendar.
      link('task-urgent', 'b-own-task-other-member'),
      link('task-urgent', 'unscoped-event'),
      link('task-later-a', 'unscoped-event'),
    ],
  });
}

async function runSchedule(store: ReturnType<typeof seedStore>) {
  const { scheduleTask } = await import('@/lib/calendar/task-scheduler');
  return scheduleTask(store.client, WS_A, urgentTask);
}

describe('scheduleTask workspace scope on a service-role client', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('never reads or deletes events from another workspace', async () => {
    const store = seedStore();
    await runSchedule(store);

    expect([...touchedEventWorkspaces(store)]).toEqual([WS_A]);
    const remaining = store.events().map((row) => row.id);
    expect(remaining).toContain('b-foreign-blocker');
    expect(remaining).toContain('b-own-task-other-member');
  });

  it('filters both link reads by the verified workspace in the query', async () => {
    const store = seedStore();
    await runSchedule(store);

    const reads = linkReads(store);
    expect(reads).toHaveLength(2);
    for (const read of reads) {
      expect(hasFilter(read, 'workspace_calendar_events.ws_id', WS_A)).toBe(
        true
      );
    }
  });

  it('filters both event deletes by the verified workspace in the query', async () => {
    const store = seedStore();
    await runSchedule(store);

    const deletes = eventDeletes(store);
    expect(deletes).toHaveLength(2);
    for (const entry of deletes) {
      expect(hasFilter(entry, 'ws_id', WS_A)).toBe(true);
    }
  });

  it('still moves less urgent events and re-optimizes its own events', async () => {
    const store = seedStore();
    await runSchedule(store);

    const remaining = store.events().map((row) => row.id);
    expect(remaining).not.toContain('a-less-urgent');
    expect(remaining).not.toContain('a-own-future');
    expect(remaining).toContain('a-more-urgent');
    const inserted = store.log.filter(
      (entry) =>
        entry.table === 'workspace_calendar_events' && entry.action === 'insert'
    );
    expect(inserted.length).toBeGreaterThan(0);
    for (const entry of inserted) {
      expect(entry.rows[0]?.ws_id).toBe(WS_A);
    }
  });

  it('skips foreign or unscoped rows even if the query returns them', async () => {
    const store = seedStore();
    const leaky = {
      from: (table: string) => {
        const builder = store.client.from(table);
        // Simulate a query whose workspace filter is ignored upstream.
        const eq = builder.eq;
        builder.eq = (col: string, val: unknown) =>
          col === 'workspace_calendar_events.ws_id' ? builder : eq(col, val);
        return builder;
      },
    };
    const { scheduleTask } = await import('@/lib/calendar/task-scheduler');
    await scheduleTask(leaky as any, WS_A, urgentTask);

    const deletedIds = eventDeletes(store).flatMap(
      (entry) => entry.filters.find((f) => f.op === 'in')?.val ?? []
    );
    expect(deletedIds).toContain('a-less-urgent');
    expect(deletedIds).not.toContain('b-foreign-blocker');
    expect(deletedIds).not.toContain('b-own-task-other-member');
    expect(deletedIds).not.toContain('unscoped-event');
  });

  it('ships the same scoped scheduler in the calendar and web apps', () => {
    const repoRoot = resolve(__dirname, '../../../../../..');
    const read = (app: string) =>
      readFileSync(
        resolve(repoRoot, 'apps', app, 'src/lib/calendar/task-scheduler.ts'),
        'utf8'
      );
    const tasksCopy = read('tasks');
    expect(read('calendar')).toBe(tasksCopy);
    expect(read('web')).toBe(tasksCopy);
  });
});
