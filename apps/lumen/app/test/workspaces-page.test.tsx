import { afterEach, expect, test } from 'bun:test';
import { en } from '../src/ui/i18n/en';
import type { Directory } from '../src/workspaces/catalog';
import type { DeletedProject } from '../src/workspaces/trash';
import { moved } from '../src/ui/lib/project-order';
import { browserPage, eventually, rest } from './browser-page';

const start = (): Directory => ({
  root: 'general', current: 'general', workspaces: [
    { id: 'personal', name: 'Personal', projects: [{ id: 'general', name: 'General', workspaceId: 'personal', records: 12 }, { id: 'garden', name: 'Garden', workspaceId: 'personal', records: 1 }] },
    { id: 'harbour', name: 'Harbour', projects: [{ id: 'bridge', name: 'Bridge', workspaceId: 'harbour' }] },
    { id: 'empty', name: 'Empty', projects: [] },
  ],
});
let directory = start();
let deleted: DeletedProject[] = [];
const out: string[] = [];
const page = browserPage(async (url, init) => {
  if (init?.method && init.method !== 'GET') { out.push(`${init.method} ${url} ${init.body}`); directory = moved(directory, { id: String(url).split('/')[3]!, ...JSON.parse(String(init.body)) }); return Response.json({ ok: true }); }
  if (url === '/api/workspaces?window=1') return Response.json(directory);
  if (url === '/api/deleted-projects') return Response.json({ days: 30, projects: deleted });
  return Response.json({ error: 'not_found' }, { status: 404 });
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; directory = start(); deleted = []; out.length = 0; });

async function open() {
  const [{ createRoot }, query, router, { ProjectSettings }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/project-settings'), import('../src/ui/i18n'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: ProjectSettings }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); client.clear(); };
  await eventually(() => Boolean(element.querySelector('button[aria-label="Actions for Garden"]')));
  return { element, key: async (on: { dispatchEvent(event: unknown): unknown }, name: string) => { on.dispatchEvent(Object.assign(new page.Event('keydown', { bubbles: true, cancelable: true }), { key: name })); await rest(); } };
}

test('the grip moves a project with the arrow keys and says the new place', async () => {
  const { element, key } = await open();
  const grip = (name: string) => element.querySelector(`[role="button"][aria-label="Move ${name}"]`)!;
  const names = () => [...element.querySelectorAll('section#workspace-personal [role="button"][data-row]')].map((item) => item.getAttribute('aria-label'));
  expect(names()).toEqual(['Move General', 'Move Garden']);
  // The first row has nowhere to go up to.
  await key(grip('General'), 'ArrowUp');
  expect(out).toEqual([]);
  await key(grip('General'), 'ArrowDown');
  await eventually(() => out.length === 1);
  expect(out).toEqual([`POST /api/workspaces/general/move {"before":null}`]);
  expect(names()).toEqual(['Move Garden', 'Move General']);
  expect(element.querySelector('[role="status"]')!.textContent).toBe('General is now 2 of 2');
});

test('the page explains both words, counts records, and has one menu for each row', async () => {
  const { element } = await open();
  expect(element.textContent).toContain(en['spaces.about']);
  expect(element.textContent).toContain('12 records');
  expect(element.textContent).toContain('1 record');
  expect(element.textContent).toContain(en['spaces.none']);
  for (const name of ['Personal', 'General', 'Garden', 'Harbour', 'Bridge', 'Empty']) expect([name, element.querySelectorAll(`button[aria-label="Actions for ${name}"]`).length]).toEqual([name, 1]);
  // Something is left whichever row goes, so none needs a reason why it stays.
  expect(element.querySelector('[id^="why-"]')).toBeNull();
});

test('a list with one project has a place for the reason, there before its text', async () => {
  directory = { ...start(), workspaces: [{ id: 'personal', name: 'Personal', projects: [{ id: 'general', name: 'General', workspaceId: 'personal' }] }, { id: 'garden', name: 'Garden', projects: [] }] };
  const { element } = await open();
  for (const id of ['why-general', 'why-personal']) expect([id, element.querySelector(`#${id}`)?.getAttribute('role'), element.querySelector(`#${id}`)?.textContent]).toEqual([id, 'status', '']);
  expect(element.querySelector('#why-garden')).toBeNull();
});

test('the first project waits without an end and without a way to erase it, others keep both', async () => {
  const item = { name: 'General', workspaceId: 'personal', workspace: 'Personal', deletedAt: Date.now() };
  deleted = [{ ...item, id: 'general', first: true }];
  const { element } = await open();
  const section = () => element.querySelector('section#deleted-projects')?.textContent ?? '';
  await eventually(() => section().includes('General'));
  expect(section()).toContain(en['spaces.firstStays']);
  expect(section()).not.toMatch(/days/);
  expect(element.querySelector(`button[aria-label^="${en['spaces.erase']}"]`)).toBeNull();
  await close!();
  deleted.push({ ...item, id: 'old', name: 'Old plan' });
  const { element: both } = await open();
  await eventually(() => (both.textContent ?? '').includes('Old plan'));
  expect(both.querySelectorAll(`button[aria-label^="${en['spaces.erase']}"]`)).toHaveLength(1);
  expect(both.textContent).toContain('30 days left');
});
