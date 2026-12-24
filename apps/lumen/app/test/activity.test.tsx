import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { openApp } from '../src/app';
import { RelationshipStore } from '../src/db/relationships';
import { EVENT_GROUPS } from '../src/mind/event-groups';
import { timelineRows } from '../src/mind/model-steps';
import { type EventKind, EVENTS, MAILS_NOW, type MindEvent } from '../src/mind/types';
import { parseActivity } from '../src/ui/routes/explorer/search';
import { dispatch } from '../src/server/router';
import { browserPage } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// A dialog needs these two of its page.
const own = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const values = { CustomEvent: (page as unknown as { CustomEvent: unknown }).CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterAll(() => { for (const [name, found] of own) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });
const MINUTE = 60_000;
/** Noon, so that nothing here falls on two days. */
const NOON = new Date(2026, 10, 3, 12).getTime();

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); });

/** Rows as earlier versions saved them. */
const event = (kind: EventKind, minute: number, count = 1, detail: string | null = null) =>
  app.db.query('INSERT INTO mind_events (ts, kind, count, detail) VALUES (?, ?, ?, ?)').run(NOON + minute * MINUTE, kind, count, detail);
const request = (minute: number, nanos: number | null, model = 'm', before = 40) =>
  app.db.query("INSERT INTO ai_usage (ts, operation, provider, model, cost_nanos) VALUES (?, 'process', 'google', ?, ?)").run(NOON + minute * MINUTE - before, model, nanos);
const read = async (query: string) => (await dispatch(app.routes, new Request(`http://localhost/api/mind/timeline?${query}`)) as { events: MindEvent[] }).events;
const rows = (events: MindEvent[]) => timelineRows(events).map((steps) => [steps[0]!.kind, steps.length]);

test('steps of one kind that follow closely are one row, and everything else keeps its own', async () => {
  event('understood', -60, 5);
  for (let minute = 0; minute < 18; minute += 1) {
    event('understood', minute, 24);
    event('suggested', minute, 30);
    if (minute === 7) for (const kind of ['error', 'linked', 'linked', 'advised', 'advised'] as const) event(kind, minute);
  }
  const events = await read('whole=1&limit=200');
  expect(rows(events)).toEqual([['suggested', 18], ['understood', 18], ['advised', 1], ['advised', 1], ['linked', 1], ['error', 1], ['understood', 1]]);
  // Every entry is in exactly one row.
  expect(timelineRows(events).flat().map(({ id }) => id).sort((a, b) => a - b)).toEqual(events.map(({ id }) => id).sort((a, b) => a - b));
  // Only the older one of the two links is not there: they are one row.
  expect(events).toHaveLength(42 - 1);
  // Two at the usual pace stay two.
  expect(timelineRows([{ id: 2, ts: 20 * MINUTE, kind: 'understood' as const }, { id: 1, ts: 0, kind: 'understood' as const }])).toHaveLength(2);
});

test('a page does not end in the middle of a row, and nothing is left out or comes twice', async () => {
  for (let minute = -300; minute < -100; minute += 4) event('captured', minute);
  for (let minute = 0; minute < 100; minute += 1) event('understood', minute, 2);
  const first = await read('whole=1&limit=60');
  expect(first).toHaveLength(100);
  const next = await read(`whole=1&limit=60&before=${first.at(-1)!.id}`);
  expect(next.map(({ kind }) => kind)).toEqual(Array(50).fill('captured'));
  // Whoever asks as before gets what they ask for.
  expect(await read('limit=60')).toHaveLength(60);
});

test('a step has the cost of its request only when exactly one can be meant', async () => {
  request(0, 21_000_000); event('understood', 0, 24, 'm');
  request(1, null); event('understood', 1, 24, 'm');
  request(2, 5_000_000); request(2, 6_000_000); event('understood', 2, 24, 'm');
  request(3, 7_000_000, 'other'); event('understood', 3, 24, 'm');
  request(4, 8_000_000, 'm', 3_000); event('understood', 4, 24, 'm');
  expect((await read('whole=1')).map(({ costUsd }) => costUsd)).toEqual([undefined, undefined, undefined, null, 0.021]);
});

test('the row says how much was read and when, and opens to its steps, in both languages', async () => {
  event('added', -1, 15, `${MAILS_NOW}12`);
  request(0, 21_000_000);
  event('understood', 0, 24, 'gemini-large');
  app.db.query("UPDATE ai_usage SET model = 'gemini-large'").run();
  event('understood', 1, 1_000, 'gemini-large');
  event('error', 2, 1, 'provider_unreachable');
  const events = await read('whole=1');
  const { I18nProvider, useI18n } = await import('../src/ui/i18n');
  const { MindTimeline } = await import('../src/ui/components/mind-timeline');
  for (const [language, closed, button, opened] of [
    ['en', 'Big picture updated1,024 records readShow 2 steps', 'Hide', ['1,000 records read · Gemini Large', '24 records read · Gemini Large · $0.021']],
    ['vi', 'Đã cập nhật bức tranh toàn cảnhđã đọc 1.024 bản ghiXem 2 bước', 'Ẩn', ['đã đọc 1.000 bản ghi · Gemini Large', 'đã đọc 24 bản ghi · Gemini Large · 0,021 $']],
  ] as const) {
    function Shown() {
      const { setLanguage, language: now } = useI18n();
      if (now !== language) queueMicrotask(() => setLanguage(language));
      return <MindTimeline events={events} />;
    }
    const router = createRouter({ routeTree: createRootRoute({ component: Shown }), history: createMemoryHistory(), origin: 'http://localhost' });
    await router.load();
    const place = page.document.createElement('div');
    page.document.body.append(place);
    const root = createRoot(place as unknown as Element);
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>));
    const [error, group, read] = [...place.querySelectorAll('li')];
    expect(error!.textContent).toContain(language === 'en' ? 'Something went wrong' : 'Đã xảy ra lỗi');
    expect(group!.textContent).toContain(closed);
    expect(read!.textContent).toContain(language === 'en' ? 'Read 15 new filesLumen reads emails now: 12 here' : 'Đã đọc 15 tệp mớiLumen nay đọc được email: 12 thư ở đây');
    expect([...group!.querySelectorAll('time')].map((time) => time.getAttribute('dateTime'))).toEqual([NOON, NOON + MINUTE].map((ts) => new Date(ts).toISOString()));
    const toggle = group!.querySelector('button')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { toggle.dispatchEvent(new page.Event('click', { bubbles: true })); });
    expect(toggle.textContent).toBe(button);
    expect([...group!.querySelectorAll('ol li')].map((step) => step.textContent?.replace(/^\S+( [AP]M)? · /, '').replace(/\s/g, ' '))).toEqual(opened.map((text) => text.replace(/\s/g, ' ')));
    await act(async () => { root.unmount(); place.remove(); });
  }
});

/** Two notes with a link between them, and the entry of the run that made it. */
function link(run: string | null, minute: number, a: string, b: string) {
  const [first, second] = app.store.createRecords('default-notes', [{ title: a }, { title: b }]).map(({ id }) => id) as [string, string];
  const { relationship } = new RelationshipStore(app.db, app.store.links).create({ sourceId: first, targetId: second, label: 'is part of', origin: 'suggestion', originRef: 'test' });
  app.db.query("INSERT INTO mind_events (ts, kind, source_id, record_id, other_id, relationship_id, detail) VALUES (?, 'linked', ?, ?, ?, ?, 'is part of')").run(NOON + minute * MINUTE, run, first, second, relationship.id);
  return relationship.id;
}
const active = () => (app.db.query("SELECT count(*) AS n FROM record_relationships WHERE status = 'active'").get() as { n: number }).n;

test('the links of a run are one entry with all of them, on one page only, and each filter shows its own kinds', async () => {
  link(null, -200, 'Old crane', 'Old harbour');
  for (let at = 0; at < 3; at += 1) link('run-a', at, `Crane ${at}`, `Harbour ${at}`);
  event('error', 4, 1, 'provider_unreachable');
  link('run-b', 5, 'Ferry', 'Tides');
  link('run-a', 6, 'Late', 'Later');
  event('captured', 7);
  const made = (events: MindEvent[]) => events.map(({ kind, links }) => links ? [links.run.slice(0, 4), links.total, links.undoable] : kind);
  expect(made(await read('whole=1'))).toEqual(['captured', ['run-', 4, 4], ['run-', 1, 1], 'error', ['day-', 1, 1]]);
  expect(made(await read('whole=1&show=links'))).toEqual([['run-', 4, 4], ['run-', 1, 1], ['day-', 1, 1]]);
  expect(made(await read('whole=1&show=errors'))).toEqual(['error']);
  expect(made(await read('whole=1&show=me'))).toEqual(['captured']);
  // A run is not there again on the next page, though most of its links are older.
  const first = await read('whole=1&limit=2');
  expect(made(await read(`whole=1&limit=9&before=${first.at(-1)!.id}`))).toEqual([['run-', 1, 1], 'error', ['day-', 1, 1]]);
  await expect(read('show=nothing')).rejects.toThrow();
});

test('every kind is by the person or by Lumen, never both, and addresses that named one kind open the filter it is in', () => {
  expect([...EVENT_GROUPS.me, ...EVENT_GROUPS.lumen].sort()).toEqual([...EVENTS].sort());
  expect(['linked', 'error', 'added', 'captured', 'understood', 'other'].map((kind) => parseActivity({ kind }).show)).toEqual(['links', 'errors', 'imports', 'me', 'lumen', undefined]);
  expect(parseActivity({ show: 'links', review: true })).toMatchObject({ show: 'links', review: true });
});

test('a row of links opens to each with its own way back, and takes back a whole run only after a question', async () => {
  for (let at = 0; at < 2; at += 1) link('run-a', at, `Crane ${at}`, `Harbour ${at}`);
  link('run-b', 5, 'Ferry', 'Tides');
  const { I18nProvider } = await import('../src/ui/i18n');
  const { MindTimeline } = await import('../src/ui/components/mind-timeline');
  const events = await read('whole=1');
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => Response.json(await dispatch(app.routes, new Request(new URL(String(url instanceof Request ? url.url : url), 'http://localhost'), init)))) as typeof fetch;
  const router = createRouter({ routeTree: createRootRoute({ component: () => <MindTimeline events={events} /> }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  const settle = async () => { for (let at = 0; at < 5; at += 1) await act(async () => { await Bun.sleep(5); }); };
  const press = async (name: string, within: { querySelectorAll: typeof place.querySelectorAll } = place) => {
    const button = [...within.querySelectorAll('button')].find((item) => (item.getAttribute('aria-label') ?? item.textContent) === name);
    expect(button, name).toBeDefined();
    await act(async () => { button!.dispatchEvent(new page.Event('click', { bubbles: true })); });
    await settle();
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={new QueryClient()}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>));
    const [one, both] = [...place.querySelectorAll('ol > li')] as unknown as (typeof place)[];
    // A single link names both records and needs no question.
    expect(one!.textContent).toContain('Connected');
    expect(one!.textContent).toContain('Ferry');
    await press('Undo the link between Ferry and Tides', one);
    expect(active()).toBe(2);
    expect(one!.querySelector('[role=status]')!.textContent).toBe('Links removed: 1.');
    expect(both!.textContent).toContain('Links made: 2');
    await press('Show details', both);
    expect([...both!.querySelectorAll('ul > li')].map((row) => row.textContent)).toEqual([expect.stringContaining('Crane 0'), expect.stringContaining('Crane 1')]);
    await press('Undo run (2)', both);
    expect(active()).toBe(2);
    await press('Undo links', page.document.body as never);
    expect(active()).toBe(0);
    expect(both!.querySelector('[role=status]')!.textContent).toBe('Links removed: 2.');
  } finally {
    globalThis.fetch = fetchBefore;
    await act(async () => { root.unmount(); place.remove(); });
  }
});
