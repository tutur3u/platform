import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { choicesFrom } from '../src/main/choices/now.ts';
import { OwnChoices } from '../src/main/choices/own.ts';
import { createCalls } from '../src/main/this-mac/calls.ts';
import { ThisMac } from '../src/main/this-mac/this-mac.ts';
import { Calendar } from '../src/page/calendar.ts';
import { isoDate, writeTimes } from '../src/page/dates.ts';
import { textFor } from '../src/page/text.ts';
import { Undo } from '../src/page/undo.ts';
import {
  type LocalChoice,
  type LocalChoices,
  USUAL_LOCAL,
} from '../src/shared/choices/calls.ts';
import { app, type FakeElement, page, put } from './fake-page.ts';
import { aMac, contact, NAMES, temporary } from './this-mac-help.ts';

/** The choices as the app keeps them, in a file that a restart reads again. */
function kept(t: TestContext) {
  const path = join(temporary(t), 'app-preferences.json');
  let own = new OwnChoices(path);
  choicesFrom(async () => own.all());
  t.after(() => choicesFrom(async () => USUAL_LOCAL));
  return {
    all: () => own.all(),
    choose: (choice: LocalChoice, value: string) => own.set(choice, value),
    restart: () => {
      own = new OwnChoices(path);
    },
  };
}

test('people are sorted as chosen, at once and after a restart', async (t) => {
  const { choose, restart } = kept(t);
  const mac = await aMac(t);
  const thisMac = new ThisMac({
    ...{ places: mac.places, keychain: mac.chain.keychain, names: NAMES },
    ...{ now: () => mac.clock.now, refused: async () => null },
    copyFailed: (error) => mac.warnings.push(error),
  });
  t.after(() => thisMac.close());
  let time = 0;
  const call = createCalls(
    thisMac,
    {
      state: () => ({ signedIn: false, screen: 'home', note: null }),
      ...{
        show() {},
        signIn() {},
        restart() {},
        copyText() {},
        closeNote() {},
      },
    },
    () => (time += 1000)
  );
  const ask = async (name: string, value: object = {}) => {
    const answer = await call(name, value);
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.value as { id: string; name: string }[];
  };
  const add = async (name: string, more = {}) => {
    mac.clock.now = new Date(mac.clock.now.getTime() + 60_000);
    const fields = contact(name, more);
    return (await ask('add', { kind: 'contact', fields })) as unknown as {
      id: string;
    };
  };
  const { id } = await add('Nguyễn Văn  Đức ');
  await add('Trần Thị An');
  await add('', { company: 'Hoa Sen An' });
  await add('Lê An');
  await add('Zoe');
  await add('Bình Dung');
  const names = async () =>
    (await ask('contacts')).map(({ name }) => name.replace(/\s+/g, ' '));
  const [duc, an, sen, le, zoe, dung] = [
    ...['Nguyễn Văn Đức', 'Trần Thị An', 'Hoa Sen An', 'Lê An', 'Zoe'],
    'Bình Dung',
  ];
  const first = [dung, sen, le, duc, an, zoe];
  assert.deepEqual(await names(), first);
  choose('contacts.order', 'last');
  // Two with the same last name go by the whole name. A company stays whole.
  const last = [le, an, dung, duc, sen, zoe];
  assert.deepEqual(await names(), last);
  restart();
  assert.deepEqual(await names(), last);
  choose('contacts.order', 'newest');
  assert.deepEqual(await names(), [dung, zoe, le, sen, an, duc]);
  mac.clock.now = new Date(mac.clock.now.getTime() + 60_000);
  await ask('change', { kind: 'contact', id, fields: { note: 'Moved' } });
  assert.equal((await names())[0], duc);
  // Rows are what they were: nothing about when somebody was changed.
  const [row] = await ask('contacts');
  assert.deepEqual(Object.keys(row!), ['id', 'name', 'line']);
  choose('contacts.order', 'first');
  assert.deepEqual(await names(), first);
});

const texts = (root: FakeElement, pick: (one: FakeElement) => boolean) =>
  root
    .all()
    .filter(pick)
    .map(({ textContent }) => textContent);
const classed = (name: string) => (one: FakeElement) =>
  one.attributes.get('class') === name;

test('the calendar opens, begins and writes times as chosen, in both languages', async (t) => {
  const { all, choose, restart } = kept(t);
  // Sunday, so that the first day of the week makes another week of it.
  const now = new Date(2026, 11, 27, 15, 20);
  const visit = {
    ...{ id: 'visit', title: 'Visit', colour: 'BLUE', location: '' },
    ...{ first: null, last: null },
    start: new Date(2026, 11, 27, 14, 30).getTime(),
    end: new Date(2026, 11, 27, 16).getTime(),
  };
  app.answers = { events: { ok: true, value: [visit] } };
  t.after(() => {
    app.answers = {};
    app.choices = USUAL_LOCAL as LocalChoices;
    writeTimes('24', 'en');
  });
  const begin = (language: 'en' | 'vi') => {
    const own = { ...page, language, t: textFor(language), now: () => now };
    const calendar = new Calendar(own, new Undo(own.t));
    const [top, work] = calendar.parts() as unknown as FakeElement[];
    const root = () => put(work as unknown as HTMLElement);
    return {
      top: top!,
      /** As the page does when it is told that something changed. */
      look: async () => {
        app.choices = all();
        writeTimes(app.choices['calendar.hours'], language);
        app.asked.length = 0;
        const shown = root();
        await calendar.refresh();
        const range = app.asked.find(
          ({ value }) => value.first !== isoDate(now)
        );
        return { shown, from: range?.value.first };
      },
    };
  };
  const pressed = (top: FakeElement) =>
    top
      .all()
      .find((one) => one.attributes.get('aria-pressed') === 'true')
      ?.attributes.get('data-key');

  const en = begin('en');
  let { shown, from } = await en.look();
  assert.equal(pressed(en.top), 'week');
  assert.equal(from, '2026-12-21');
  assert.ok(texts(shown, () => true).includes('14:00'));
  assert.ok(texts(shown, ({ tag }) => tag === 'small').includes('14:30'));

  choose('calendar.firstDay', 'saturday');
  choose('calendar.hours', '12');
  ({ shown, from } = await en.look());
  assert.equal(from, '2026-12-26');
  assert.ok(texts(shown, () => true).includes('2 PM'));
  assert.ok(texts(shown, ({ tag }) => tag === 'small').includes('2:30 PM'));
  assert.ok(!texts(shown, () => true).includes('14:00'));

  // Chosen while the calendar is there it changes at once, and then stays
  // as somebody leaves it.
  choose('calendar.view', 'month');
  ({ shown, from } = await en.look());
  assert.equal(pressed(en.top), 'month');
  assert.equal(from, '2026-11-28');
  assert.equal(texts(shown, classed('name'))[0], 'Sat');
  assert.ok(texts(shown, ({ tag }) => tag === 'time').includes('2:30 PM'));
  en.top.find('data-key', 'week').dispatchEvent(new Event('click'));
  await en.look();
  assert.equal(pressed(en.top), 'week');

  // The next start of the app, in the other language.
  restart();
  const vi = begin('vi');
  ({ shown, from } = await vi.look());
  assert.equal(pressed(vi.top), 'month');
  assert.equal(from, '2026-11-28');
  assert.equal(texts(shown, classed('name')).join(), 'T7,CN,T2,T3,T4,T5,T6');
  assert.ok(texts(shown, ({ tag }) => tag === 'time').includes('2:30 CH'));
});
