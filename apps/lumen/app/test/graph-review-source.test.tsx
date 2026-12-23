import { beforeEach, expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';

let failing = false, code = 'not_found';
beforeEach(() => { failing = false; code = 'not_found'; });
const page = browserPage(async (url) => {
  if (url.includes('/api/mind/sources/harbour/records')) return failing ? Response.json({ error: code }, { status: code === 'not_found' ? 404 : 500 }) : Response.json({ name: 'Harbour', ids: ['plan', 'crane'] });
  return Response.json(url.includes('/api/local-providers') ? [] : {});
});

const end = (id: string) => ({ id, title: `Record ${id}`, collectionId: 'notes', excerpt: '', updatedAt: 1 });
const suggestion = (left: string, right: string, kind = 'connect') => ({ key: `${left}-${right}`, kind, left: end(left), right: end(right), label: 'about', reason: 'Both name it.', confidence: 'clear', strong: true });
const items = [suggestion('plan', 'lena'), suggestion('omar', 'crane'), suggestion('omar', 'lena'), suggestion('plan', 'omar', 'duplicate'), suggestion('lena', 'noor', 'duplicate')];
const saved = [['plan', 'noor'], ['noor', 'omar']].map(([left, right]) => ({ key: `${left}-${right}`, left: end(left!), right: end(right!), type: 'about' }));

async function show(kind: string, source?: string, more = items) {
  const [{ useState }, { createRoot }, query, router, { GraphReview }, { I18nProvider }] = await Promise.all([
    import('react'), import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/graph-review'), import('../src/ui/i18n'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  let all = 0;
  const sent: { action: string; keys: string[] }[] = [];
  let change: (next: { source?: string; find?: string; broken?: boolean }) => void = () => {};
  const Part = () => {
    const [now, setNow] = useState<{ source?: string; find?: string; broken?: boolean }>({ source });
    change = (next) => setNow((before) => ({ ...before, ...next }));
    const review = { report: { data: { items: more, truncated: false }, isPending: false, isError: now.broken === true, error: new Error('off') }, act: (request: { action: string; keys: string[] }) => { sent.push(request); }, busy: false };
    return <GraphReview review={review as never} kind={kind as never} source={now.source} saved={saved as never} onKind={() => {}} onSource={() => { all += 1; }}
      find={now.find ?? ''} collection="" names={new Map([['notes', 'Notes']])} order={['notes']} onOpen={() => {}} />;
  };
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Part }), history: router.createMemoryHistory() });
  const element = page.document.createElement('div');
  page.document.body.append(element);
  const app = createRoot(element as never);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  await eventually(() => element.querySelector('[data-graph-review]') !== null);
  return {
    element, all: () => all, sent,
    change: async (next: Parameters<typeof change>[0]) => { change(next); await rest(); },
    again: async () => { await client.refetchQueries({ queryKey: ['mind', 'import'] }); await rest(); },
    /** The buttons below the list, which act on what is chosen. */
    bar: () => [...element.querySelectorAll('footer button')].map((each) => each.textContent ?? ''),
    press: async (words: string) => {
      const button = [...element.querySelectorAll('footer button')].find((each) => each.textContent?.includes(words));
      button!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true }));
      await rest();
    },
    rows: () => element.querySelectorAll('li').length,
    counts: () => [...element.querySelectorAll('[data-graph-review] [role=group] button[aria-pressed] span')].map((each) => Number(each.textContent)),
    close: async () => { app.unmount(); await rest(); client.clear(); element.remove(); },
  };
}

test('without a source everything is listed', async () => {
  const view = await show('connect');
  await eventually(() => view.rows() === 3);
  expect(view.element.querySelector('[data-review-source]')).toBeNull();
  await view.close();
});

test('with a source only what is about its records is listed and counted', async () => {
  for (const [kind, rows] of [['connect', 2], ['duplicate', 1], ['saved', 1]] as const) {
    const view = await show(kind, 'harbour');
    await eventually(() => view.rows() > 0);
    expect(view.rows()).toBe(rows);
    // Whichever side the record stands on, and never a pair of two others.
    expect(view.element.textContent).not.toContain('Record omarRecord lena');
    expect(view.counts().sort()).toEqual([1, 1, 2]);
    const line = view.element.querySelector('[data-review-source]')!;
    expect(line.textContent).toContain('Only about files from Harbour');
    line.querySelector('button')!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true }));
    expect(view.all()).toBe(1);
    await view.close();
  }
});

test('when the source is no longer connected, the page says so and not that something was deleted', async () => {
  failing = true;
  const view = await show('connect', 'harbour');
  await eventually(() => view.element.querySelector('[data-review-source] [role=alert]') !== null);
  expect(view.rows()).toBe(0);
  expect(view.element.querySelector('[role=alert]')!.textContent).toBe('This folder or zip is no longer connected, so nothing is listed. Its records may still be in Lumen.');
  await view.close();
});

test('when its records cannot be read, nothing is listed and the page says so', async () => {
  [failing, code] = [true, 'internal_error'];
  const view = await show('connect', 'harbour');
  await eventually(() => view.element.querySelector('[data-review-source] [role=alert]') !== null);
  expect(view.rows()).toBe(0);
  expect(view.element.querySelector('[role=alert]')!.textContent).toContain('Lumen could not read which records these files became, so nothing is listed.');
  await view.close();
});

test('when a later read fails, nothing is listed, chosen or offered any more', async () => {
  const view = await show('connect', 'harbour');
  await eventually(() => view.rows() === 2);
  await view.press('Select clear matches (2)');
  expect(view.bar().join()).toContain('Dismiss (2)');
  failing = true;
  await view.again();
  expect(view.element.querySelector('[data-review-source] [role=alert]')).not.toBeNull();
  expect(view.rows()).toBe(0);
  expect(view.bar()).toEqual([]);
  failing = false;
  await view.again();
  // It comes back, and what was chosen before does not.
  expect(view.rows()).toBe(2);
  expect(view.bar().join()).toContain('Select clear matches (2)');
  expect(view.bar().join()).not.toContain('Dismiss (');
  await view.press('Select clear matches (2)');
  await view.change({ broken: true });
  expect(view.rows()).toBe(0);
  expect(view.bar()).toEqual([]);
  expect(view.sent).toEqual([]);
  await view.close();
});

test('when the filter changes, only what is still listed stays chosen', async () => {
  const view = await show('connect');
  await eventually(() => view.rows() === 3);
  await view.press('Select clear matches (3)');
  await view.change({ source: 'harbour' });
  await eventually(() => view.rows() === 2);
  expect(view.bar().join()).toContain('Dismiss (2)');
  await view.change({ find: 'crane' });
  expect(view.rows()).toBe(1);
  await view.press('Dismiss (1)');
  expect(view.sent).toEqual([{ action: 'dismiss', keys: ['omar-crane'] }]);
  await view.close();
});

test('what is behind "Show more" is not chosen with the rest', async () => {
  const view = await show('connect', undefined, Array.from({ length: 70 }, (_, i) => ({ ...suggestion(`left${10 + i}`, `right${10 + i}`), strong: i > 55, confidence: i > 55 ? 'clear' : 'possible' })));
  await eventually(() => view.rows() === 60);
  await view.press('Select clear matches (4)');
  await view.press('Dismiss (4)');
  expect(view.sent[0]!.keys).toEqual([56, 57, 58, 59].map((i) => `left${10 + i}-right${10 + i}`));
  await view.close();
});
