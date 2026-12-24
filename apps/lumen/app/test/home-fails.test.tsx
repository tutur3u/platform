import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterAll, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { browserPage } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const real = globalThis.fetch;
afterAll(() => { globalThis.fetch = real; });

test('Home that cannot be read says so with a way to try again, and the page itself still stands', async () => {
  let fail = () => {};
  const answer = new Promise<Response>((done) => { fail = () => done(Response.json({ error: { code: 'internal' } }, { status: 500 })); });
  globalThis.fetch = (async (input: RequestInfo | URL) => String(input instanceof Request ? input.url : input).includes('/mind/overview') ? (await answer).clone() : new Promise<Response>(() => {})) as unknown as typeof fetch;
  const { I18nProvider } = await import('../src/ui/i18n');
  const { HomeView } = await import('../src/ui/routes/home/index');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const broken: unknown[] = [];
  const route = createRootRoute({ component: () => <HomeView />, errorComponent: ({ error }) => { broken.push(error); return <p>broken</p>; } });
  const router = createRouter({ routeTree: route, history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>));
  expect(place.querySelector('[role="status"]')).not.toBeNull();
  await act(async () => { fail(); await Bun.sleep(50); });
  expect(broken).toEqual([]);
  expect(place.querySelector('[role="alert"] button')).not.toBeNull();
  await act(async () => { root.unmount(); place.remove(); });
});
