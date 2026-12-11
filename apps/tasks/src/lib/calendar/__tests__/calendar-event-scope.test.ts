import { describe, expect, it } from 'vitest';
import {
  deleteWorkspaceEvents,
  fetchFutureLinkedEventIds,
  updateWorkspaceEventTitle,
} from '../calendar-event-scope';
import {
  createFakeSchedulerStore,
  eventWrites,
  hasFilter,
  linkReads,
} from './fake-scheduler-store';

const WS_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = new Date('2026-12-14T09:00:00.000Z');

function at(hours: number) {
  return new Date(NOW.getTime() + hours * 3_600_000).toISOString();
}

function seed() {
  return createFakeSchedulerStore({
    events: [
      { id: 'a-1', ws_id: WS_A, start_at: at(2), title: 'A', locked: false },
      {
        id: 'a-locked',
        ws_id: WS_A,
        start_at: at(3),
        title: 'L',
        locked: true,
      },
      { id: 'b-1', ws_id: WS_B, start_at: at(2), title: 'B', locked: false },
      {
        id: 'null-ws',
        ws_id: null,
        start_at: at(2),
        title: 'N',
        locked: false,
      },
    ],
    habitLinks: [
      { habit_id: 'habit', event_id: 'a-1' },
      { habit_id: 'habit', event_id: 'a-locked' },
      { habit_id: 'habit', event_id: 'b-1' },
      { habit_id: 'habit', event_id: 'null-ws' },
    ],
  });
}

describe('calendar event workspace fences', () => {
  it('returns only linked events of the workspace', async () => {
    const store = seed();
    const all = await fetchFutureLinkedEventIds(
      store.client,
      WS_A,
      'habit_calendar_events',
      'habit',
      { after: NOW }
    );
    const unlocked = await fetchFutureLinkedEventIds(
      store.client,
      WS_A,
      'habit_calendar_events',
      'habit',
      { after: NOW, unlockedOnly: true }
    );

    expect(all.eventIds.sort()).toEqual(['a-1', 'a-locked']);
    expect(unlocked.eventIds).toEqual(['a-1']);
    for (const read of linkReads(store, 'habit_calendar_events')) {
      expect(hasFilter(read, 'workspace_calendar_events.ws_id', WS_A)).toBe(
        true
      );
    }
  });

  it('drops foreign rows even when the query fence is lost', async () => {
    const store = seed();
    const leaky = {
      from: (table: string) => {
        const builder = store.client.from(table);
        const eq = builder.eq;
        builder.eq = (col: string, val: unknown) =>
          col === 'workspace_calendar_events.ws_id' ? builder : eq(col, val);
        return builder;
      },
    };

    const { eventIds } = await fetchFutureLinkedEventIds(
      leaky as never,
      WS_A,
      'habit_calendar_events',
      'habit',
      { after: NOW }
    );

    expect(eventIds.sort()).toEqual(['a-1', 'a-locked']);
  });

  it('deletes and renames only inside the workspace', async () => {
    const store = seed();
    await deleteWorkspaceEvents(store.client, WS_A, ['a-1', 'b-1', 'null-ws']);
    await updateWorkspaceEventTitle(store.client, WS_A, 'b-1', 'renamed');

    const remaining = store.events().map((row) => row.id);
    expect(remaining).not.toContain('a-1');
    expect(remaining).toContain('b-1');
    expect(remaining).toContain('null-ws');
    expect(store.events().find((row) => row.id === 'b-1')?.title).toBe('B');
    for (const entry of [
      ...eventWrites(store, 'delete'),
      ...eventWrites(store, 'update'),
    ]) {
      expect(hasFilter(entry, 'ws_id', WS_A)).toBe(true);
    }
  });

  it('skips the delete for an empty id list', async () => {
    const store = seed();
    await deleteWorkspaceEvents(store.client, WS_A, []);
    expect(eventWrites(store, 'delete')).toEqual([]);
  });
});
