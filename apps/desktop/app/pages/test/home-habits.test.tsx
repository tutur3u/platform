import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import { forHome } from '../../src/shared/habit-home';
import type { OwnAnswer } from '../../src/shared/own-calls';
import {
  type Action,
  type Book,
  change,
  emptyBook,
  localDay,
  shiftDay,
  type Snapshot,
} from '../../src/shared/habits';
import type { Layout } from '../../src/shared/home-layout';
import { I18nProvider } from '../src/ui/i18n';
import { HabitsPage } from '../src/ui/routes/habits';
import { doneLast, keepPlaces } from '../src/ui/routes/habits/order';
import { useHabits } from '../src/ui/routes/habits/use-habits';
import { HomeHabits, MOST } from '../src/ui/routes/own-home/habits';

const now = new Date();
const day = localDay(now);
const HABITS: Layout = [{ id: 'habits', wide: true }];
let count = 0;
const play = (book: Book, ...actions: Action[]) =>
  actions.reduce((all, one) => change(all, one, now, `id-${++count}`), book);

test('what is done goes last, and both groups keep their order', () => {
  const all = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const names = (some: { id: string }[]) => some.map(({ id }) => id).join('');
  expect(names(doneLast(all, ({ id }) => id === 'a' || id === 'c'))).toBe('bdac');
  expect(names(doneLast(all, () => true))).toBe('abcd');
  expect(names(keepPlaces(all, ['b', 'gone', 'd', 'a']))).toBe('bdac');
});

const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
let book = emptyBook();
let language = 'en';
let asked: { name: string; action: Action }[] = [];
/** Lets an answer go. Without it, the app answers at once. */
let wait: Promise<void> | undefined;
let layout = HABITS;
let fails = false;
let stored = new Map<string, string>();
/** What the app does with a page when it locks. */
const clears = new Set<() => void>();
Object.assign(window, {
  tuturuuu: {
    async call(name: string, given: { action?: Action } = {}): Promise<OwnAnswer> {
      if (given.action) {
        asked.push({ name, action: given.action });
        await wait;
        if (fails) return { ok: false, why: 'failed' };
        book = play(book, given.action);
      }
      const shown = name.startsWith('home.') ? forHome(book, day, layout) : book;
      const value: Snapshot = { book: shown, revision: String(asked.length) };
      return { ok: true, value } as OwnAnswer;
    },
    onClear(run: () => void) {
      clears.add(run);
      return () => clears.delete(run);
    },
    onChange: () => () => {},
  },
});
const pretend = {
  requestAnimationFrame: () => 1,
  ...{ window, document },
  navigator: { language: 'en', onLine: true, userAgent: '' },
  localStorage: {
    getItem: (key: string) => (key === 'lumen.language' ? language : (stored.get(key) ?? null)),
    setItem: (key: string, value: string) => void stored.set(key, value),
  },
  ...{ HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node },
  HTMLIFrameElement: window.HTMLIFrameElement ?? class {},
};
const before = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
  for (const [name, value] of Object.entries(pretend)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
// All test files share one process.
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
const page = () => document.getElementById('root') as unknown as HTMLElement;
const text = () => page().textContent ?? '';
const names = (row: string) =>
  [...page().querySelectorAll(row)].map((one) => one.getAttribute('aria-label') ?? '');
const line = (name: string) => {
  const one = [...page().querySelectorAll('li')].find((row) => row.getAttribute('aria-label') === name);
  if (!one) throw new Error(`no habit “${name}”`);
  return one;
};
const press = (name: string) => line(name).querySelector('button')?.click();
let root: Root | undefined;
let drawn = 0;
async function show(what: ReactNode) {
  const { createRoot } = await import('react-dom/client');
  root ??= createRoot(page());
  // A new key: each time starts like a page that has just opened.
  root.render(
    <I18nProvider key={++drawn}>
      <QueryClientProvider client={new QueryClient()}>{what}</QueryClientProvider>
    </I18nProvider>,
  );
  await settle();
}
afterEach(async () => {
  root?.unmount();
  root = undefined;
  await settle();
  [book, language, asked, wait, layout] = [emptyBook(), 'en', [], undefined, HABITS];
  [fails, stored] = [false, new Map()];
});

let opened = 0;
function Tile() {
  const { book, send } = useHabits(true, 'this-home');
  if (!book) return null;
  return <HomeHabits {...{ book, day, send, layout }} open={() => void opened++} />;
}
const read: Action = { type: 'create', kind: 'check', name: 'Read a book', goal: 1 };

for (const [code, words] of Object.entries({
  en: { title: 'Habits', water: 'Water', left: '0 ml / 2 L', done: '1 / 7 done today', more: '1 more in Habits', mood: 'Checked in' },
  vi: { title: 'Thói quen', water: 'Nước uống', left: '0 ml / 2 L', done: '1 / 7 đã xong hôm nay', more: 'Xem thêm 1 thói quen', mood: 'Đã ghi tâm trạng' },
}))
  test(`${code}: Home names the habits and says how today stands`, async () => {
    language = code;
    book = play(emptyBook(), read, { type: 'set', habit: 'mood', day, value: 1 });
    await show(<Tile />);
    expect(page().querySelector('h2')?.textContent).toBe(words.title);
    expect(page().querySelector('[data-widget-title] [data-tools]')).toBeTruthy();
    for (const said of [words.water, words.left, words.done, words.more]) expect(text()).toContain(said);
    // What is done comes after what is still to do, so one of those has no room.
    expect(page().querySelectorAll('li').length).toBe(MOST);
    expect(names('li')[0]).toBe(words.water);
    expect(names('li').at(-1)).toBe('Read a book');
    // Home says that somebody checked in, never how they feel.
    book = play(emptyBook(), { type: 'set', habit: 'mood', day, value: 1 });
    await show(<Tile />);
    expect(text()).toContain(words.mood);
    expect(text()).not.toMatch(/Very low|Rất tệ/);
    expect(page().querySelector('[data-mood]')).toBeNull();
  });

test('one press counts once, also with a slow answer, and Undo takes it back', async () => {
  let go = () => {};
  wait = new Promise((resolve) => (go = resolve));
  await show(<Tile />);
  press('Water');
  press('Water');
  await settle();
  press('Water');
  // Another habit waits as well: the next log needs the answer of this one.
  press('Push-ups');
  expect(asked).toEqual([{ name: 'home.log', action: { type: 'add', habit: 'water', day } }]);
  go();
  await settle();
  expect(text()).toContain('250 ml / 2 L');
  expect(book.entries).toHaveLength(1);
  line('Water').querySelector<HTMLElement>('[aria-label^="Undo"]')?.click();
  await settle();
  expect(asked.at(-1)?.action).toEqual({ type: 'undo', habit: 'water', day });
  expect(book.entries).toEqual([]);
});

test('no row moves while the pointer is in the list', async () => {
  await show(<Tile />);
  const usual = ['Water', 'Meals', 'Push-ups', 'Focus', 'Sleep', 'Mood'];
  expect(names('li')).toEqual(usual);
  const point = (name: string) =>
    page().querySelector('ul')?.dispatchEvent(new window.Event(name) as unknown as Event);
  point('pointerenter');
  press('Meals');
  await settle();
  expect(names('li')).toEqual(usual);
  // It looks done at once.
  expect(line('Meals').className).toContain('opacity-70');
  expect(line('Water').className).not.toContain('opacity-70');
  point('pointerleave');
  await settle();
  expect(names('li')).toEqual(['Water', 'Push-ups', 'Focus', 'Sleep', 'Mood', 'Meals']);
});

test('no habit stays on Home once the app is locked', async () => {
  book = play(emptyBook(), read);
  await show(<Tile />);
  expect(text()).toContain('Water');
  for (const clear of [...clears]) clear();
  await settle();
  expect(text()).toBe('');
});

test('a card of its own is not shown twice, and a day off is left out', async () => {
  layout = [...HABITS, { id: 'water', wide: false }];
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  book = play(emptyBook(), { type: 'edit', habit: 'meals', goal: 1, rest: [weekday] });
  await show(<Tile />);
  expect(names('li')).toEqual(['Push-ups', 'Focus', 'Sleep', 'Mood']);
  expect(text()).toContain('0 / 5 done today');
  layout = HABITS;
  book = emptyBook().habits.reduce((all, { id }) => play(all, { type: 'archive', habit: id }), emptyBook());
  await show(<Tile />);
  expect(text()).toContain('Add or restore a habit to begin.');
});

const completed = () => page().querySelector<HTMLElement>('[data-habits-completed]');
const rowOf = (name: string) => page().querySelector(`section[aria-label="${name}"]`);
const isHidden = (name: string) => !!rowOf(name)?.closest('[hidden]');
const pressIn = async (name: string, label: string) => {
  const all = [...(rowOf(name)?.querySelectorAll<HTMLElement>('button') ?? [])];
  const one = all.find((it) => (it.getAttribute('aria-label') ?? it.textContent ?? '').startsWith(label));
  if (!one) throw new Error(`no “${label}” in “${name}”`);
  one.click();
  await settle();
};

for (const [code, words] of Object.entries({
  en: { meals: 'Meals', water: 'Water', today: 'Completed today · 1', earlier: 'Goals reached · 1' },
  vi: { meals: 'Bữa ăn', water: 'Nước uống', today: 'Đã xong hôm nay · 1', earlier: 'Mục tiêu đã đạt · 1' },
}))
  test(`${code}: what reached its goal waits in a part of its own, which stays open once opened`, async () => {
    language = code;
    book = play(emptyBook(), { type: 'add', habit: 'meals', day }, { type: 'add', habit: 'water', day: shiftDay(day, -1) });
    await show(<HabitsPage />);
    expect(completed()?.textContent).toBe(words.today);
    expect(completed()?.getAttribute('aria-expanded')).toBe('false');
    expect([isHidden(words.meals), isHidden(words.water)]).toEqual([true, false]);
    completed()?.click();
    await settle();
    expect(completed()?.getAttribute('aria-expanded')).toBe('true');
    expect(isHidden(words.meals)).toBe(false);
    // Another visit finds it as it was left.
    await show(<HabitsPage />);
    expect(isHidden(words.meals)).toBe(false);
  });

test('without anything done there is no such part, and with everything done the list says so', async () => {
  await show(<HabitsPage />);
  expect(completed()).toBeNull();
  expect(text()).not.toContain('Nothing left to do.');
  const all = emptyBook().habits.map(({ id, goal }): Action => ({ type: 'set', habit: id, day, value: goal }));
  book = play(emptyBook(), ...all);
  await show(<HabitsPage />);
  expect(completed()?.textContent).toBe('Completed today · 6');
  expect(text()).toContain('Nothing left to do.');
});

test('a finished row stays under the pointer, moves once it leaves, is named once, and comes back with Undo', async () => {
  await show(<HabitsPage />);
  const said = () => page().querySelector('p.sr-only[aria-live]')?.textContent;
  const point = (name: string) =>
    rowOf('Meals')?.parentElement?.parentElement?.dispatchEvent(new window.Event(name) as unknown as Event);
  point('pointerenter');
  await pressIn('Meals', '+');
  expect([completed(), isHidden('Meals'), said()]).toEqual([null, false, '']);
  point('pointerleave');
  await settle();
  expect([completed()?.textContent, isHidden('Meals')]).toEqual(['Completed today · 1', true]);
  expect(said()).toBe('Meals: now under “Completed today”');
  completed()?.click();
  await settle();
  await pressIn('Meals', 'Undo');
  expect([completed(), isHidden('Meals'), said()]).toEqual([null, false, '']);
  expect(book.entries).toEqual([]);
});

test('a finished row stays while its menu is open, which takes the pointer and the keyboard', async () => {
  await show(<HabitsPage />);
  const list = rowOf('Meals')?.parentElement?.parentElement;
  const send = (name: string) => list?.dispatchEvent(new window.Event(name) as unknown as Event);
  send('pointerenter');
  await pressIn('Meals', '+');
  const menu = rowOf('Meals')?.querySelector('[aria-haspopup=menu]');
  menu?.setAttribute('aria-expanded', 'true');
  send('focusout');
  send('pointerleave');
  await settle();
  expect([completed(), isHidden('Meals')]).toEqual([null, false]);
  menu?.setAttribute('aria-expanded', 'false');
  send('focusout');
  await settle();
  expect(isHidden('Meals')).toBe(true);
});

test('a finished habit that is gone takes no open one with it', async () => {
  book = play(emptyBook(), { type: 'add', habit: 'meals', day });
  await show(<HabitsPage />);
  expect(isHidden('Meals')).toBe(true);
  rowOf('Water')?.parentElement?.parentElement?.dispatchEvent(new window.Event('pointerenter') as unknown as Event);
  // Archived elsewhere, while the pointer is in this list.
  book = play(book, { type: 'archive', habit: 'meals' });
  await pressIn('Water', '+');
  expect([rowOf('Meals'), completed()]).toEqual([null, null]);
  for (const name of ['Water', 'Push-ups', 'Focus', 'Sleep', 'Mood']) expect(isHidden(name)).toBe(false);
});

test('a log that could not be saved moves nothing', async () => {
  await show(<HabitsPage />);
  fails = true;
  await pressIn('Meals', '+');
  expect([completed(), isHidden('Meals'), book.entries.length]).toEqual([null, false, 0]);
  expect(page().querySelector('[role=alert]')).toBeTruthy();
});

for (const [code, words] of Object.entries({
  en: { mood: 'Mood', all: ['Very low', 'Low', 'Okay', 'Good', 'Very good'], undo: 'Undo' },
  vi: { mood: 'Tâm trạng', all: ['Rất tệ', 'Không vui', 'Bình thường', 'Vui', 'Rất vui'], undo: 'Hoàn tác' },
}))
  test(`${code}: one press on a face saves that mood, and Undo takes it back`, async () => {
    language = code;
    await show(<HabitsPage />);
    const faces = [...(rowOf(words.mood)?.querySelectorAll('[role=group][aria-busy] button') ?? [])];
    expect(faces.map((one) => one.getAttribute('aria-label'))).toEqual(words.all);
    // Without colour the faces are different, too.
    expect(new Set(faces.map((one) => one.querySelector('svg')?.innerHTML)).size).toBe(5);
    await pressIn(words.mood, words.all[3] ?? '');
    expect(asked).toEqual([{ name: 'habits.change', action: { type: 'set', habit: 'mood', day, value: 4 } }]);
    expect(rowOf(words.mood)?.querySelector('[aria-busy]')).toBeNull();
    expect(rowOf(words.mood)?.textContent).toContain(words.all[3] ?? '');
    await pressIn(words.mood, words.undo);
    expect(asked.at(-1)?.action).toEqual({ type: 'undo', habit: 'mood', day });
    expect(rowOf(words.mood)?.querySelectorAll('[role=group][aria-busy] button').length).toBe(5);
  });

test('each day of the week shows its mood as a face and says it in words', async () => {
  const days = [1, 2, 3, 4, 5].map((level) => shiftDay(day, -level));
  book = play(emptyBook(), ...days.map((date, at): Action => ({ type: 'set', habit: 'mood', day: date, value: at + 1 })));
  await show(<HabitsPage />);
  const week = [...(rowOf('Mood')?.querySelectorAll('[role=group]')[0]?.querySelectorAll('button') ?? [])];
  expect(week.map((one) => one.getAttribute('aria-label')?.split(', ').at(-1))).toEqual(
    ['Nothing logged', 'Very good', 'Good', 'Okay', 'Low', 'Very low', 'Nothing logged'],
  );
  expect(week.map((one) => one.querySelector('[data-mood]')?.getAttribute('data-mood') ?? '')).toEqual(['', '9', '7', '5', '3', '1', '']);
});
