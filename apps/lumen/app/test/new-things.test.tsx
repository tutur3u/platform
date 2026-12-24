import { afterAll, beforeAll, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import { DEFAULT_COLLECTIONS } from '../src/domain/templates';
import { nameIsEnough } from '../src/ui/lib/named-record';
import { moveDraft, newDraft } from '../src/ui/lib/new-draft';
import { RecordDrafts } from '../src/ui/lib/record-drafts';
import type { Collection } from '../src/ui/types';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const { home, cleanup } = temporaryHome();
const lumen = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
afterAll(() => { lumen.close(); cleanup(); });
const page = browserPage(async (url, init) => {
  const answer: unknown = await dispatch(lumen.routes, new Request(`http://localhost${String(url)}`, init));
  return answer instanceof Response ? answer : Response.json(answer);
});
const address = Object.getOwnPropertyDescriptor(globalThis, 'location');
beforeAll(() => { Object.defineProperty(globalThis, 'location', { value: { hash: '#/' }, configurable: true, writable: true }); });
afterAll(() => {
  if (address) Object.defineProperty(globalThis, 'location', address);
  else Reflect.deleteProperty(globalThis, 'location');
});

type Dataset = Pick<Collection, 'id' | 'fields'>;
const plants: Dataset = { id: 'plants', fields: [
  { key: 'name', label: 'Name', type: 'text' }, { key: 'height', label: 'Height', type: 'number' },
  { key: 'light', label: 'Light', type: 'choice', options: ['sun', 'shade'] }, { key: 'note', label: 'Note', type: 'longtext' },
] };
const pots: Dataset = { id: 'pots', fields: [
  { key: 'title', label: 'Title', type: 'text' }, { key: 'height', label: 'Height', type: 'number' },
  { key: 'light', label: 'Light', type: 'choice', options: ['sun'] }, { key: 'note', label: 'Note', type: 'text' },
] };
const typed = (drafts: RecordDrafts, dataset: Dataset, values: Record<string, string | number>) => {
  for (const [key, value] of Object.entries(values)) drafts.type(newDraft(dataset.id), key, value, null);
};

test('another dataset takes along the name and the fields it has too, and loses nothing', () => {
  const drafts = new RecordDrafts();
  typed(drafts, plants, { name: 'Fern', height: 30, light: 'shade', note: 'Near the door' });
  moveDraft(drafts, plants, pots);
  expect(drafts.get(newDraft('pots')).values).toEqual({ title: 'Fern', height: 30 });
  // An option that is missing there and a field of another kind wait where they were typed.
  expect(drafts.get(newDraft('plants')).values).toEqual({ light: 'shade', note: 'Near the door' });
  moveDraft(drafts, pots, plants);
  expect(drafts.get(newDraft('plants')).values).toEqual({ light: 'shade', note: 'Near the door', name: 'Fern', height: 30 });
  expect(drafts.get(newDraft('pots')).values).toEqual({});
});

test('text that already waits in the other dataset is not replaced', () => {
  const drafts = new RecordDrafts();
  typed(drafts, plants, { name: 'Fern', height: 30 });
  typed(drafts, pots, { title: 'Blue pot' });
  moveDraft(drafts, plants, pots);
  expect(drafts.get(newDraft('pots')).values).toEqual({ title: 'Blue pot', height: 30 });
  expect(drafts.get(newDraft('plants')).values).toEqual({ name: 'Fern' });
});

test('a record is made from a name alone only where the dataset takes one', () => {
  const taken = DEFAULT_COLLECTIONS.map(({ id, fields }) => {
    try { return [id, lumen.store.createRecords(id, [{ [fields[0]!.key]: 'Fern' }], 'user').length === 1]; } catch { return [id, false]; }
  });
  expect(taken).toEqual(DEFAULT_COLLECTIONS.map((dataset) => [dataset.id, nameIsEnough(dataset)]));
  expect(nameIsEnough(pots)).toBe(true);
  expect(nameIsEnough({ id: 'scores', fields: [{ key: 'points', label: 'Points', type: 'number' }] })).toBe(false);
});

test('the list stays away while something is being made', async () => {
  const [{ createRoot }, { chooseNew, closeNew, openNew, useNew }] = await Promise.all([import('react-dom/client'), import('../src/ui/new-things')]);
  let now: ReturnType<typeof useNew> | undefined;
  function Look() { now = useNew(); return null; }
  const shown = createRoot(page.document.getElementById('root') as unknown as Element);
  shown.render(<Look />);
  await eventually(() => Boolean(now));
  openNew({ kind: 'dataset', name: 'Plants' });
  chooseNew();
  await eventually(() => now?.thing?.kind === 'dataset');
  expect(now).toEqual({ choosing: false, thing: { kind: 'dataset', name: 'Plants' } });
  closeNew();
  chooseNew();
  await eventually(() => Boolean(now?.choosing));
  chooseNew(false);
  await eventually(() => !now?.choosing);
  shown.unmount();
  await rest();
});

/** The app's frame around an empty page, and what the list of new things offers there. */
async function offered(path: string, narrow: boolean) {
  const [{ createRoot }, query, router, { AppShell }, { I18nProvider }, { TooltipProvider }, { setSidebarLayout }, { useNewChoices }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/app-shell'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/lib/sidebar-layout'), import('../src/ui/components/new-menu'),
  ]);
  setSidebarLayout({ mode: narrow ? 'collapsed' : 'expanded' }, false);
  let offer: ReturnType<typeof useNewChoices> | undefined;
  function Ask() { offer = useNewChoices(); return <p>Something to read</p>; }
  const root = router.createRootRoute({ component: AppShell });
  const child = router.createRoute({ getParentRoute: () => root, path, component: Ask });
  const routes = router.createRouter({ routeTree: root.addChildren([child]), history: router.createMemoryHistory({ initialEntries: [path] }) });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const shown = createRoot(page.document.getElementById('root') as unknown as Element);
  shown.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  try {
    await eventually(() => Boolean(offer?.choices[0]?.hint));
    const buttons = [...page.document.querySelectorAll('nav button, aside button')].filter((button) => button.getAttribute('aria-keyshortcuts')?.includes('+J'));
    return { fits: offer!.fits, choices: offer!.choices, buttons: buttons.length };
  } finally {
    shown.unmount();
    await rest();
    client.clear();
    setSidebarLayout({ mode: 'expanded' }, false);
  }
}

test('every page offers the same things in the same order, and starts with the one that fits', async () => {
  for (const [path, fits] of [['/home', 'record'], ['/tasks', 'task'], ['/calendar', 'event'], ['/c/default-contacts', 'record'], ['/c/default-tasks', 'task']] as const) {
    const offer = await offered(path, false);
    expect([path, offer.fits, offer.buttons]).toEqual([path, fits, 1]);
    expect(offer.choices.map(({ id }) => id)).toEqual(['record', 'task', 'event', 'relationship', 'dataset', 'chat', 'data']);
    if (path === '/c/default-contacts') expect(offer.choices[0]!.hint).toBe('Contacts');
  }
  // Chat has New chat there instead. The keys work on every page.
  expect((await offered('/chat', false)).buttons).toBe(0);
  expect((await offered('/chat', true)).buttons).toBe(0);
}, 60_000);
