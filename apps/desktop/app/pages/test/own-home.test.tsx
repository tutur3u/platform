import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { forHome } from '../../src/shared/habit-home';
import { textFor } from '../../src/page/text';
import { USUAL_LOCAL } from '../../src/shared/choices/calls';
import { cards, defaults, type Layout, localWidgets } from '../../src/shared/home-layout';
import type { Note } from '../../src/shared/home-note';
import { emptyBook, localDay } from '../../src/shared/habits';
import type { HomeState } from '../../src/shared/home';
import { en, vi } from '../src/ui/app/texts/own-home';
import { I18nProvider } from '../src/ui/i18n';
import { OwnHomeView } from '../src/ui/routes/own-home';
import { noteText } from '../src/ui/routes/own-home/note-line';
import { belowName } from '../src/ui/routes/own-home/search';
import {
  listed,
  ofAccount,
  titleOf,
  whyNothing,
} from '../src/ui/routes/own-home/widget';
import { showAnswer, showLayout, shownLayout } from '../src/ui/routes/own-home/show-layout';
import {
  agendaFor,
  dueOf,
  greetingAt,
  tasksFor,
  whenOf,
} from '../src/ui/routes/own-home/when';

const NOON = new Date(2026, 11, 26, 12);
const hour = (value: number, day = 26) =>
  new Date(2026, 11, day, value).toISOString();
const part = <Row,>(rows: Row[], total = rows.length) =>
  ({ status: 'known', rows, total, isOld: false }) as const;
const event = (title: string, start = hour(9), end = hour(10)) => ({
  ...{ key: title, title, start, end, colour: 'red' },
});
const task = (name: string, due: string | null = null) => ({
  ...{ key: name, name, due, board: 'Spring', workspace: 'Garden Team' },
  canTick: false,
});
const STATE: HomeState = {
  layoutSession: 'current',
  ...{ person: '', workspace: 'Garden Team', unread: null },
  agenda: part([event('Planting'), event('<img src=x onerror=alert(1)>')]),
  tasks: part([task('Water the beds', hour(9, 24)), task('Buy pots')], 9),
  recent: part([{ key: 'chat', title: 'Seeds', at: hour(8) }]),
};

const layoutKey = ['home-layout', STATE.layoutSession];

function draw(state: HomeState | null, language = 'en', cache?: QueryClient) {
  const client = cache ?? new QueryClient();
  if (!cache) {
    client.setQueryData(['private-home-cards', localDay(new Date()), STATE.layoutSession], { book: emptyBook(), revision: '1' });
    client.setQueryData(layoutKey, { layout: defaults(), revision: '1' });
  }
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <OwnHomeView state={state} now={NOON} />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}

test('shows the day, the workspace and the way to web Home', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw(STATE, language);
    for (const text of [
      words['ownHome.afternoon'],
      words['ownHome.website'],
      words['ownHome.today'],
      words['ownHome.recent'],
      words['ownHome.tasks'],
      words['ownHome.mira'],
      ...['Garden Team', 'Planting', 'Seeds', 'Water the beds', 'Buy pots'],
    ])
      expect(html).toContain(text);
    // A title is text, whatever somebody wrote into it.
    expect(html).not.toContain('<img');
    expect(html).toContain('logo-calendar-');
    expect(html).toContain('logo-tasks-');
  }
});

test('without anybody to show it to, only the way on is there', () => {
  const html = draw(null);
  expect(html).toContain(en['ownHome.website']);
  expect(html).not.toContain(en['ownHome.today']);
  expect(html).not.toContain(en['ownHome.mira']);
  expect(html.match(/<button /g)).toHaveLength(1);
});

test('says plainly that there is nothing, or that it did not come', () => {
  const agenda = (next: HomeState['agenda']) =>
    draw({ ...STATE, agenda: next });
  expect(agenda(part([]))).toContain(en['ownHome.free']);
  expect(agenda({ status: 'denied' })).toContain('see the calendar of this');
  expect(agenda({ status: 'failed' })).toContain('be loaded');
  const loading = agenda({ status: 'loading' });
  expect(loading).not.toContain(en['ownHome.free']);
  expect(agenda({ ...part([event('Old')]), isOld: true })).toContain(
    en['ownHome.old']
  );
  const many = Array.from({ length: 11 }, (_, index) => event(`E${index}`));
  expect(agenda(part(many.slice(0, 8), 11))).toContain('3 more in Calendar');
  const earlier = agenda(part(many));
  expect(earlier).toContain('Earlier today (11)');
  expect(earlier).toContain('E10');
  expect(earlier).not.toContain('more in Calendar');
});

test('the meeting now and the next one stay ahead of long lists', () => {
  const allDay = event('Away', hour(0), hour(0, 27));
  const done = event('Ended at noon', hour(8), hour(12));
  const live = event('Started at noon', hour(12), hour(13));
  const next = event('Next call', hour(13), hour(14));
  const later = Array.from({ length: 6 }, (_, i) =>
    event(`Later ${i}`, hour(14 + i), hour(15 + i))
  );
  const rows = [allDay, done, live, next, ...later];
  const agenda = agendaFor(rows, NOON);
  expect(agenda.current).toEqual([live]);
  expect(agenda.next).toBe(next);
  expect(agenda.earlier).toEqual([done]);
  expect(agenda.first.slice(0, 2)).toEqual([live, next]);
  expect([...agenda.first, ...agenda.more]).toEqual([
    live,
    next,
    ...later,
    allDay,
  ]);
  const html = draw({ ...STATE, agenda: part(rows) });
  expect(html).toContain('More today (5)');
  expect(html).toContain('Earlier today (1)');
  expect(html.indexOf('Next call')).toBeLessThan(html.indexOf('<details'));
});

test('the short list does not claim to know every overdue task', () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({
    ...task('', hour(8, 22)),
    key: `item-${i}`,
  }));
  const state = { ...STATE, tasks: part(rows, 949) };
  const html = draw(state);
  expect(html).toContain('949 open');
  expect(html).toContain('Overdue in this list (7)');
  expect(html).toContain('942 more in Tasks');
  expect(html).toContain(en['ownHome.openTasks']);
  expect(html).not.toContain(en['ownHome.noTasks']);
  expect(html).not.toContain('<details open');
  expect(html.match(/No title/g)).toHaveLength(7);
  const other = draw(state, 'vi');
  expect(other).toContain('Quá hạn trong danh sách này (7)');
  expect(other).toContain(vi['ownHome.openTasks']);
  expect(other.match(/Chưa có tiêu đề/g)).toHaveLength(7);
});

test('deadlines are exact and rows without keys stay inert', () => {
  const late = task('Old', hour(11));
  const due = task('At noon', hour(12));
  const none = { ...task('No date'), key: null };
  const rows = [late, due, none];
  expect(tasksFor(rows, NOON)).toEqual({ open: [due, none], overdue: [late] });
  const html = draw({ ...STATE, tasks: part(rows) });
  expect(html).toContain('Overdue (1)');
  expect(html.indexOf('Overdue (1)')).toBeLessThan(html.indexOf('At noon'));
  expect(html).toContain('text-dynamic-red');
  expect(html).not.toContain('<details open');
  expect(html).toContain('No date');
  const buttons = html.match(/<button\b[^>]*>.*?<\/button>/gs) ?? [];
  expect(buttons.some((button) => button.includes('No date'))).toBe(false);
  expect(buttons.some((button) => button.includes('At noon'))).toBe(true);
});

test('says what the tasks are, or why they are not there', () => {
  const tasks = (next: HomeState['tasks']) => draw({ ...STATE, tasks: next });
  const usual = draw(STATE);
  expect(usual).toContain('Late: 24 Dec');
  expect(usual).toContain('7 more in Tasks');
  expect(usual).not.toContain('Garden Team · Spring');
  const other = { ...task('Far'), workspace: 'Shop' };
  expect(tasks(part([other]))).toContain('Shop · Spring');
  expect(tasks(part([]))).toContain(en['ownHome.noTasks']);
  expect(tasks({ status: 'loading' })).not.toContain(en['ownHome.noTasks']);
  expect(tasks({ status: 'elsewhere' })).toContain('in Tasks.');
  expect(tasks({ status: 'denied' })).toContain('see the tasks of this');
  expect(tasks({ status: 'failed' })).toContain('Your tasks couldn');
  expect(tasks({ ...part([task('Old')]), isOld: true })).toContain(
    en['ownHome.old']
  );
});

test('names the day a task is due', () => {
  const due = (at: string) => dueOf(at, NOON, 'en');
  expect(due(hour(9))).toEqual({ isLate: true, day: null });
  expect(due(hour(18))).toEqual({ isLate: false, day: null });
  expect(due(hour(9, 28)).isLate).toBe(false);
});

test('Home reserves space for rows only while loading', () => {
  const waiting = { status: 'loading' } as const;
  const loading = { agenda: waiting, tasks: waiting, recent: waiting };
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw({ ...STATE, ...loading }, language);
    expect(html).toContain(words['ownHome.recent']);
    expect(html).toContain(words['ownHome.website']);
    expect(html.split(words['ownHome.loading'])).toHaveLength(4);
    // The line of the search is there as well, and says nothing yet.
    expect(html.match(/role="status"/g)).toHaveLength(4);
    expect(html.match(/data-slot="skeleton"/g)).toHaveLength(19);
    expect(html).not.toContain(words['ownHome.noTasks']);
    expect(html).not.toContain(words['ownHome.free']);
  }
  const empty = draw({
    ...STATE,
    agenda: part([]),
    tasks: part([]),
    recent: part([]),
  });
  expect(empty).not.toContain(en['ownHome.recent']);
  expect(empty).not.toContain('data-slot="skeleton"');
  expect(empty).toContain(en['ownHome.free']);
  expect(empty).toContain(en['ownHome.noTasks']);
  const partial = draw({ ...STATE, agenda: waiting, recent: part([]) });
  expect(partial.match(/role="status"/g)).toHaveLength(2);
  expect(partial).toContain('Buy pots');
  expect(partial).not.toContain(en['ownHome.recent']);
  expect(draw(STATE)).not.toContain('data-slot="skeleton"');
});

test('what did not come keeps its title and can be asked for again', () => {
  const failed = { status: 'failed' } as const;
  const count = (state: HomeState, words = en) =>
    draw(state).split(words['ownHome.again']).length - 1;
  expect(count(STATE)).toBe(0);
  for (const name of ['agenda', 'tasks', 'recent'] as const)
    expect(count({ ...STATE, [name]: failed })).toBe(1);
  // Asking again helps nobody who may not see it.
  expect(count({ ...STATE, agenda: { status: 'denied' } })).toBe(0);
  const html = draw({ ...STATE, recent: failed });
  expect(html).toContain(en['ownHome.recent']);
  expect(html).toContain(en['ownHome.chatsNotLoaded']);
});

test('an account has a search, a plain button for tasks and a line about habits', () => {
  for (const [language, words] of [['en', en], ['vi', vi]] as const) {
    const [mine, theirs] = [draw(MINE, language), draw(STATE, language)];
    expect(theirs).toContain(words['ownHome.find']);
    expect(theirs).not.toMatch(/readonly/i);
    // Only what takes text looks like a field.
    expect(theirs).not.toContain('data-add-task');
    expect(mine).toContain('data-add-task');
    expect(theirs).toContain(words['ownHome.habitsNotSynced']);
    expect(mine).not.toContain(words['ownHome.habitsNotSynced']);
  }
});

test('recent titles keep only the newest local day and one Mira action', () => {
  const rows = [
    { key: 'old', title: 'Bánh mì', at: hour(8, 21) },
    { key: 'empty', title: '  ', at: hour(10) },
    { key: 'fourth', title: 'Oats', at: hour(8, 23) },
    { key: 'third', title: 'Bread', at: hour(8, 24) },
    { key: 'latest', title: '  Bánh mì  ', at: hour(0, 26) },
    { key: 'second', title: 'Rye', at: hour(23, 25) },
  ];
  const html = draw({ ...STATE, recent: part(rows) });
  expect(html.match(/Open Mira/g)).toHaveLength(1);
  const recent = html.split(en['ownHome.recent'])[1]?.split('</section>')[0];
  expect(recent?.match(/<time /g)).toHaveLength(3);
  expect(recent?.match(/Bánh mì/g)).toHaveLength(1);
  expect(recent).toContain('>Bánh mì<');
  expect(recent).toContain(hour(0, 26));
  expect(recent).not.toContain(hour(8, 21));
  expect(recent).not.toContain('Oats');
  expect(recent).not.toContain('<a ');
  expect(recent).not.toContain('<button');
  const text = recent
    ?.replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  expect(text).toBe('Bánh mì 26 Dec Rye 25 Dec Bread 24 Dec');
  expect(rows[0]?.key).toBe('old');
});

test('an untitled-only preview disappears without losing Mira', () => {
  const rows = ['', '  ', '\t'].map((title) => ({
    key: null,
    title,
    at: hour(8),
  }));
  const html = draw({ ...STATE, recent: part(rows) }, 'vi');
  expect(html).not.toContain(vi['ownHome.recent']);
  expect(html).not.toContain(vi['ownHome.chatsNotLoaded']);
  expect(html).toContain(vi['ownHome.mira']);
});

test('names the time as seen from this day', () => {
  const when = (start: string, end: string) =>
    whenOf({ start, end }, NOON, 'en');
  expect(when(hour(9), hour(10))).toEqual({ from: '09:00', to: '10:00' });
  expect(when(hour(0), hour(0, 27))).toEqual({ all: true });
  expect(when(hour(9, 24), hour(9, 28))).toEqual({ all: true });
  expect(when(hour(22, 25), hour(3))).toEqual({ until: '03:00' });
});

test('greets by the hour', () => {
  const at = (value: number) => greetingAt(new Date(2026, 11, 26, value));
  expect([4, 11, 12, 17, 18, 3].map(at)).toEqual([
    ...(['ownHome.morning', 'ownHome.morning'] as const),
    ...(['ownHome.afternoon', 'ownHome.afternoon'] as const),
    ...(['ownHome.evening', 'ownHome.evening'] as const),
  ]);
});

test('Home never falls back to removed cards during a delayed or failed layout read', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false } },
  });
  const hidden = () => {
    const html = draw(STATE, 'en', client);
    for (const text of ['Planting', 'Water the beds', 'Seeds']) {
      expect(html).not.toContain(text);
    }
    return html;
  };
  hidden();
  await client.prefetchQuery({
    queryKey: layoutKey,
    retry: false,
    queryFn: async () => { throw new Error('Unavailable'); },
  });
  expect(hidden()).toContain('Try again');
  client.setQueryData(layoutKey, { layout: [], revision: '2' });
  expect(hidden()).toContain('Edit Home');
  client.clear();
});

test('workspace layout is independent of a delayed Habits read and an earlier workspace cache', () => {
  const client = new QueryClient();
  const state = { ...STATE, layoutSession: 'now' };
  client.setQueryData(['home-layout', 'before'], { revision: 'A', layout: [{ id: 'tasks', wide: true }] });
  expect(draw(state, 'en', client)).not.toContain('Water the beds');
  client.setQueryData(['home-layout', 'now'], { revision: 'B', layout: [{ id: 'calendar', wide: true }] });
  const html = draw(state, 'en', client);
  expect(html).toContain('Planting');
  expect(html).not.toContain('Water the beds');
  expect(html).not.toContain('Seeds');
  client.clear();
});

test('a new Water or Focus card shows its log without opening Home again', async () => {
  const day = localDay(new Date());
  const water = { id: 'water', wide: false } as const;
  const focus = { id: 'focus', wide: false } as const;
  const book = {
    ...emptyBook(),
    entries: [['water', 750], ['focus', 20]].map(([habit, value]) => ({
      ...{ id: String(habit), habit: String(habit), day, value: Number(value) },
      ...{ occurred_at: `${day}T08:00:00.000Z`, operation: 'add' as const },
    })),
  };
  // Without the card Habits, which shows both by itself.
  const others = defaults().filter(({ id }) => id !== 'habits');
  let saved: Layout = others;
  const client = new QueryClient();
  // What the open Home watches. The app answers with the cards it has saved.
  const cards = new QueryObserver(client, {
    queryKey: ['private-home-cards', day, STATE.layoutSession],
    queryFn: async () => ({ book: forHome(book, day, saved), revision: '1' }),
    staleTime: Infinity,
  });
  const stop = cards.subscribe(() => {});
  await cards.refetch();
  const show = (layout: Layout, revision: string) => {
    saved = layout;
    return showLayout(client, STATE.layoutSession, { layout, revision });
  };
  // Drawing asks through the window, which is missing here, so it gets a client of its own.
  const look = () => {
    const shown = new QueryClient();
    for (const { queryKey, state } of client.getQueryCache().getAll())
      if (state.status === 'success') shown.setQueryData(queryKey, state.data);
    const html = draw(STATE, 'en', shown);
    shown.clear();
    return html;
  };
  await show(saved, '1');
  expect(look()).not.toContain('750 ml');
  await show([...others, water], '2');
  const one = look();
  expect(one).toContain('750 ml');
  expect(one).not.toContain('20 min');
  await show([...others, water, focus], '3');
  expect(look()).toContain('20 min');
  await show([...others, focus], '4');
  expect(cards.getCurrentResult().data?.book.entries.map(({ habit }) => habit)).toEqual(['focus']);
  stop();
  client.clear();
});

test('an answer that comes late never empties a new card', async () => {
  const day = localDay(new Date());
  const session = STATE.layoutSession;
  const key = ['private-home-cards', day, session];
  const water = { id: 'water', wide: false } as const;
  const focus = { id: 'focus', wide: false } as const;
  let revision = 'R0';
  const answer = (...layout: Layout) => ({ book: forHome(emptyBook(), day, layout), revision });
  type Answer = ReturnType<typeof answer>;
  const client = new QueryClient();
  // Each question of the page, answered here by hand.
  const asked: ((answer: Answer | Promise<Answer>) => void)[] = [];
  const cards = new QueryObserver<Answer>(client, {
    queryKey: key,
    queryFn: () => new Promise<Answer>((resolve) => { asked.push(resolve); }),
    staleTime: Infinity,
    retry: false,
  });
  const stop = cards.subscribe(() => {});
  const rest = () => new Promise((resolve) => setTimeout(resolve, 5));
  const reply = async (question: number, ...layout: Layout) => {
    expect(asked.length).toBeGreaterThanOrEqual(question);
    asked[question - 1]?.(answer(...layout));
    await rest();
  };
  const seen = () => cards.getCurrentResult().data?.book.habits.map(({ id }) => id).sort();
  const save = async (revision: string, ...layout: Layout) => {
    void showLayout(client, session, { layout, revision });
    await rest();
  };
  let isHere = true;
  let logs = 0;
  /** A log that the app has saved. It is over once the page may offer the next one. */
  const log = async (before: unknown, ...layout: Layout) => {
    const now = { isOver: false };
    const sent = revision;
    revision = `R${++logs}`;
    void showAnswer(client, key, answer(...layout), { session, before, sent, isCurrent: () => isHere })
      .then(() => { now.isOver = true; });
    await rest();
    return now;
  };
  const shown = () => cards.getCurrentResult().data?.revision;
  // The first read is still under way when Water is added.
  await rest();
  expect(asked).toHaveLength(1);
  await save('1', water);
  expect(asked).toHaveLength(2);
  await reply(1);
  await reply(2, water);
  expect(seen()).toEqual(['water']);
  // A log of Water is under way when Focus is added, and its answer comes first.
  let before = shownLayout(client, session);
  await save('2', water, focus);
  expect(asked).toHaveLength(3);
  let next = await log(before, water);
  // The question that the new layout brought is still open, and it serves for both.
  expect(asked).toHaveLength(3);
  expect(next.isOver).toBe(false);
  await reply(3, water, focus);
  expect(next.isOver).toBe(true);
  expect(seen()).toEqual(['focus', 'water']);
  // The other way round: Focus is taken away and added again, and the log comes last.
  await save('3', water);
  await reply(4, water);
  before = shownLayout(client, session);
  await save('4', water, focus);
  await reply(5, water, focus);
  expect(seen()).toEqual(['focus', 'water']);
  next = await log(before, water);
  expect(asked).toHaveLength(6);
  // Focus does not disappear while the cards are asked for again.
  expect(seen()).toEqual(['focus', 'water']);
  // Another layout takes the place of that question. The next log still waits for the new revision.
  await save('5', focus, water);
  expect(asked.length).toBeGreaterThan(6);
  await reply(6, water, focus);
  expect([next.isOver, shown()]).toEqual([false, 'R1']);
  await reply(asked.length, focus, water);
  expect([next.isOver, shown()]).toEqual([true, 'R2']);
  // Cards that do not come end the wait too, and so does a page that is gone.
  before = shownLayout(client, session);
  await save('6', water);
  await reply(asked.length, water);
  next = await log(before, water);
  asked.at(-1)?.(Promise.reject(new Error('Unavailable')));
  await rest();
  expect([next.isOver, cards.getCurrentResult().isError]).toEqual([true, true]);
  void cards.refetch();
  await rest();
  await reply(asked.length, water);
  before = shownLayout(client, session);
  await save('7', water, focus);
  await reply(asked.length, water, focus);
  next = await log(before, water);
  const questions = asked.length;
  isHere = false;
  await client.cancelQueries({ queryKey: key });
  await rest();
  expect([next.isOver, asked.length]).toEqual([true, questions]);
  // Without a new layout, a log is shown as it is and nothing more is asked.
  next = await log(shownLayout(client, session), water, focus);
  expect([next.isOver, shown(), asked.length]).toEqual([true, revision, questions]);
  stop();
  client.clear();
});

const MINE: HomeState = {
  ...STATE,
  workspace: '',
  recent: { status: 'elsewhere' },
  tasks: part([
    {
      ...task('Water the beds', hour(9, 24)),
      ...{ board: 'Garden', workspace: '', canTick: true },
      ...{ priority: 'critical', partOf: 'Spring', subtasks: { done: 2, all: 5 } },
    },
  ]),
  here: {
    ...{ signedIn: false, hasChat: false, note: { is: 'first' } },
    choices: { ...USUAL_LOCAL, 'calendar.hours': '12' },
    lists: [{ id: 'garden', name: 'Garden', status: 'active' }],
  },
};
/** The page with every widget on it. */
const drawAll = (state: HomeState, language = 'en') => {
  const client = new QueryClient();
  const day = localDay(new Date());
  client.setQueryData(['private-home-cards', day, STATE.layoutSession], { book: emptyBook(), revision: '1' });
  const layout = cards.map((id) => ({ id, wide: false }));
  client.setQueryData(layoutKey, { layout, revision: '1' });
  const html = draw(state, language, client);
  client.clear();
  return html;
};
const tiles = (html: string) => [...html.matchAll(/data-widget="([^"]+)"/g)].map(([, id]) => id);

test('Home of this Mac and of an account have the same parts in the same places', () => {
  for (const [language, words] of [['en', en], ['vi', vi]] as const) {
    const [mine, theirs] = [drawAll(MINE, language), drawAll(STATE, language)];
    expect(tiles(mine)).toEqual([...cards]);
    expect(tiles(theirs)).toEqual([...cards]);
    for (const html of [mine, theirs])
      for (const text of [
        words['ownHome.today'],
        words['ownHome.tasks'],
        words['ownHome.recent'],
        ...localWidgets.map((id) => titleOf(id, language)),
        textFor(language).addTask,
      ])
        expect(html).toContain(text);
    expect(mine).toContain(words['ownHome.here']);
    expect(theirs).not.toContain(words['ownHome.here']);
    expect(mine).toContain(textFor(language).find);
    expect(theirs).toContain(words['ownHome.find']);
  }
});

test('a task of this Mac can be ticked, and says what belongs to it', () => {
  const html = draw(MINE);
  expect(html).toContain('role="checkbox"');
  expect(html).toContain('aria-label="Done: Water the beds"');
  expect(html).toContain('Urgent');
  expect(html).toContain('Part of “Spring”');
  expect(html).toContain('2 of 5');
  const other = draw(MINE, 'vi');
  expect(other).toContain('Thuộc “Spring”');
  expect(other).toContain('2/5');
  // Nobody ticks a task of an account from here.
  expect(draw(STATE)).not.toContain('role="checkbox"');
  const plain = draw({ ...MINE, tasks: part([task('Plain')]) });
  expect(plain).not.toContain('Part of');
});

test('a subtask that was found says what it belongs to, before the text that matches', () => {
  const line = 'Ask about seats';
  expect(belowName({ line, partOf: 'Trip' }, 'en')).toBe(
    'Part of “Trip” · Ask about seats'
  );
  expect(belowName({ line: '', partOf: 'Trip' }, 'vi')).toBe('Thuộc “Trip”');
  expect(belowName({ line }, 'en')).toBe(line);
  expect(belowName({ line: '' }, 'en')).toBe('');
});

test('without an account, nothing leads to what is not there', () => {
  const html = draw(MINE);
  expect(html).not.toContain(en['ownHome.mira']);
  expect(html).not.toContain(en['ownHome.website']);
  expect(html).toContain('Sign in');
  expect(html).toContain(en['ownHome.chatsElsewhere']);
  // The times are written as this Mac was told to.
  expect(html).toContain('9:00 AM');
  const here = { ...MINE.here!, signedIn: true, hasChat: true, note: null };
  const signedIn = draw({ ...MINE, here });
  expect(signedIn).toContain(en['ownHome.mira']);
  expect(signedIn).toContain(en['ownHome.website']);
  expect(signedIn).not.toContain('data-note');
  // Nothing of that stays for the account.
  expect(draw(STATE)).not.toContain('9:00 AM');
});

test('what could not be read is said, with nothing that looks like zero', () => {
  const failed = { status: 'failed' } as const;
  const html = draw({ ...MINE, agenda: failed, tasks: failed });
  expect(html).toContain(en['ownHome.notLoaded']);
  expect(html).toContain(en['ownHome.tasksNotLoaded']);
  expect(html).not.toContain(en['ownHome.free']);
  expect(html).not.toContain(en['ownHome.noTasks']);
});

test('each line about this Mac has its own words in both languages', () => {
  const notes: Note[] = [
    ...(['first', 'here', 'stays', 'never', 'nearly-full', 'copy-failed'] as const).map((is) => ({ is })),
    { is: 'old', days: 40 },
    { is: 'older', changed: Date.parse(hour(9, 1)) },
    { is: 'imported', added: 3, copied: 0, broughtBack: 2, trash: 1 },
  ];
  for (const language of ['en', 'vi'] as const) {
    const texts = notes.map((note) => noteText(note, textFor(language), language, NOON));
    expect(new Set(texts).size).toBe(notes.length);
    for (const text of texts) expect(text).not.toMatch(/undefined|NaN/);
  }
  expect(noteText(notes.at(-1)!, textFor('en'), 'en', NOON)).toBe(
    '*5 entries imported:* 3 new, 2 brought back. 1 of the new ones is in the trash.'
  );
});

test('a widget of an account draws only what is all there', () => {
  const at = (day: number) => ({ at: hour(9, day) });
  const failed = { status: 'failed' } as const;
  const all: HomeState = {
    ...STATE,
    finished: part([at(25), at(26)]),
    week: part([event('Now', hour(9)), event('Later', hour(9, 28))]),
    dues: [hour(18)],
  };
  for (const id of localWidgets) {
    expect(whyNothing(all, id)).toBeNull();
    expect(whyNothing(MINE, id)).toBeNull();
  }
  // Before the first answer, and never as a zero.
  expect(whyNothing(STATE, 'tasks-week')).toBe('ownHome.loading');
  expect(whyNothing(STATE, 'week-ahead')).toBe('ownHome.loading');
  expect(whyNothing({ ...all, finished: failed }, 'tasks-map')).toBe('ownHome.tasksNotLoaded');
  expect(whyNothing({ ...all, tasks: failed }, 'tasks-today')).toBe('ownHome.tasksNotLoaded');
  expect(whyNothing({ ...all, week: failed }, 'week-ahead')).toBe('ownHome.eventsNotLoaded');
  // Some did not come, so any number could be wrong.
  for (const id of ['tasks-today', 'tasks-week', 'tasks-map'] as const)
    expect(whyNothing({ ...all, finished: part([at(26)], 900) }, id)).toBe('many');
  expect(whyNothing({ ...all, week: part([event('Now')], 300) }, 'week-ahead')).toBe('many');
  // Today comes from the answer that is newer, and only once.
  const names = (state: HomeState) =>
    ofAccount(state, 'events', undefined, NOON)?.map((one) => 'title' in one && one.title);
  expect(names({ ...all, agenda: part([event('Moved')]) })).toEqual(['Moved', 'Later']);
  expect(names({ ...all, agenda: failed })).toEqual(['Now', 'Later']);
  expect(names({ ...STATE, agenda: failed })).toBeUndefined();
  expect(ofAccount(all, 'tasks', 'open')).toEqual([
    { end: Date.parse(hour(18)), completed: null },
  ] as never);
  expect(ofAccount(all, 'tasks', 'done')).toHaveLength(2);
  expect(ofAccount(STATE, 'tasks', 'done')).toBeNull();
});

test('an event of an account is drawn like one of this Mac', () => {
  const timed = listed(event('Call', hour(9), hour(10)), 0);
  expect([timed.start, timed.end, timed.first]).toEqual([
    Date.parse(hour(9)), Date.parse(hour(10)), null,
  ]);
  const whole = listed(event('Away', hour(0), hour(0, 28)), 1);
  expect([whole.first, whole.last, whole.start]).toEqual(['2026-12-26', '2026-12-27', null]);
  expect(listed({ ...event('A'), key: null }, 3).id).toBe('3');
});
