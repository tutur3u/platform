import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { ListedEvent } from '../src/page/api.ts';
import { Calendar } from '../src/page/calendar.ts';
import {
  type CalendarView,
  moved,
  rangeOf,
  titleOf,
} from '../src/page/calview.ts';
import { isoDate } from '../src/page/dates.ts';
import { textFor } from '../src/page/text.ts';
import { Undo } from '../src/page/undo.ts';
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

async function begin(
  t: TestContext,
  language: 'en' | 'vi',
  view: CalendarView
) {
  app.answers = { events: { ok: true, value: [NIGHT, VISIT, LATER] } };
  app.asked.length = 0;
  now = NOW;
  t.after(() => {
    app.answers = {};
  });
  const own = { ...page, language, t: textFor(language), now: () => now };
  const calendar = new Calendar(own, new Undo(own.t));
  const [top, work] = calendar.parts() as unknown as [FakeElement, FakeElement];
  put(work as unknown as HTMLElement);
  const press = async (key: string, root = top) => {
    app.asked.length = 0;
    root.find('data-key', key).click();
    await new Promise((done) => setImmediate(done));
  };
  await calendar.refresh();
  assert.equal(
    top.find('aria-pressed', 'true').attributes.get('data-key'),
    'week'
  );
  if (view !== 'week') await press(view);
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

test('four days keep the chosen date and advance a whole page', async (t) => {
  const look = await begin(t, 'en', 'week');
  await look.press('fourDays');
  assert.equal(look.pressed(), 'fourDays');
  assert.equal(look.title(), '30 December 2026 – 2 January 2027');
  assert.equal(look.classed('whole').length, 4);
  assert.equal(look.classed('days-grid four').length, 1);
  assert.equal(look.classed('days')[0]?.getAttribute('aria-label'), '4 days');
  assert.deepEqual(look.shown(), ['night', 'visit', 'later']);
  assert.ok(look.asked().includes('2026-12-30 2027-01-02'));
  await look.press('after');
  assert.ok(look.asked().includes('2027-01-03 2027-01-06'));
  assert.deepEqual(look.shown(), []);
  await look.press('before');
  await look.press('day');
  assert.equal(look.title(), 'Wednesday 30 December 2026');
});

test('four days have Vietnamese names and dates across years', async (t) => {
  const look = await begin(t, 'vi', 'fourDays');
  assert.equal(look.title(), '30/12/2026 – 2/1/2027');
  assert.equal(look.classed('days')[0]?.getAttribute('aria-label'), '4 ngày');
  await look.press('before');
  assert.ok(look.asked().includes('2026-12-26 2026-12-29'));
  assert.deepEqual(look.shown(), ['night']);
});

test('four days use local midnights across the spring clock change', (t) => {
  const zone = process.env.TZ;
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  process.env.TZ = 'America/New_York';
  const first = new Date(2027, 2, 12);
  const next = moved('fourDays', first, 1);
  assert.equal(+next - +first, 95 * 3_600_000);
  assert.equal(next.getHours(), 0);
  assert.deepEqual(moved('fourDays', next, -1), first);
});

test('a day is one day, also over the end of a month and a year', () => {
  assert.deepEqual(rangeOf('day', NOW), { first: at(30), days: 1 });
  assert.deepEqual(rangeOf('week', NOW), { first: at(28), days: 7 });
  assert.equal(rangeOf('month', NOW).days, 35);
  assert.equal(isoDate(moved('day', at(31), 1)), '2027-01-01');
  assert.equal(isoDate(moved('day', new Date(2027, 2, 1), -1)), '2027-02-28');
  assert.equal(isoDate(moved('week', NOW, -1)), '2026-12-23');
  assert.equal(isoDate(moved('month', at(31), 2)), '2027-02-01');
  const title = (language: 'en' | 'vi') => titleOf('day', NOW, language);
  assert.equal(title('en'), 'Wednesday 30 December 2026');
  assert.equal(title('vi'), 'Thứ Tư, 30 tháng 12, 2026');
});

for (const language of ['en', 'vi'] as const)
  test(`one day shows alone and goes day by day (${language})`, async (t) => {
    const look = await begin(t, language, 'day');
    assert.equal(look.pressed(), 'day');
    assert.equal(look.title(), titleOf('day', NOW, language));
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
    assert.equal(look.title(), titleOf('day', at(29), language));
    assert.deepEqual(look.shown(), ['night']);
    await look.press('today');
    assert.deepEqual(look.shown(), ['night', 'visit']);
  });

test('the day stays the same between Day and Week, and Month still opens the week', async (t) => {
  const look = await begin(t, 'en', 'week');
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
  const look = await begin(t, 'en', 'day');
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

  // The same with the button Cancel.
  now = NOW;
  await look.press('today');
  await look.calendar.addNew();
  await midnight(31);
  const cancel = look.work
    .all()
    .find((one) => one.tag === 'button' && one.textContent === look.t.cancel);
  assert.ok(cancel);
  cancel.click();
  await new Promise((done) => setImmediate(done));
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
  const look = await begin(t, 'en', 'day');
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

test('the full name and time stay readable in a narrow event', async (t) => {
  for (const view of ['day', 'fourDays', 'week'] as const) {
    const look = await begin(t, 'en', view);
    const visit = look.work.find('data-key', 'visit');
    assert.equal(visit.attributes.get('title'), 'visit 14:00–16:00');
  }
});
