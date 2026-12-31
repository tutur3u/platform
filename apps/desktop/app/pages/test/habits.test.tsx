import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  type Action,
  type Book,
  change,
  emptyBook,
  localDay,
  shiftDay,
} from '../../src/shared/habits';
import { I18nProvider } from '../src/ui/i18n';
import { forHome } from '../../src/shared/habit-home';
import { showDate } from '../src/ui/lib/dates';
import { HabitRow, HabitsPage } from '../src/ui/routes/habits';
import { litresFrom, readLitres, readTyped, typedFrom } from '../src/ui/routes/habits/amount-field';
import { amount, nameToKeep, standing } from '../src/ui/routes/habits/amounts';
import { Garden, plantsOf } from '../src/ui/routes/habits/garden';
import { weeksOf } from '../src/ui/routes/habits/history-dialog';
import { presetsFor } from '../src/ui/routes/habits/log-dialog';
import { nextOf } from '../src/ui/routes/habits/today';
import { en, vi } from '../src/ui/routes/habits/words';

function draw(book: Book, language: string, view: ReactNode = <HabitsPage />, more: object = {}) {
  const client = new QueryClient();
  client.setQueryData(['private-habits', ''], { book, revision: '1', ...more });
  const previous = ['navigator', 'document'].map((key) => ({
    key,
    descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
  }));
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language } });
    Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
    return renderToStaticMarkup(
      <I18nProvider>
        <QueryClientProvider client={client}>{view}</QueryClientProvider>
      </I18nProvider>,
    );
  } finally {
    client.clear();
    for (const { key, descriptor } of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

const now = new Date();
const day = localDay(now);
const play = (book: Book, ...actions: Action[]) =>
  actions.reduce((current, action, index) => change(current, action, now, `id-${index}`), book);
const habitOf = (id: string) => {
  const habit = emptyBook().habits.find((item) => item.id === id);
  if (!habit) throw new Error(id);
  return habit;
};

for (const [language, words] of Object.entries({ en, vi })) {
  test(`${language}: today comes first and nothing is entered on the page itself`, () => {
    const book = emptyBook();
    const empty = draw(book, language);
    const { document } = parseHTML(empty);
    expect(document.querySelectorAll('input').length).toBe(0);
    expect(document.querySelector('header [aria-haspopup=dialog]')?.textContent).toBe(
      `${words.today}, ${showDate(day, language)}`,
    );
    expect(empty).not.toContain('<h1');
    const sections = [...document.querySelectorAll('section')].map((it) => it.getAttribute('aria-label'));
    expect(sections[0]).toBe(words.today);
    expect(sections[2]).toBe(words.water);
    expect(sections[1]).toBe(words.garden);
    expect(empty).toContain(words.start);
    expect(empty).toContain(words.checkIn);
    expect(empty).not.toContain('420');
    const full = play(
      book,
      ...book.habits.map(({ id, goal }): Action => ({ type: 'set', day, habit: id, value: goal })),
    );
    const complete = draw(full, language);
    expect(complete).toContain(`60 ${words.points}`);
    expect(complete).toContain(words.allDone);
    expect(parseHTML(complete).document.querySelector(`section[aria-label="${words.today}"] button`)?.textContent).toBe(words.fillEarlier);
    expect(complete).toContain(`${words.level} 2`);
    expect(complete).toContain(words.butterflies);
    expect(empty).not.toContain(words.butterflies);
    const hidden = draw({ ...full, rewardsOff: true }, language);
    expect(hidden).not.toContain(words.points);
    expect(hidden).not.toContain(`<svg role="img"`);
    expect(hidden).toContain(words.showGarden);
  });

  test(`${language}: another list is named in one line, with a button that switches to it`, () => {
    const look = (more: object) => {
      const { document } = parseHTML(draw(emptyBook(), language, undefined, more));
      return [
        document.querySelector('[role=status]')?.textContent,
        document.querySelector('[data-habits-switch]')?.textContent,
      ];
    };
    expect(look({ local: true, other: true })).toEqual([words.inAccount, words.toAccount]);
    expect(look({ local: false, other: true })).toEqual([words.onThisMac, words.toThisMac]);
    expect(look({ local: true, other: false })).toEqual([undefined, undefined]);
    // The list names its own place, too.
    expect(draw(emptyBook(), language, undefined, { local: true })).toContain(words.onlyHere);
    expect(draw(emptyBook(), language, undefined, { local: false })).not.toContain(words.onlyHere);
    expect(look({ local: true, guest: true, other: false })).toEqual([words.signIn, undefined]);
  });

  test(`${language}: each day of the week opens its log, and a Home card changes only today`, () => {
    const book = play(emptyBook(), { type: 'add', habit: 'water', day: shiftDay(day, -1), value: 500 });
    const { document } = parseHTML(draw(book, language));
    const days = document.querySelectorAll(
      `section[aria-label="${words.water}"] [role=group] button`,
    );
    expect(days.length).toBe(7);
    expect(days[5]?.getAttribute('aria-label')).toContain('500 ml, ' + words.goalOpen);
    expect(days[6]?.getAttribute('aria-label')).toContain(words.nothing);
    const send = async () => true;
    const card = parseHTML(
      draw(book, language, <HabitRow book={book} habit={habitOf('water')} day={day} send={send} />),
    ).document;
    expect(card.querySelectorAll('[role=group] button').length).toBe(0);
    expect(card.querySelectorAll('input, form').length).toBe(0);
  });
}

test('amounts are written as people say them', () => {
  const [water, sleep, mood] = ['water', 'sleep', 'mood'].map(habitOf);
  if (!water || !sleep || !mood) throw new Error('missing');
  expect(standing(sleep, 0, 'en')).toBe('0 min / 7 h');
  expect(amount(sleep, 450, 'en')).toBe('7 h 30 min');
  expect(amount(sleep, 450, 'vi')).toBe('7 giờ 30 phút');
  expect(standing(water, 1250, 'en')).toBe('1.25 L / 2 L');
  expect(standing(water, 1250, 'vi')).toBe('1,25 L / 2 L');
  expect(standing({ ...sleep, kind: 'count', goal: 1 }, 3, 'en')).toBe('3');
  expect(amount(water, 250, 'en')).toBe('250 ml');
  expect(amount(water, 1999, 'en')).toBe('1.999 L');
  expect(amount(mood, 1, 'en')).toBe(en.mood1);
  expect(standing(mood, 0, 'vi')).toBe(vi.noMood);
});

test('typed time becomes minutes and anything unclear is no number', () => {
  expect(readTyped('time', ['7', ''])).toBe(420);
  expect(readTyped('time', ['', '45'])).toBe(45);
  expect(readTyped('time', typedFrom('time', 450))).toBe(450);
  for (const typed of [['', ''], ['1.5', ''], ['-1', '0'], ['a', '']] as const)
    expect(readTyped('time', typed)).toBeNaN();
  expect(readTyped('count', ['', ''])).toBeNaN();
  expect(readTyped('count', ['12', ''])).toBe(12);
});

test('what is missing from the goal is a preset, and none goes beyond a day', () => {
  expect(presetsFor(habitOf('water'), 250)).toEqual([250, 500, 750, 1750]);
  expect(presetsFor(habitOf('sleep'), 1100)).toEqual([]);
  expect(presetsFor(habitOf('pushups'), 10)).toEqual([5, 10, 15]);
  // One preset alone is no choice.
  expect(presetsFor(habitOf('meals'), 0)).toEqual([1, 2, 3]);
  expect(presetsFor({ ...habitOf('water'), step: 350, goal: 2500 }, 0)).toEqual([350, 700, 1050, 2500]);
  expect(presetsFor(habitOf('sleep'), 1078)).toEqual([]);
});

test('the next habit is the running timer, then the one closest to its goal', () => {
  const book = emptyBook();
  expect(nextOf(book, day)?.id).toBe('water');
  const begun = play(
    book,
    { type: 'add', habit: 'water', day },
    { type: 'add', habit: 'pushups', day },
  );
  expect(nextOf(begun, day)?.id).toBe('pushups');
  expect(nextOf(play(begun, { type: 'start' }), day)?.id).toBe('focus');
  expect(nextOf(play(begun, { type: 'add', habit: 'pushups', day }), day)?.id).toBe('water');
});

test('a month starts on Monday and holds each of its days once', () => {
  for (const [month, length] of [['2026-02', 28], ['2024-02', 29], ['2026-12', 31]] as const) {
    const weeks = weeksOf(month);
    const days = weeks.flat().filter(Boolean);
    expect(days.length).toBe(length);
    expect(new Set(days).size).toBe(length);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    for (const week of weeks)
      week.forEach((date, column) => {
        if (date) expect((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7).toBe(column);
      });
  }
});

test('an archived habit leaves the page, and a day off is not asked for', () => {
  const edit: Action = {
    type: 'edit',
    habit: 'water',
    goal: 2000,
    rest: [new Date(`${day}T12:00:00Z`).getUTCDay()],
  };
  const book = play(emptyBook(), { type: 'archive', habit: 'meals' }, edit);
  expect(nextOf(book, day)?.id).toBe('pushups');
  const html = draw(book, 'en');
  const { document } = parseHTML(html);
  expect(document.querySelector(`section[aria-label="${en.meals}"]`)).toBeNull();
  expect(html).toContain(`${en.archived} (1)`);
  expect(document.querySelector(`section[aria-label="${en.today}"] strong`)?.textContent).toBe('0 / 4');
  expect(document.querySelector(`section[aria-label="${en.water}"]`)?.textContent).toContain(en.dayOff);
  const all = play(
    emptyBook(),
    ...emptyBook().habits.map(({ id }): Action => ({ type: 'archive', habit: id })),
  );
  expect(draw(all, 'vi')).toContain(vi.noHabits);
});

test('an earlier day is shown with the goal it had', () => {
  const past = shiftDay(day, -1);
  const book = play(
    emptyBook(),
    { type: 'set', habit: 'water', day: past, value: 2000 },
    { type: 'edit', habit: 'water', goal: 3000 },
  );
  const water = book.habits.find(({ id }) => id === 'water');
  if (!water) throw new Error('missing');
  const row = (on: string) =>
    draw(book, 'en', <HabitRow book={book} habit={water} day={on} send={async () => true} />);
  expect(row(past)).toContain('2 L / 2 L');
  expect(row(day)).toContain('0 ml / 3 L');
});

test('plants grow with reached days, and Home draws them from the points', () => {
  const book = play(
    emptyBook(),
    ...[1, 2, 3].map((back): Action => ({ type: 'set', habit: 'mood', day: shiftDay(day, -back), value: 1 })),
    { type: 'set', habit: 'water', day, value: 2000 },
  );
  const plants = plantsOf(book, day);
  expect(plants.find(({ id }) => id === 'mood')).toMatchObject({ stage: 2, today: false });
  expect(plants.find(({ id }) => id === 'water')).toMatchObject({ stage: 1, today: true });
  expect(plants.find(({ id }) => id === 'sleep')?.stage).toBe(0);
  for (const xp of [0, 10, 100000]) {
    const { document } = parseHTML(draw(book, 'en', <Garden xp={xp} />));
    expect(document.querySelector('svg')?.getAttribute('aria-label')).toContain(en.garden);
    expect(document.querySelectorAll('ellipse').length).toBeGreaterThan(0);
  }
});

test('a usual name follows the language, and any other name is kept', () => {
  const water = habitOf('water');
  const tea = { ...water, name: 'Tea' };
  expect(nameToKeep(water, en.water)).toBeUndefined();
  expect(nameToKeep(tea, ` ${vi.water} `)).toBeUndefined();
  expect(nameToKeep(tea, 'Tea')).toBe('Tea');
  // Another habit can be called Water without becoming this one.
  expect(nameToKeep({ ...water, id: 'own' }, en.water)).toBe(en.water);
  expect(nameToKeep({ ...water, id: 'own' }, en.sleep)).toBe(en.sleep);
});

test('days say in words whether the goal of that day was reached', () => {
  const [first, second] = [shiftDay(day, -2), shiftDay(day, -1)];
  const old = new Date(now.getTime() - 86400000);
  const begun = play(emptyBook(), { type: 'set', habit: 'water', day: first, value: 2000 });
  const edited = change(begun, { type: 'edit', habit: 'water', goal: 3000 }, old, 'edit');
  const book = play(edited, { type: 'set', habit: 'water', day: second, value: 2000 });
  for (const [language, words] of Object.entries({ en, vi })) {
    const water = `section[aria-label="${words.water}"] [role=group]`;
    const page = parseHTML(draw(book, language)).document.querySelectorAll(`${water} button`);
    expect(page[4]?.getAttribute('aria-label')).toEndWith(`2 L, ${words.goalReached}`);
    expect(page[5]?.getAttribute('aria-label')).toEndWith(`2 L, ${words.goalOpen}`);
    // Home says the same without knowing any earlier goal.
    const home = forHome(book, day, [{ id: 'water', wide: false }]);
    const habit = home.habits[0];
    if (!habit) throw new Error('missing');
    const card = parseHTML(
      draw(home, language, <HabitRow book={home} habit={habit} day={day} send={async () => true} />),
    ).document.querySelectorAll(`${water} .sr-only`);
    expect(card[4]?.textContent).toEndWith(`2 L, ${words.goalReached}`);
    expect(card[5]?.textContent).toEndWith(`2 L, ${words.goalOpen}`);
  }
});

test('an archived habit with a running timer is offered to be saved', () => {
  const archived = play(emptyBook(), { type: 'archive', habit: 'focus' });
  const book = { ...archived, started: now.getTime() - 5 * 60000 };
  expect(nextOf(book, day)?.id).toBe('focus');
  const html = draw(book, 'en');
  expect(html).toContain(en.runningArchived);
  expect(html).toContain(en.stop);
});

test('habits in use come before archived ones when the garden is full', () => {
  const names = Array.from({ length: 8 }, (_, index) => `Own ${index}`);
  const book = names.reduce(
    (all, name, index) => change(all, { type: 'create', name, kind: 'check', goal: 1 }, now, `own-${index}`),
    emptyBook(),
  );
  expect(plantsOf(book, day).length).toBe(12);
  expect(plantsOf(book, day).some(({ id }) => id === 'own-7')).toBe(false);
  const archived = play(book, { type: 'archive', habit: 'water' }, { type: 'archive', habit: 'meals' });
  const ids = plantsOf(archived, day).map(({ id }) => id);
  expect(ids.length).toBe(12);
  expect(ids).toContain('own-7');
  expect(ids).not.toContain('water');
});

test('water has its goal in litres, with a point or a comma', () => {
  expect(litresFrom(2500, 'en')[0]).toBe('2.5');
  expect(litresFrom(2500, 'vi')[0]).toBe('2,5');
  expect(readLitres(['2,5', ''])).toBe(2500);
  expect(readLitres(['1.005', ''])).toBe(1005);
  for (const text of ['', 'x', '-1', '2.5555', '1000', '2.']) expect(readLitres([text, ''])).toBeNaN();
});

test('every habit on the page has a menu with Edit in it, and Home has none', () => {
  const book = play(emptyBook(), { type: 'create', name: 'Read', kind: 'count', goal: 3, step: 2 });
  for (const [language, words] of Object.entries({ en, vi })) {
    const { document } = parseHTML(draw(book, language));
    expect(document.querySelectorAll(`button[aria-label^="${words.more}: "][aria-haspopup=menu]`).length).toBe(7);
    const card = draw(book, language, <HabitRow book={book} habit={habitOf('water')} day={day} send={async () => true} />);
    expect(card).not.toContain(`${words.more}: `);
  }
});

test('a card on Home has no face', () => {
  const book = play(emptyBook(), { type: 'set', habit: 'mood', day, value: 1 });
  const card = draw(book, 'en', <HabitRow book={forHome(book, day, [{ id: 'habits', wide: true }])} habit={habitOf('mood')} day={day} send={async () => true} />);
  expect(card).not.toContain('data-mood');
});

test('each mood has its own colour in light and dark, and its face can be seen on it', () => {
  const css = readFileSync(new URL('../src/ui/routes/habits/pixels/mood.css', import.meta.url), 'utf8');
  const light = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
      .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const theme of [':root', ':root.dark']) {
    const block = css.split(`${theme} {`)[1]?.split('}')[0] ?? '';
    const of = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(block)?.[1] ?? '';
    const all = Array.from({ length: 11 }, (_, mood) => mood);
    expect(new Set(all.map((mood) => of(`mood-${mood}`))).size).toBe(11);
    for (const mood of all) {
      const [a = 0, b = 0] = [light(of(`mood-${mood}`)), light(of(`mood-ink-${mood}`))].sort((x, y) => y - x);
      expect((a + 0.05) / (b + 0.05)).toBeGreaterThanOrEqual(4.5);
      expect(css).toContain(`[data-mood='${mood}']`);
    }
  }
});

test('a habit that nobody can read is shown without a goal or anything to press', () => {
  const broken = (id: string, book: Book) => ({
    ...book,
    habits: book.habits.map((habit) =>
      habit.id === id ? { ...habit, goal: 1, damaged: { kept: habit, plan: 5 } } : habit,
    ),
  });
  const full = play(
    emptyBook(),
    ...emptyBook().habits.map(({ id, goal }): Action => ({ type: 'set', day, habit: id, value: goal })),
  );
  const book = broken('water', full);
  expect(nextOf(broken('water', emptyBook()), day)?.id).toBe('meals');
  expect(nextOf(book, day)).toBeUndefined();
  for (const [language, words] of Object.entries({ en, vi })) {
    const { document } = parseHTML(draw(book, language));
    const row = document.querySelector(`section[aria-label="${words.water}"]`);
    expect(row?.textContent).toContain(words.damaged);
    expect(row?.textContent).toContain('2 L');
    expect(row?.textContent).not.toContain(' / ');
    expect(row?.querySelectorAll('button').length).toBe(0);
    const today = document.querySelector(`section[aria-label="${words.today}"]`);
    expect(today?.querySelector('strong')?.textContent).toBe('5 / 5');
    expect(today?.textContent).toContain(words.allDone);
  }
  // A timer that runs already can still be saved.
  const timed = broken('focus', { ...emptyBook(), started: now.getTime() - 5 * 60000 });
  const row = parseHTML(draw(timed, 'en')).document.querySelector(`section[aria-label="${en.focus}"]`);
  expect(row?.querySelectorAll('button').length).toBe(2);
  expect(row?.textContent).toContain(en.stop);
  const still = parseHTML(draw(broken('focus', emptyBook()), 'en')).document;
  expect(still.querySelector(`section[aria-label="${en.focus}"]`)?.querySelectorAll('button').length).toBe(0);
});
