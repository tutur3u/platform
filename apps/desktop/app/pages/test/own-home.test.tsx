import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { defaults } from '../../src/shared/home-layout';
import { emptyBook, localDay } from '../../src/shared/habits';
import type { HomeState } from '../../src/shared/home';
import { en, vi } from '../src/ui/app/texts/own-home';
import { I18nProvider } from '../src/ui/i18n';
import { OwnHomeView } from '../src/ui/routes/own-home';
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
    expect(html.match(/role="status"/g)).toHaveLength(3);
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
  expect(partial.match(/role="status"/g)).toHaveLength(1);
  expect(partial).toContain('Buy pots');
  expect(partial).not.toContain(en['ownHome.recent']);
  expect(draw(STATE)).not.toContain('data-slot="skeleton"');
});

test('a chat list that did not come leaves no empty heading', () => {
  const html = draw({ ...STATE, recent: { status: 'failed' } });
  expect(html).not.toContain(en['ownHome.recent']);
  expect(html).toContain(en['ownHome.chatsNotLoaded']);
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
