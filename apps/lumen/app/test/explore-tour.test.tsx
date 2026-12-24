import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { TourStop } from '../src/questions/types';
import { browserPage, rest } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The dialog sends events of its own and looks for what can take the focus. Both have to be of the kind this page knows.
const own = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const values = { CustomEvent: (page as unknown as { CustomEvent: unknown }).CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
});
afterAll(() => { for (const [name, found] of own) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name); });

const stop = (kind: TourStop['kind'], text: string): TourStop => ({ kind, question: { id: text, text, from: ['1'], files: true, names: ['Register'] }, lines: [{ record: 'r1', collection: 'files', title: 'Register', text: `Line for ${text}` }] });

/** Opens the walk with these stops. `use` gets the words of the page and a way to press a button by its name. */
async function walk(stops: TourStop[], use: (press: (name: string) => Promise<void>, words: () => string) => Promise<void>) {
  const [{ ExploreTour }, { I18nProvider }, { tourQuery }, { collectionsQuery }] = await Promise.all([import('../src/ui/components/explore-tour'), import('../src/ui/i18n'), import('../src/ui/mind-api'), import('../src/ui/queries')]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  client.setQueryDefaults(['mind'], { gcTime: Infinity });
  client.setQueryData(tourQuery('en', undefined).queryKey, stops);
  client.setQueryData(collectionsQuery.queryKey, [{ id: 'files', name: 'Papers', count: 7, fields: [] }, { id: 'none', name: 'Nothing yet', count: 0, fields: [] }] as never);
  const chosen: string[] = [];
  const router = createRouter({ routeTree: createRootRoute({ component: () => <ExploreTour onChoose={(text) => chosen.push(text)} /> }), history: createMemoryHistory({ initialEntries: ['/'] }) });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>));
  const press = async (name: string) => {
    const button = [...page.document.querySelectorAll('button')].find((item) => item.textContent === name);
    if (!button) throw new Error(`No button: ${name}`);
    await act(async () => { (button as unknown as HTMLButtonElement).click(); await Bun.sleep(20); });
  };
  await press('Explore this data');
  await use(press, () => page.document.querySelector('[role=dialog]')?.textContent ?? '');
  await act(async () => { root.unmount(); place.remove(); });
  client.clear();
  await rest();
  return chosen;
}

test('the walk starts with what is there, shows one finding at a time with its lines, and asks what is chosen', async () => {
  const chosen = await walk([stop('rhythm', 'Why Tuesdays?'), stop('outlier', 'Why so high?')], async (press, words) => {
    for (const text of ['Papers', '7', '2 things stand out', 'Step 1 of 3']) expect(words()).toContain(text);
    expect(words()).not.toContain('Nothing yet');
    await press('Next');
    for (const text of ['Step 2 of 3', 'The same days of the week', 'Why Tuesdays?', 'Line for Why Tuesdays?', 'from 1 file: Register']) expect(words()).toContain(text);
    const link = page.document.querySelector('[role=dialog] a')?.getAttribute('href');
    expect(link).toBe('/c/files?record=r1');
    await press('Next');
    expect(words()).toContain('Why so high?');
    await press('Back');
    expect(words()).toContain('Why Tuesdays?');
    await press('Ask this in a chat');
    expect(words()).toBe('');
  });
  expect(chosen).toEqual(['Why Tuesdays?']);
});

test('with nothing left to show it says so, and closing asks nothing', async () => {
  const chosen = await walk([], async (press, words) => {
    expect(words()).toContain('Nothing else stands out right now.');
    expect(words()).toContain('Papers');
    await press('Close');
    expect(words()).toBe('');
  });
  expect(chosen).toEqual([]);
});
