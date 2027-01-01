import { expect, test } from 'bun:test';
import type { Source } from '../../src/shared/places/contract';
import { textFor } from '../../src/page/text';
import { planOf } from '../../src/page/agenda';
import { noticeOf, syncIn } from '../src/ui/routes/calendar/sync-notice';
import { eventsIn, listed, reason } from '../src/ui/routes/calendar/workspace-events';

test('a midnight instant appears once, on its own day', () => {
  const day = new Date(2026, 11, 30);
  const point = listed({
    id: 'point', kind: 'event', seen: 'one', inTrash: false, locked: {}, cannot: {},
    fields: { title: 'Reminder', location: '', start: day.getTime(), end: day.getTime() },
  });
  expect(planOf([point], new Date(2026, 11, 29)).blocks).toHaveLength(0);
  expect(planOf([point], day).blocks[0]?.event).toEqual(point);
});

for (const language of ['en', 'vi'] as const) {
  const t = textFor(language);
  test(`calendar results explain why events cannot be read in ${language}`, () => {
    const messages = ['offline', 'no-access', 'sign-in', 'stopped', 'damaged', 'too-new', 'failed'] as const;
    const distinct = new Set(messages.map(why => reason({ is: 'closed', why }, t)));
    distinct.add(reason({ is: 'gone' }, t));
    expect(distinct.size).toBe(8);
  });
}

test('the planner reads workspace instants and refuses a Mac source', async () => {
  const t = textFor('en');
  let count = 0;
  const source: Source = {
    place: { word: 'one', is: 'workspace', name: 'Test' },
    state: async () => ({ is: 'read-only', why: 'not-yet' }),
    read: async () => ({ is: 'gone' }),
    save: async () => { throw new Error('Unexpected save'); },
    onNews: () => () => {},
    tryAgain: async () => {},
    list: async (name, given) => {
      count++;
      expect(name).toBe('events');
      expect(given).toEqual({ from: new Date(0).toISOString(), to: new Date(2000).toISOString() });
      return { is: 'here', value: { next: null, rows: [{
        id: 'one', kind: 'event', seen: 'one', inTrash: false, locked: {}, cannot: {},
        fields: { title: 'Test', location: '', start: 1, end: 1000, colour: 'BLUE' },
      }] } };
    },
  };
  const events = await eventsIn(source, 0, 2000, t);
  expect(events).toMatchObject([{ id: 'one', start: 1, end: 1000, first: null, last: null }]);
  const mac = { ...source, place: { ...source.place, is: 'mac' as const } };
  expect(await eventsIn(mac, 0, 2000, t)).toBe(t.eventsUnavailable);
  expect(count).toBe(1);
});

test('only a sync that is surely up to date says nothing', async () => {
  for (const language of ['en', 'vi'] as const) {
    const t = textFor(language);
    expect(noticeOf('fine', t)).toBeUndefined();
    const said = ['gone', 'off', 'again', 'late', 'unsure'].map(state => noticeOf(state, t));
    expect(new Set(said).size).toBe(5);
    expect(noticeOf('something new', t)).toBe(t.syncUnsure);
  }
  const asked = async (answer: Awaited<ReturnType<Source['list']>>) =>
    syncIn({ list: async (name, given) => {
      expect([name, given]).toEqual(['sync', {}]);
      return answer;
    } });
  const row = { id: 'x', kind: 'sync', seen: '', inTrash: false, locked: {}, cannot: {} };
  const page = (fields: Record<string, string | number | null>) =>
    asked({ is: 'here', value: { rows: [{ ...row, fields }], next: null } });
  expect(await page({ state: 'late', at: 5, lost: 'a,b' })).toEqual({ state: 'late', at: 5, lost: ['a', 'b'] });
  expect(await page({})).toEqual({ state: 'unsure', at: null, lost: [] });
  expect(await asked({ is: 'here', value: { rows: [], next: null } })).toEqual({ state: 'unsure', at: null, lost: [] });
  expect(await asked({ is: 'closed', why: 'failed' })).toEqual({ state: 'unsure', at: null, lost: [] });
  // The calendar says these itself.
  expect(await asked({ is: 'closed', why: 'offline' })).toBeNull();
  expect(await asked({ is: 'closed', why: 'sign-in' })).toBeNull();
});
