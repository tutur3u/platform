import { expect, test } from 'bun:test';
import type { WorkJob } from '../src/work/types';
import { browserPage, eventually, rest } from './browser-page';

const page = browserPage(async () => Response.json({ error: 'not_found' }, { status: 404 }));

test('a new chat says how far the files are, leads to their page, and says nothing once they are read', async () => {
  const [{ createRoot }, query, router, { ReadingLine }, { I18nProvider }, { workQuery }, { importReportQuery }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/reading-line'), import('../src/ui/i18n'), import('../src/ui/work-api'), import('../src/ui/import-api'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY, refetchInterval: false } } });
  const work = (...jobs: WorkJob[]) => client.setQueryData(workQuery.queryKey, { jobs, files: { read: 0, unread: 0 } });
  const read = { id: 'read:mill', kind: 'read', name: 'Mill.zip', unit: 'files' } as const;
  work({ ...read, state: 'waiting', why: 'soon' });
  const root = router.createRootRoute({ component: () => <ReadingLine /> });
  const routes = router.createRouter({ routeTree: root, history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div')) as unknown as HTMLElement;
  const app = createRoot(element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  try {
    const line = () => element.querySelector('[data-reading-line]');
    await eventually(() => Boolean(line()));
    expect(line()!.textContent).toBe('Your files are being read.Watch live');
    // Another job that is at work goes first, and one of another kind is never meant.
    work({ ...read, state: 'waiting', why: 'turn' }, { id: 'index', kind: 'index', state: 'working', done: 1, total: 9 }, { ...read, id: 'read:harbour', state: 'working', done: 42, total: 170 });
    await eventually(() => line()?.textContent === '42 of 170 files done.Watch live');
    expect(line()!.querySelector('a')!.getAttribute('href')).toContain('/explorer/sources/harbour');
    // While the page of the import is open, its number is the one everywhere. Once it is closed, the running work counts again.
    const { queryKey } = importReportQuery('harbour');
    client.setQueryData(queryKey, { files: { done: 40, skipped: 5, failed: 1, waiting: 124 } } as never);
    const open = new query.QueryObserver(client, { queryKey, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {});
    work({ ...read, id: 'read:harbour', state: 'working', done: 43, total: 170 });
    await eventually(() => line()?.textContent === '46 of 170 files done.Watch live');
    open();
    work({ ...read, id: 'read:harbour', state: 'working', done: 48, total: 170 });
    await eventually(() => line()?.textContent === '48 of 170 files done.Watch live');
    work({ ...read, state: 'paused', done: 42, total: 170 });
    await eventually(() => !line());
    expect(element.textContent).toBe('');
  } finally { app.unmount(); await rest(); client.clear(); element.remove(); }
});
