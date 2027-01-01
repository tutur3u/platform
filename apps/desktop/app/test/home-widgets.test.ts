import assert from 'node:assert/strict';
import test from 'node:test';
import type { Answer } from '../src/main/this-mac/calls.ts';
import { hoursOf } from '../src/page/charts.ts';
import {
  daysOfWeeks,
  eventsOn,
  finishedOn,
  levelOf,
  sumOf,
  todayOf,
} from '../src/page/counted.ts';
import { textFor } from '../src/page/text.ts';
import { Tile, Widgets } from '../src/page/widgets.ts';
import {
  type Card,
  type LocalCard,
  localWidgets,
} from '../src/shared/home-layout.ts';
import { MOST_ROWS } from '../src/shared/most-rows.ts';
import { ask } from '../src/page/api.ts';
import { app, type FakeElement, page, put } from './fake-page.ts';

/** Wednesday 30 December 2026, 9:45. */
const NOW = new Date(2026, 11, 30, 9, 45);
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const done = (...times: (number | null)[]) =>
  times.map((completed) => ({ completed }));

test('a day counts the tasks finished on it, by the clock of this Mac', () => {
  const days = finishedOn(
    done(
      at(30, 0),
      at(29, 23),
      at(29, 1),
      at(24, 0),
      // Before the first day, after today, and without a time.
      at(23, 23),
      at(31, 0),
      null,
      Number.NaN
    ),
    NOW,
    7
  );
  assert.deepEqual(
    days.map(({ day, count }) => [day.getDate(), count]),
    [
      [24, 1],
      [25, 0],
      [26, 0],
      [27, 0],
      [28, 0],
      [29, 2],
      [30, 1],
    ]
  );
  assert.equal(sumOf(days), 4);
});

test('days that the app did not send are not known, and never zero', () => {
  const rows = done(at(30), at(28, 9));
  const counts = (isCut: boolean) =>
    finishedOn(rows, NOW, 4, isCut).map(({ count }) => count);
  assert.deepEqual(counts(false), [0, 1, 0, 1]);
  // Of the day of the oldest one, more may be missing.
  assert.deepEqual(counts(true), [null, null, 0, 1]);
  assert.equal(sumOf(finishedOn(rows, NOW, 4, true)), null);
  assert.equal(sumOf([]), 0);
});

test('today has what is finished today, and what is due by its end', () => {
  const due = (end: number | null) => ({ end });
  const endOfToday = at(31, 0) - 1;
  assert.deepEqual(
    todayOf(
      [due(at(20)), due(endOfToday), due(at(31, 0)), due(null)],
      done(at(30, 0), at(29, 23), at(31, 0)),
      NOW
    ),
    { done: 1, left: 2 }
  );
});

test('the map ends with this week, whichever day a week begins', () => {
  // A Wednesday: the third day from Monday, the fourth from Sunday.
  assert.equal(daysOfWeeks(NOW, 12, 'monday'), 11 * 7 + 3);
  assert.equal(daysOfWeeks(NOW, 12, 'sunday'), 11 * 7 + 4);
  assert.equal(daysOfWeeks(NOW, 12, 'saturday'), 11 * 7 + 5);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 8].map((count) => levelOf(count, 8)),
    [0, 1, 1, 2, 2, 3, 4]
  );
  assert.equal(levelOf(0, 0), 0);
});

const event = (day: number, from: number, to: number, more: object = {}) => ({
  id: `${day}-${from}`,
  title: `Event ${day}`,
  first: null,
  last: null,
  start: at(day, from),
  end: at(day, to),
  colour: 'BLUE',
  ...more,
});
const holiday = {
  ...event(30, 0, 0),
  id: 'holiday',
  title: 'Holiday',
  first: '2026-12-30',
  last: '2026-12-31',
  start: null,
  end: null,
};

test('an event over several days counts on each of them', () => {
  const counts = eventsOn([event(30, 9, 10), holiday], NOW, 3);
  assert.deepEqual(
    counts.map(({ day, count }) => [day.getDate(), count]),
    [
      [30, 2],
      [31, 1],
      [1, 0],
    ]
  );
});

test('the timeline has the usual hours, and more only if something is there', () => {
  const block = (from: number, span: number) => ({ from: from * 4 + 1, span });
  const hours = (blocks: ReturnType<typeof block>[], minute: number) => {
    const { from, to } = hoursOf(blocks, minute);
    return [from / 4, to / 4];
  };
  assert.deepEqual(hours([block(9, 4)], 600), [6, 22]);
  assert.deepEqual(hours([block(5, 4)], 600), [5, 22]);
  assert.deepEqual(hours([block(23, 4)], 600), [6, 24]);
  assert.deepEqual(hours([], 1439), [6, 24]);
  assert.deepEqual(hours([], 0), [0, 22]);
  // At a full hour the line for now still has room.
  assert.deepEqual(hours([], 22 * 60), [6, 23]);
  assert.deepEqual(hours([], 23 * 60), [6, 24]);
});

type Data = Partial<Record<'open' | 'done' | 'events', Answer>>;
/** The widgets on a page whose app answers with this. */
function open(data: Data, cards: readonly Card[] = localWidgets) {
  const asked: string[] = [];
  Object.assign(window.mac, {
    async call(name: string, value: { show?: 'open' | 'done' }) {
      const what = value.show ?? name;
      asked.push(what);
      return data[what as keyof Data] ?? { ok: true, value: [] };
    },
  });
  const widgets = new Widgets(
    { ...page, now: () => NOW },
    (...one) => new Tile(page, ...one),
    ask
  );
  const root = document.createElement('main');
  root.append(...localWidgets.map((id) => widgets.tile(id).root));
  const tiles = put(root);
  const text = (id: LocalCard) =>
    tiles
      .find('data-widget', id)
      .all()
      .filter((one: FakeElement) => !one.attributes.has('aria-hidden'))
      .map(({ textContent }) => textContent)
      .filter(Boolean)
      .join('|');
  return { asked, text, tiles, refresh: () => widgets.refresh(new Set(cards)) };
}
const good = (value: unknown): Answer => ({ ok: true, value });
const { t } = page;

test('only what a widget on Home needs is read', async () => {
  for (const [cards, wanted] of [
    [[], []],
    [['calendar', 'tasks'], []],
    [['tasks-today'], ['open', 'done']],
    [['tasks-week', 'tasks-map'], ['done']],
    [['day-line', 'week-ahead'], ['events']],
  ] as [Card[], string[]][]) {
    const { asked, refresh } = open({}, cards);
    await refresh();
    assert.deepEqual(asked, wanted);
  }
  Object.assign(document, { visibilityState: 'hidden' });
  const { asked, refresh } = open({});
  await refresh();
  Object.assign(document, { visibilityState: 'visible' });
  assert.deepEqual(asked, []);
});

test('with nothing there, each says so and leads to its app', async () => {
  const { text, tiles, refresh } = open({});
  await refresh();
  for (const id of localWidgets) {
    const buttons = tiles
      .find('data-widget', id)
      .all()
      .filter(({ tag }) => tag === 'button');
    assert.equal(buttons.length, 1, id);
    assert.match(text(id), new RegExp(`${t.goTasks}|${t.goCalendar}`), id);
  }
});

test('what could not be read is never drawn as zero', async () => {
  const failed: Answer = { ok: false, why: 'failed' };
  const data: Data = { open: failed, done: failed, events: failed };
  const { text, refresh } = open(data);
  await refresh();
  for (const id of localWidgets)
    assert.ok(text(id).endsWith(t.widgetFailed), id);
  // One of two answers is not enough for a share.
  data.done = good(done(at(30)));
  await refresh();
  assert.ok(text('tasks-today').endsWith(t.widgetFailed));
  assert.match(text('tasks-week'), /1 task finished/);
});

test('each drawing has its numbers in words too', async () => {
  const { text, tiles, refresh } = open({
    open: good([{ end: at(30, 18) }, { end: null }]),
    done: good(done(at(30, 8), at(30, 9), at(28), at(20), at(20))),
    events: good([
      holiday,
      event(30, 9, 10),
      event(30, 14, 15, { title: '' }),
      event(31, 8, 9),
    ]),
  });
  await refresh();
  assert.match(text('tasks-today'), /2 of 3 done$/);
  assert.match(text('tasks-week'), /3 tasks finished · 1 more than/);
  assert.match(text('tasks-week'), /Mon 28 Dec: 1 task finished/);
  assert.match(text('tasks-map'), /5 tasks finished · since Mon 12 Oct/);
  assert.match(text('tasks-map'), /Week from Mon 14 Dec: 2 tasks finished/);
  assert.match(text('day-line'), /Now: Event 30, until 10:00 · 1 all day/);
  assert.match(text('day-line'), /14:00–15:00: No title/);
  assert.match(text('week-ahead'), /4 events/);
  assert.match(text('week-ahead'), /Thu 31 Dec: 2 events/);
  const drawn = tiles.all().filter(({ tag }) => tag === 'svg');
  assert.equal(drawn.length, localWidgets.length);
  for (const one of drawn)
    assert.equal(one.attributes.get('aria-hidden'), 'true');
});

/** As many rows as the app sends at most, the last ones as given. */
const full = <Row>(row: Row, ...last: Row[]): Row[] => [
  ...Array.from({ length: MOST_ROWS - last.length }, () => row),
  ...last,
];

test('an answer that may be cut never gives a number that may be wrong', async () => {
  const [today, sunday] = [{ completed: at(30, 9) }, { completed: at(27) }];
  const data: Data = {
    open: good([{ end: at(30, 18) }]),
    done: good(full(today)),
    events: good(full(event(30, 9, 10))),
  };
  const { text, tiles, refresh } = open(data);
  await refresh();
  // Even of today, more may be finished.
  for (const id of localWidgets) {
    assert.match(text(id), new RegExp(t.widgetMany), id);
    assert.doesNotMatch(text(id), /\d (of|tasks?|events?) /, id);
  }
  assert.equal(tiles.all().filter(({ tag }) => tag === 'svg').length, 0);

  // Sunday and all before it are not known. The days after it are.
  data.done = good(full(today, sunday));
  await refresh();
  assert.match(text('tasks-today'), /1999 of 2000 done$/);
  assert.match(text('tasks-week'), /not known/);
  assert.match(text('tasks-week'), /Sun 27 Dec: not known/);
  assert.match(text('tasks-week'), /Mon 28 Dec: 0 tasks finished/);
  assert.doesNotMatch(text('tasks-week'), /the 7 days before/);
  assert.match(text('tasks-map'), /1999 tasks finished · since Mon 28 Dec/);
  assert.match(text('tasks-map'), /Week from Mon 21 Dec: not known/);

  // One row less, and everything is there.
  data.done = good(full(today, sunday).slice(1));
  await refresh();
  assert.match(text('tasks-week'), /1999 tasks finished · 1999 more than/);

  // Of the open ones, those due first come first.
  data.open = good(full({ end: at(29) }));
  await refresh();
  assert.match(text('tasks-today'), new RegExp(t.widgetMany));
  data.open = good(
    full<{ end: number | null }>({ end: at(29) }, { end: null })
  );
  await refresh();
  assert.match(text('tasks-today'), /1998 of 3997 done$/);
});

test('an event is over at its real end, and all that run now are counted', async () => {
  const short = event(30, 9, 9, { end: at(30, 9) + 10 * 60_000 });
  const data: Data = { events: good([short]) };
  const { text, tiles, refresh } = open(data, ['day-line']);
  await refresh();
  const events = () =>
    tiles
      .all()
      .filter(({ attributes }) =>
        attributes.get('class')?.includes('chart-event')
      );
  // 9:45. The block goes on until 9:30, but what counts is 9:10.
  assert.match(text('day-line'), /Nothing else today/);
  assert.deepEqual(
    events().map(({ attributes }) => attributes.has('data-over')),
    [true]
  );
  data.events = good([event(30, 9, 10), event(30, 8, 11), event(30, 14, 15)]);
  await refresh();
  assert.match(text('day-line'), /Now: Event 30, until 11:00 · 1 more now/);
  assert.deepEqual(
    events().map(({ attributes }) => attributes.has('data-over')),
    [false, false, false]
  );
});

test('a late answer does not replace a newer one', async () => {
  let release = (_: Answer) => {};
  const first = new Promise<Answer>((done) => {
    release = done;
  });
  const { text, refresh } = open({}, ['tasks-week']);
  const answers = [first, good(done(at(30)))];
  Object.assign(window.mac, { call: () => answers.shift() });
  const old = refresh();
  await refresh();
  release(good(done(at(30), at(30), at(29))));
  await old;
  assert.match(text('tasks-week'), /1 task finished · 1 more/);
});

test('both languages have a singular, a plural and a way for each number', () => {
  const [en, vi] = [textFor('en'), textFor('vi')];
  assert.equal(en.than(-2), '2 fewer than the 7 days before');
  assert.equal(en.than(0), 'as many as the 7 days before');
  assert.equal(vi.than(-2), 'ít hơn 7 ngày trước đó 2 việc');
  assert.equal(vi.than(0), 'bằng 7 ngày trước đó');
  assert.equal(en.eventCount(1), '1 event');
  assert.equal(en.allDone(1), 'Your task for today is done.');
  assert.equal(vi.allDone(1), 'Đã xong việc của hôm nay.');
  assert.ok(app);
});
