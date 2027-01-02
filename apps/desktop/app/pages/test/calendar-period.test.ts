import { expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { CalendarPeriod } from '../../src/page/calendar';
import { dayOf } from '../../src/page/dates';
import { aheadOf } from '../../src/page/nextdays';
import { textFor } from '../../src/page/text';
import type { Page, Read, Row, Source } from '../../src/shared/places/contract';
import { coveringCopy, neighbours, periodReader } from '../src/ui/routes/calendar/period';

const t = textFor('en');
const monday = new Date(2027, 1, 1);
const day = (offset: number) => +dayOf(monday, offset);
const every = { from: day(0), to: day(28) };
const inside = { from: day(7), to: day(14) };
const stamp = (starts: number) => new Date(starts).toISOString();
const event = (id: string, start: number, end = start + 60000): Row => ({
  id, kind: 'event', fields: { title: id, location: '', start, end },
  seen: '', inTrash: false, cannot: {}, locked: {},
});
const page = (...rows: Row[]): Page => ({ rows, next: null });
const here = (...rows: Row[]): Read<Page> => ({ is: 'here', value: page(...rows) });
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function fixture(list: Source['list'], before?: Source['before']) {
  const source: Source = {
    place: { is: 'workspace', name: 'Example', word: 'test' },
    list, before,
    state: async () => ({ is: 'read-only', why: 'not-yet' }),
    read: async () => ({ is: 'gone' }),
    save: async () => { throw new Error('Never saves'); },
    onNews: () => () => {}, tryAgain: async () => {},
  };
  const client = new QueryClient();
  let active = true;
  const draws: string[][] = [];
  const sidebar: string[][] = [];
  const request: CalendarPeriod = {
    ...every, ahead: aheadOf(dayOf(monday, 7)), background: false, current: () => active,
    grid: rows => draws.push(rows.map(row => row.id)),
    side: rows => { if (rows) sidebar.push(rows.map(row => row.id)); },
  };
  const read = periodReader(source, client, 'monday', t, () => {}, () => active);
  return { request, read, draws, sidebar, source, close() { active = false; client.clear(); } };
}

test('one month request fills the sidebar, including the midnight point only once', async () => {
  const calls: unknown[] = [];
  const f = fixture(async (_, given) => {
    calls.push(given);
    return here(event('early', day(1)), event('ongoing', day(6), day(8)),
      event('point', day(7), day(7)), event('after', day(14)));
  });
  try {
    await f.read(f.request);
    expect(calls).toEqual([{ from: stamp(day(0)), to: stamp(day(28)) }]);
    expect(f.draws).toEqual([['early', 'ongoing', 'point', 'after']]);
    expect(f.sidebar).toEqual([['ongoing', 'point']]);
  } finally { f.close(); }
});

test('opening a week can use its month and excludes events outside the week', async () => {
  const f = fixture(async () => here(), async question => {
    if (!('list' in question) || question.given.from !== stamp(day(0)) ||
        question.given.to !== stamp(day(28))) return null;
    return { at: 100, value: page(event('before', day(4), day(7)), event('yes', day(8)),
      event('point', day(7), day(7)), event('after', day(14))) };
  });
  try {
    const copy = await coveringCopy(f.source, inside, 'monday');
    expect(copy?.at).toBe(100);
    expect(copy?.events.map(one => one.id)).toEqual(['yes', 'point']);
  } finally { f.close(); }
});

for (const [name, days] of [['week', 7], ['month', 28]] as const) {
  test(`one day can use its saved ${name}, with the events of that day only`, async () => {
    const start = days === 7 ? 7 : 0;
    const asked: unknown[] = [];
    const f = fixture(async () => here(), async question => {
      if (!('list' in question)) return null;
      asked.push(question.given);
      if (question.given.from !== stamp(day(start)) ||
          question.given.to !== stamp(day(start + days))) return null;
      return { at: 100, value: page(event('before', day(8), day(9)), event('over', day(8), day(10)),
        event('yes', day(9) + 60000), event('point', day(9), day(9)), event('after', day(10))) };
    });
    try {
      const copy = await coveringCopy(f.source, { from: day(9), to: day(10) }, 'monday');
      expect(copy?.at).toBe(100);
      expect(copy?.missing).toBeUndefined();
      expect(copy?.events.map(one => one.id)).toEqual(['over', 'yes', 'point']);
      // The day itself first, then its week, and its month only if needed.
      expect(asked).toHaveLength(days === 7 ? 2 : 3);
    } finally { f.close(); }
  });
}

test('the neighbours of one day are the day before and the day after', () => {
  const last = new Date(2026, 11, 31);
  expect(neighbours({ from: +last, to: +dayOf(last, 1) }, 'monday')).toEqual([
    { from: +new Date(2026, 11, 30), to: +last },
    { from: +new Date(2027, 0, 1), to: +new Date(2027, 0, 2) },
  ]);
});

test('a late saved copy cannot replace a fresh result', async () => {
  const slow = Promise.withResolvers<void>();
  const f = fixture(async () => here(event('fresh', day(8))), async () => {
    await slow.promise;
    return { at: 10, value: page(event('old', day(8))) };
  });
  try {
    const showing = f.read(f.request);
    await pause(30);
    expect(f.draws).toEqual([['fresh']]);
    slow.resolve();
    await showing;
    expect(f.draws).toEqual([['fresh']]);
  } finally { slow.resolve(); f.close(); }
});

for (const leave of [true, false]) {
  test(leave ? 'leaving cancels the queued neighbour' : 'adjacent months load serially after display', async () => {
    const first = Promise.withResolvers<Read<Page>>();
    const started = Promise.withResolvers<void>();
    const calls: unknown[] = [];
    const f = fixture(async (_, given) => {
      calls.push(given?.from);
      if (calls.length === 2) {
        started.resolve();
        return first.promise;
      }
      return here();
    });
    try {
      await f.read(f.request);
      expect(f.draws).toEqual([[]]);
      expect(calls).toEqual([stamp(day(0))]);
      await started.promise;
      await pause(30);
      expect(calls).toEqual([stamp(day(0)), stamp(day(-35))]);
      if (leave) f.close();
      first.resolve(here());
      await pause(50);
      expect(calls).toHaveLength(leave ? 2 : 3);
      if (!leave) expect(calls[2]).toBe(stamp(day(28)));
      expect(f.draws).toEqual([[]]);
    } finally { first.resolve(here()); f.close(); }
  });
}
