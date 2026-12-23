import { expect, test } from 'bun:test';
import { pageSchema } from '../src/chat-page/schema';
import type { PageRef } from '../src/chat-page/types';
import type { ChatDetail } from '../src/chat/types';
import { browserPage, clearWindow, eventually, rest } from './browser-page';

const thread = { id: '7f0c6f0e-0000-4000-8000-0000000000a1', title: '', pinned: false, scope: { kind: 'all' as const }, provider: null, model: null, createdAt: 1, updatedAt: 1 };
const detail: ChatDetail = { studio: [], usage: { requests: 0 } as ChatDetail['usage'], thread, turns: [] };
const plans = { id: 'plans', name: 'Plans', kind: 'dataset', fields: [{ key: 'title', label: 'Title', type: 'text' }], createdAt: 1, updatedAt: 1, count: 3 };
const records: Record<string, object> = { lantern: { id: 'lantern', collectionId: 'plans', data: { title: 'Lantern workshop' }, createdAt: 1, updatedAt: 1 } };
const meta = { providers: [{ id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false }] };
const values: Record<string, unknown> = { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large', 'chat.page': true };
let sent: Record<string, unknown>[] = [];

const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/meta') return Response.json(meta);
  if (path === '/api/settings') {
    if (init?.method === 'PUT') Object.assign(values, (JSON.parse(String(init.body)) as { values: object }).values);
    return Response.json({ values });
  }
  if (path === '/api/mind/capture') return Response.json({ kind: 'ask' });
  if (path === '/api/chat' && init?.method === 'POST') return Response.json(thread);
  if (path === `/api/chat/${thread.id}`) return Response.json(detail);
  if (path === `/api/chat/${thread.id}/send`) { sent.push(JSON.parse(String(init!.body))); return Response.json({ error: 'local_offline' }, { status: 503 }); }
  const record = records[path.replace('/api/records/', '')];
  return record ? Response.json(record) : Response.json({ error: 'not_found' }, { status: 404 });
});

test('what a page says about itself', async () => {
  const { graphPage, listPage } = await import('../src/ui/page-context');
  expect(listPage({ dataset: 'plans', record: 'a', selected: ['b'] })).toEqual({ kind: 'record', id: 'a' });
  expect(listPage({ dataset: 'plans', selected: ['b'] })).toEqual({ kind: 'record', id: 'b' });
  expect(listPage({ dataset: 'plans', selected: ['a', 'b'] })).toEqual({ kind: 'selected', ids: ['a', 'b'] });
  const many = Array.from({ length: 250 }, (_, n) => `r${n}`);
  expect(listPage({ selected: many })).toEqual({ kind: 'selected', ids: many.slice(0, 200), of: 250 });
  expect(listPage({ dataset: 'plans', q: '  ', f: {} })).toEqual({ kind: 'dataset', dataset: 'plans' });
  expect(listPage({ dataset: 'plans', q: 'lamp', status: 'open' })).toEqual({ kind: 'dataset', dataset: 'plans', q: 'lamp', status: 'open' });
  // Every record there is, and an address nobody made with the filters.
  expect(listPage({})).toBeUndefined();
  const long = 'x'.repeat(201);
  for (const more of [{ tag: long }, { f: { title: { in: [long] } } }, { f: { title: { from: long } } }, { f: { '-state': { in: ['open'] } } }] as Parameters<typeof listPage>[0][]) expect(listPage({ dataset: 'plans', ...more })).toBeUndefined();
  expect(listPage({ record: long })).toBeUndefined();
  expect(listPage({ selected: ['a', long] })).toBeUndefined();
  // A long search never leaves the page out and never stops the question.
  expect(listPage({ dataset: 'plans', q: long })).toEqual({ kind: 'dataset', dataset: 'plans', q: 'x'.repeat(200), cut: true });
  expect(listPage({ q: `${'x'.repeat(199)}\u{1F3EE} lamp` })).toEqual({ kind: 'dataset', q: 'x'.repeat(199), cut: true });
  const filtered = listPage({ dataset: 'plans', f: { title: { text: long }, state: { in: ['open'] } } })!;
  expect(filtered).toEqual({ kind: 'dataset', dataset: 'plans', f: { title: { text: 'x'.repeat(200) }, state: { in: ['open'] } }, cut: true });
  expect(pageSchema.parse(filtered)).toEqual(filtered);
  expect(graphPage({ chosen: 'a', focus: null, collection: '' })).toEqual({ kind: 'record', id: 'a' });
  expect(graphPage({ chosen: 'a', focus: new Set(['a', 'b']), collection: '' })).toEqual({ kind: 'focus', ids: ['a', 'b'] });
  expect(graphPage({ focus: null, collection: 'plans' })).toEqual({ kind: 'dataset', dataset: 'plans' });
  expect(graphPage({ focus: null, collection: '' })).toBeUndefined();
});

test('the chip follows the page, a question takes what it showed, and removing it or the switch keeps the page out', async () => {
  const [{ createRoot }, query, router, { CaptureBubble }, { PageSetting }, { I18nProvider }, { TooltipProvider }, bubble, { usePageContext }, { useState }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'), import('../src/ui/components/page-chip'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/page-context'), import('react'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], [plans]);
  client.setQueryData(['meta'], meta);
  client.setQueryData(['settings'], { values: { ...values } });
  let show!: (next: { place: string; page?: PageRef }) => void;
  const Place = ({ shown }: { shown?: PageRef }) => { usePageContext(shown); return null; };
  function Shell() {
    const [at, set] = useState<{ place: string; page?: PageRef }>({ place: 'home' });
    show = set;
    return <><Place key={at.place} shown={at.page} /><CaptureBubble /><PageSetting /></>;
  }
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Shell }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(
    <I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>,
  );
  const chip = () => element.querySelector('.page-chip .truncate')?.textContent;
  const button = (label: string) => [...element.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === label || item.textContent === label);
  const press = (label: string) => button(label)!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
  const failed = () => element.querySelectorAll('[data-chat-failed]').length;
  const ask = async (question: string) => {
    const before = sent.length;
    bubble.setBubbleDraft(question);
    await rest();
    element.querySelector('form')!.dispatchEvent(new page.Event('submit', { bubbles: true, cancelable: true }));
    await eventually(() => sent.length === before + 1);
    await eventually(() => !button('Stop'));
    return sent.at(-1)!;
  };
  try {
    bubble.openBubble();
    await eventually(() => Boolean(element.querySelector('.chat-window')));
    // Home has nothing to ask about.
    expect(element.querySelector('.page-chip-row')).toBeNull();
    expect(await ask('Anything new?')).not.toHaveProperty('page');

    show({ place: 'plans', page: { kind: 'dataset', dataset: 'plans', q: 'lamp' } });
    await eventually(() => chip() === 'Plans, filtered');
    show({ place: 'plans', page: { kind: 'dataset', dataset: 'plans', q: 'lamp', cut: true } });
    await eventually(() => chip() === 'Plans, filtered by a shortened text');
    show({ place: 'plans', page: { kind: 'calendar', from: '2026-12-21', to: '2026-12-27' } });
    await eventually(() => chip()?.startsWith('Calendar, 21') === true && chip()!.endsWith('27 Dec 2026'));
    show({ place: 'plans', page: { kind: 'calendar', from: '2026-12-01', to: '2026-12-31' } });
    await eventually(() => chip() === 'Calendar, December 2026');
    show({ place: 'plans', page: { kind: 'selected', ids: ['lantern', 'b'] } });
    await eventually(() => chip() === '2 selected records');
    show({ place: 'plans', page: { kind: 'record', id: 'lantern' } });
    await eventually(() => chip() === 'Lantern workshop');
    // Ids only: the name that the chip shows is not sent.
    const first = await ask('What is this about?');
    expect(first.page).toEqual({ kind: 'record', id: 'lantern' });
    expect(JSON.stringify(first)).not.toContain('Lantern');

    // Trying again uses the page of that question, not the one that is open now.
    show({ place: 'plans', page: { kind: 'selected', ids: ['lantern', 'b'] } });
    await eventually(() => chip() === '2 selected records' && failed() === 2);
    const count = sent.length;
    [...element.querySelectorAll('[data-chat-failed]')].at(-1)!.querySelectorAll('button');
    [...element.querySelectorAll('button')].filter((item) => item.textContent === 'Try again').at(-1)!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    await eventually(() => sent.length === count + 1 && !button('Stop'));
    expect(sent.at(-1)!.page).toEqual({ kind: 'record', id: 'lantern' });

    // Removed holds while the page changes, and until the person goes somewhere else.
    press('Don’t use this page');
    await eventually(() => !chip());
    show({ place: 'plans', page: { kind: 'dataset', dataset: 'plans' } });
    await rest();
    expect(chip()).toBeUndefined();
    expect(await ask('And now?')).not.toHaveProperty('page');
    press('Use this page');
    await eventually(() => chip() === 'Plans');
    press('Don’t use this page');
    await eventually(() => !chip());
    show({ place: 'graph', page: { kind: 'focus', ids: ['lantern', 'b', 'c'] } });
    await eventually(() => chip() === '3 records in focus');

    // A record that cannot be read has no name to show, so nothing of it is sent.
    show({ place: 'graph', page: { kind: 'record', id: 'gone' } });
    await eventually(() => !element.querySelector('.page-chip-row'));
    expect(await ask('What was this?')).not.toHaveProperty('page');

    // Off in Settings: no chip, and trying an earlier question again sends nothing of its page either.
    show({ place: 'graph', page: { kind: 'record', id: 'lantern' } });
    await eventually(() => chip() === 'Lantern workshop');
    await ask('And this?');
    press('Use the page behind the small window');
    await eventually(() => values['chat.page'] === false && !element.querySelector('.page-chip-row'));
    const again = sent.length;
    [...element.querySelectorAll('button')].filter((item) => item.textContent === 'Try again').at(-1)!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    await eventually(() => sent.length === again + 1 && !button('Stop'));
    expect(sent.at(-1)!.question).toBe('And this?');
    expect(sent.at(-1)).not.toHaveProperty('page');
  } finally {
    app.unmount();
    await rest();
    await clearWindow(thread.id);
    client.clear();
  }
}, 60_000);

test('under an answer: the page it was asked on, what was read and what could not be', async () => {
  const [{ renderToStaticMarkup }, query, { PageUsed }, { I18nProvider }] = await Promise.all([
    import('react-dom/server'), import('@tanstack/react-query'), import('../src/ui/components/page-used'), import('../src/ui/i18n')]);
  const client = new query.QueryClient();
  client.setQueryData(['collections'], [plans]);
  const text = (value: Parameters<typeof PageUsed>[0]['value']) => renderToStaticMarkup(<I18nProvider><query.QueryClientProvider client={client}><PageUsed value={value} onOpen={() => {}} /></query.QueryClientProvider></I18nProvider>).split(/<[^>]+>/).join('');
  const record = (title: string) => ({ id: title, collectionId: 'plans', title });
  expect(text({ kind: 'record', total: 1, deleted: 0, records: [record('Lantern workshop')] })).toBe('Asked on: Lantern workshop.');
  expect(text({ kind: 'record', total: 1, deleted: 1, records: [] })).toBe('Asked on: a deleted record.');
  expect(text({ kind: 'record', total: 1, deleted: 0, records: [], left: { organization: 1 } })).toBe(' Nothing of the page was read. Not used because they are about another organization: 1.');
  expect(text({ kind: 'dataset', dataset: 'plans', narrowed: true, total: 14, deleted: 0, records: ['A', 'B', 'C', 'D'].map(record) })).toBe('Asked on: Plans, filtered. Read 4 of 14: A, B, C, +1.');
  expect(text({ kind: 'selected', total: 3, deleted: 0, records: [record('A')], left: { gone: 2 } })).toBe('Asked with 3 selected records. Read 1 of 3: A. Not used because they were deleted: 2.');
  // Deleted since: what was read stays true, without a name.
  expect(text({ kind: 'selected', total: 2, deleted: 1, records: [record('A')] })).toBe('Asked with 2 selected records. Read 2 of 2: A, 1 deleted since.');
  expect(text({ kind: 'dataset', dataset: 'gone', total: 2, deleted: 2, records: [] })).toBe('Asked on: a deleted dataset. Read 2 of 2: 2 deleted since.');
  expect(text({ kind: 'dataset', total: 1, narrowed: true, cut: true, deleted: 0, records: [record('A')] })).toBe('Asked on: All records, filtered. Read 1 of 1: A. The search text was too long, so only its first 200 characters were used.');
  expect(text({ kind: 'record', total: 1, deleted: 0, records: [record('A')], linked: ['B', 'C'].map(record), linkedDeleted: 1 })).toBe('Asked on: A. Also read, as linked to it: B, C, 1 deleted since.');
  const period = { from: '2026-12-01', to: '2026-12-31' };
  expect(text({ kind: 'calendar', period, total: 0, deleted: 0, records: [] })).toBe('Asked on: Calendar, December 2026.');
  expect(text({ kind: 'calendar', period, total: 2, deleted: 0, records: [record('A')] })).toBe('Asked on: Calendar, December 2026. Read 1 of 2: A.');
  expect(text({ kind: 'record', total: 0, deleted: 0, records: [], skipped: 'off' })).toBe('Answered without the page it was asked on: that is turned off in Settings &gt; Chat.');
});
