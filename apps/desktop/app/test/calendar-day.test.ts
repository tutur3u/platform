import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { ListedEvent } from '../src/page/api.ts';
import { Calendar, type CalendarReader } from '../src/page/calendar.ts';
import { moved, rangeOf, titleOf } from '../src/page/calview.ts';
import { isoDate } from '../src/page/dates.ts';
import { textFor } from '../src/page/text.ts';
import { Undo } from '../src/page/undo.ts';
import {
  isValueOf,
  type LocalChoices,
  USUAL_LOCAL,
} from '../src/shared/choices/calls.ts';
import { app, type FakeElement, page, put } from './fake-page.ts';

// A Wednesday, with the end of the year in the same week.
const NOW = new Date(2026, 11, 30, 15, 20);
let now = NOW;
const at = (day: number, hour = 0) => new Date(2026, 11, day, hour);
const event = (id: string, start: Date, end: Date): ListedEvent => ({
  ...{ id, title: id, colour: 'BLUE', location: '', first: null, last: null },
  ...{ start: start.getTime(), end: end.getTime(), zone: 'Asia/Ho_Chi_Minh' },
  ...{ created_at: 1, changed_at: 1, deleted_at: null },
});
const NIGHT = event('night', at(29, 22), at(30, 2));
const VISIT = event('visit', at(30, 14), at(30, 16));
const LATER = event('later', at(31, 9), at(31, 10));

function begin(
  t: TestContext,
  language: 'en' | 'vi',
  opens: LocalChoices['calendar.view'],
  reader?: CalendarReader
) {
  app.choices = { ...USUAL_LOCAL, 'calendar.view': opens };
  app.answers = { events: { ok: true, value: [NIGHT, VISIT, LATER] } };
  app.asked.length = 0;
  now = NOW;
  t.after(() => {
    app.choices = USUAL_LOCAL as LocalChoices;
    app.answers = {};
  });
  const own = { ...page, language, t: textFor(language), now: () => now };
  const calendar = new Calendar(own, new Undo(own.t), reader);
  const [top, work] = calendar.parts() as unknown as [FakeElement, FakeElement];
  put(work as unknown as HTMLElement);
  const press = async (key: string, root = top) => {
    app.asked.length = 0;
    root.find('data-key', key).click();
    await new Promise((done) => setImmediate(done));
  };
  const classed = (name: string) =>
    work.all().filter((one) => one.attributes.get('class') === name);
  return {
    ...{ calendar, top, work, press, classed, t: own.t },
    title: () => top.querySelector('h1')?.textContent,
    pressed: () => top.find('aria-pressed', 'true').attributes.get('data-key'),
    /** The first and last days that the page asked for. */
    asked: () =>
      app.asked
        .filter(({ name, value }) => name === 'events' && value.from)
        .map(({ value }) => `${value.first} ${value.last}`),
    shown: () =>
      ['night', 'visit', 'later'].filter((id) =>
        work.all().some((one) => one.attributes.get('data-key') === id)
      ),
  };
}

test('a day is one day, also over the end of a month and a year', () => {
  assert.deepEqual(rangeOf('day', NOW, 'monday'), { first: at(30), days: 1 });
  assert.deepEqual(rangeOf('week', NOW, 'sunday'), { first: at(27), days: 7 });
  assert.equal(rangeOf('month', NOW, 'monday').days, 35);
  assert.equal(isoDate(moved('day', at(31), 1)), '2027-01-01');
  assert.equal(isoDate(moved('day', new Date(2027, 2, 1), -1)), '2027-02-28');
  assert.equal(isoDate(moved('week', NOW, -1)), '2026-12-23');
  assert.equal(isoDate(moved('month', at(31), 2)), '2027-02-01');
  const title = (language: 'en' | 'vi') =>
    titleOf('day', NOW, 'monday', language);
  assert.equal(title('en'), 'Wednesday 30 December 2026');
  assert.equal(title('vi'), 'Thứ Tư, 30 tháng 12, 2026');
});

test('"day" is a choice in Settings, and week stays the usual one', () => {
  assert.equal(isValueOf('calendar.view', 'day'), true);
  assert.equal(USUAL_LOCAL['calendar.view'], 'week');
});

for (const language of ['en', 'vi'] as const)
  test(`the calendar opens with one day and goes day by day (${language})`, async (t) => {
    const look = begin(t, language, 'day');
    await look.calendar.refresh();
    assert.equal(look.pressed(), 'day');
    assert.equal(look.title(), titleOf('day', NOW, 'monday', language));
    assert.equal(look.classed('days-head one').length, 1);
    assert.equal(look.classed('days-grid one').length, 1);
    // The night before goes on after midnight; tomorrow isn't there.
    assert.deepEqual(look.shown(), ['night', 'visit']);
    const [days] = look.classed('days');
    assert.equal(days?.getAttribute('aria-label'), look.t.day);
    assert.ok(look.asked().includes('2026-12-30 2026-12-30'));
    const names = ['before', 'after'].map((key) =>
      look.top.find('data-key', key).getAttribute('aria-label')
    );
    assert.deepEqual(names, [look.t.dayBefore, look.t.dayAfter]);

    await look.press('after');
    assert.ok(look.asked().includes('2026-12-31 2026-12-31'));
    assert.deepEqual(look.shown(), ['later']);
    await look.press('before');
    await look.press('before');
    assert.equal(look.title(), titleOf('day', at(29), 'monday', language));
    assert.deepEqual(look.shown(), ['night']);
    await look.press('today');
    assert.deepEqual(look.shown(), ['night', 'visit']);
  });

test('the day stays the same between Day and Week, and Month still opens the week', async (t) => {
  const look = begin(t, 'en', 'week');
  await look.calendar.refresh();
  assert.equal(look.classed('days-head').length, 1);
  assert.equal(look.classed('days')[0]?.getAttribute('aria-label'), 'Week');
  await look.press('day');
  assert.equal(look.title(), 'Wednesday 30 December 2026');
  await look.press('after');
  await look.press('week');
  assert.equal(look.classed('days-head').length, 1);
  assert.deepEqual(look.shown(), ['night', 'visit', 'later']);
  await look.press('day');
  assert.equal(look.title(), 'Thursday 31 December 2026');
  await look.press('month');
  await look.press('2026-12-29', look.work);
  assert.equal(look.pressed(), 'week');
  await look.press('day');
  assert.equal(look.title(), 'Tuesday 29 December 2026');
});

test('after midnight Day goes on to the new day, unless somebody chose another one', async (t) => {
  const look = begin(t, 'en', 'day');
  await look.calendar.refresh();
  const midnight = async (day: number) => {
    now = new Date(2026, 11, day, 0, 1);
    look.calendar.tick();
    await new Promise((done) => setImmediate(done));
  };
  await midnight(31);
  assert.equal(look.title(), 'Thursday 31 December 2026');
  assert.deepEqual(look.shown(), ['later']);

  now = NOW;
  await look.press('today');
  await look.press('before');
  await midnight(31);
  assert.equal(look.title(), 'Tuesday 29 December 2026');

  // An event that is being written keeps its day until it is closed.
  now = NOW;
  await look.press('today');
  await look.calendar.addNew();
  await midnight(31);
  assert.equal(look.title(), 'Wednesday 30 December 2026');
  await look.calendar.close();
  assert.equal(look.title(), 'Thursday 31 December 2026');

  // Week stays where it was, and Day then shows the day that is today.
  now = NOW;
  await look.press('today');
  await look.press('week');
  await midnight(31);
  await look.press('day');
  assert.equal(look.title(), 'Thursday 31 December 2026');
});

test('a new event is on the day that is showing', async (t) => {
  const look = begin(t, 'en', 'day');
  await look.calendar.refresh();
  await look.calendar.addNew();
  const dates = () =>
    look.work
      .all()
      .filter((one) => one.attributes.get('type') === 'date')
      .map(({ value }) => value);
  const times = () =>
    look.work
      .all()
      .filter((one) => one.attributes.get('type') === 'time')
      .map(({ value }) => value);
  assert.equal(dates()[0], '2026-12-30');
  assert.equal(times()[0], '16:00');
  await look.calendar.close();
  await look.press('after');
  await look.calendar.addNew();
  assert.equal(dates()[0], '2026-12-31');
  assert.equal(times()[0], '09:00');
});

test('a workspace shows one day too, and nothing can be added there', async (t) => {
  const ranges: [number, number][] = [];
  const reader: CalendarReader = {
    period: async (request) => {
      ranges.push([request.from, request.to]);
      request.grid([VISIT]);
    },
    open() {},
    status() {},
  };
  const look = begin(t, 'en', 'day', reader);
  await look.calendar.refresh();
  assert.deepEqual(ranges, [[+at(30), +at(31)]]);
  assert.deepEqual(look.shown(), ['visit']);
  const before = look.work.all().length;
  await look.calendar.addNew();
  assert.equal(look.work.all().length, before);
  assert.deepEqual(app.asked, []);
});
