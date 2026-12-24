import { afterAll, beforeAll, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const { home, cleanup } = temporaryHome();
const lumen = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
afterAll(() => { lumen.close(); cleanup(); });
const page = browserPage(async (url, init) => {
  const answer: unknown = await dispatch(lumen.routes, new Request(`http://localhost${String(url)}`, init));
  return answer instanceof Response ? answer : Response.json(answer);
});
// Search reads the address of the page, and its window also needs these two of the page.
const names = ['location', 'CustomEvent', 'NodeFilter'] as const;
const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const { CustomEvent } = page as unknown as { CustomEvent: unknown };
  const values = { location: { hash: '#/' }, CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } };
  for (const name of names) Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
  (page.HTMLElement as unknown as { prototype: Record<string, unknown> }).prototype.scrollIntoView = () => {};
  // Every browser has one, and the list of results asks it something.
  Object.defineProperty(page.document, 'activeElement', { get: () => page.document.body, configurable: true });
});
afterAll(() => { Reflect.deleteProperty(page.document, 'activeElement'); for (const [name, found] of before) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });

/** What Search shows for some words on a page: each heading with the lines below it. */
async function found(hash: string, words: string) {
  location.hash = hash;
  const [{ createRoot }, queries, router, { CommandPalette }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/command-palette'), import('../src/ui/i18n'),
  ]);
  const client = new queries.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ history: router.createMemoryHistory(), routeTree: router.createRootRoute({
    component: () => <CommandPalette open onOpenChange={() => {}} collections={[]} onSettings={() => {}} />,
  }) });
  const shown = createRoot(page.document.getElementById('root') as unknown as Element);
  shown.render(<I18nProvider><queries.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></queries.QueryClientProvider></I18nProvider>);
  const field = () => page.document.querySelector('input[type="search"]') as unknown as Record<string, { onChange: (event: object) => void }> | null;
  const groups = () => [...page.document.querySelectorAll('[cmdk-group]')].map((group) => [group.querySelector('[cmdk-group-heading]')!.textContent, ...[...group.querySelectorAll('[cmdk-item]')].map((item) => item.textContent)]);
  try {
    await eventually(() => Boolean(field()));
    // This page has no typing that React hears.
    const input = field()!;
    input[Object.keys(input).find((key) => key.startsWith('__reactProps'))!]!.onChange({ target: { value: words } });
    await eventually(() => groups().some(([heading]) => heading === 'Chats'));
    return groups();
  } finally {
    shown.unmount();
    await rest();
    client.clear();
  }
}

test('Search in Chat finds chats and records, also an archived chat, which says that it is one', async () => {
  const add = (id: string, title: string, at: number) => {
    lumen.db.query("INSERT INTO chat_threads (id, title, scope, created_at, updated_at) VALUES (?, ?, '{\"kind\":\"all\"}', 1, ?)").run(id, title, at);
    lumen.db.query("INSERT INTO chat_turns (id, thread_id, seq, question, answer, sources, provider, model, created_at) VALUES (?, ?, 1, 'When?', '', '[]', 'sample', 'sample', 1)").run(`${id}-1`, id);
  };
  add('now', 'Harbour', 9);
  add('old', 'Harbour', 8);
  for (let n = 0; n < 6; n += 1) add(`more${n}`, `Harbour walk ${n}`, 7 - n);
  await dispatch(lumen.routes, new Request('http://localhost/api/chat/old', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: true }) }));
  lumen.store.createRecords('default-notes', [{ title: 'Harbour' }], 'user');

  const inside = await found('#/chat', 'harbour');
  expect(inside.slice(0, 2).map(([heading]) => heading)).toEqual(['Chats', 'Records']);
  expect(inside[0]!.slice(1, 3)).toEqual(['Harbour', 'HarbourArchived']);
  expect(inside[0]).toHaveLength(9);
  expect(inside[1]![1]).toStartWith('Harbour');

  const elsewhere = await found('#/home', 'harbour');
  expect(elsewhere.slice(0, 2).map(([heading]) => heading)).toEqual(['Records', 'Chats']);
  expect(elsewhere[1]).toHaveLength(6);
  expect(elsewhere[1]![2]).toBe('HarbourArchived');
}, 60_000);
