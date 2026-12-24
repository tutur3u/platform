// What stands before every way to turn the web on, in both languages, and what other systems than a Mac show. Everything is invented.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { browserPage, eventually, rest } from './browser-page';

const CHAT = '7f0c6f0e-0000-4000-8000-0000000000b5';
let elsewhere = false;
let used = false;
const settings = { values: { 'web.enabled': false, 'web.dailyCredits': 60 } };
const page = browserPage(async (url) => {
  const path = String(url);
  if (path === '/api/settings') return Response.json(settings);
  if (path === '/api/web') return Response.json({ on: false, here: false, ...(elsewhere ? { elsewhere } : {}), ...(used ? { used } : {}), key: false, daily: 60, today: { credits: 0, searches: 0, pages: 0 } });
  if (path.startsWith('/api/models/choices')) return Response.json({ models: ['google', 'tuturuuu-ai'].map((provider) => ({ provider, label: provider, model: `${provider}-model`, place: 'cloud' })), more: [], usual: { ask: null, generate: null, suggest: null, connect: null } });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
// This page has no focus of its own.
Object.defineProperty(page.document, 'activeElement', { get: () => page.document.body });
const own = ['CustomEvent', 'NodeFilter'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
beforeAll(() => {
  const values = { CustomEvent: (page as unknown as { CustomEvent: unknown }).CustomEvent, NodeFilter: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 } };
  for (const [name, value] of Object.entries(values)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterAll(() => { for (const [name, before] of own) if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
beforeEach(() => { [elsewhere, used] = [false, false]; });

const cloud = { id: 'google', label: 'Google', defaultModel: 'gemini-helium', ready: true, local: false, canAnswer: true, checking: false };
type Parts = typeof import('../src/ui/components/web-switch') & typeof import('../src/ui/components/web-settings') & typeof import('../src/ui/components/model-here');

async function show(language: string, make: (parts: Parts) => ReactNode) {
  const [{ createRoot }, query, router, { I18nProvider }, one, two, three] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/i18n'), import('../src/ui/components/web-switch'), import('../src/ui/components/web-settings'), import('../src/ui/components/model-here'),
  ]);
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['settings'], settings);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <main>{make({ ...one, ...two, ...three })}</main> }), history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  await eventually(() => Boolean(element.querySelector('main')));
  await rest(80);
  return { element, close: async () => { app.unmount(); await rest(80); client.clear(); element.remove(); } };
}
const box = ({ WebSwitch }: Parts) => <WebSwitch provider={cloud as never} model="gemini-helium" scope={{ kind: 'all' }} disabled={false} />;
const card = ({ WebOfferCard }: Parts) => <WebOfferCard threadId={CHAT} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} />;
const all = ({ WebSettings }: Parts) => <WebSettings />;

describe.each([
  ['en', 'After the first web search, this whole project can never use Tuturuuu AI Studio again, so web content never goes through Tuturuuu’s servers.', 'This project has used the web, so it can never use Tuturuuu AI Studio again', 'Web search uses Firecrawl. By turning it on you accept Firecrawl\'s terms. They limit commercial use.', 'Lumen does not know how long Firecrawl keeps'],
  ['vi', 'Sau lần tìm kiếm web đầu tiên, toàn bộ dự án này sẽ không bao giờ dùng lại Tuturuuu AI Studio, để nội dung web không bao giờ đi qua máy chủ của Tuturuuu.', 'Dự án này đã dùng web, nên không bao giờ dùng lại Tuturuuu AI Studio được nữa', 'Tìm kiếm trên web dùng Firecrawl. Khi bật, bạn chấp nhận điều khoản của Firecrawl. Các điều khoản này giới hạn việc dùng cho mục đích thương mại.', 'Lumen không biết Firecrawl giữ dữ liệu này bao lâu'],
])('%s', (language, studio, closed, terms, kept) => {
  const said = (from: { querySelector: (what: string) => Element | null }) => {
    const line = from.querySelector('[data-web-terms]')!;
    expect(line.textContent).toStartWith(terms);
    expect(from.querySelector('[data-web-studio]')!.textContent).toBe(studio);
    expect(line.querySelector('a')!.getAttribute('href')).toBe('https://www.firecrawl.dev/terms-of-service');
  };
  test('the dialog, the card and Settings say whose terms count, before the way to turn it on', async () => {
    const window = await show(language, (parts) => <>{box(parts)}{card(parts)}{all(parts)}</>);
    try {
      const { element } = window;
      await eventually(() => Boolean(element.querySelector('[data-web-offer] [data-web-terms]') && element.querySelector('#web [data-web-terms]')));
      said(element.querySelector('[data-web-offer]') as never);
      const settingsPart = element.querySelector('#web')!;
      said(settingsPart as never);
      expect(settingsPart.innerHTML.indexOf('data-web-terms')).toBeLessThan(settingsPart.innerHTML.indexOf('role="switch"'));
      element.querySelector('.chat-web')!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
      await eventually(() => Boolean(page.document.querySelector('[role="alertdialog"]')));
      const dialog = page.document.querySelector('[role="alertdialog"]')!;
      said(dialog as never);
      for (const place of [dialog, settingsPart]) expect(place.textContent).toContain(kept);
    } finally { await window.close(); }
  }, 60_000);

  test('where it does not work, there is one sentence in Settings and nothing else', async () => {
    elsewhere = true;
    const window = await show(language, (parts) => <>{box(parts)}{card(parts)}{all(parts)}</>);
    try {
      const { element } = window;
      await eventually(() => Boolean(element.querySelector('[data-web-elsewhere]')));
      expect(element.querySelector('[data-web-elsewhere]')!.textContent).toBe(language === 'en' ? 'For now, web search works only in Lumen on a Mac.' : 'Hiện tại, tìm kiếm trên web chỉ có trong Lumen trên máy Mac.');
      expect([element.querySelector('.chat-web'), element.querySelector('[data-web-offer]'), element.querySelector('[role="switch"]'), element.querySelector('#web button')]).toEqual([null, null, null, null]);
    } finally { await window.close(); }
  }, 60_000);

  test('once the project used the web, the models of AI Studio stand grey with that reason, and the others do not', async () => {
    used = true;
    const window = await show(language, ({ ModelHere, WebKept, WebSettings }) => <><WebKept provider="tuturuuu-ai" /><WebSettings /><ModelHere job="ask" id="picker" value={null} onChange={() => {}} /></>);
    try {
      const { element } = window;
      await eventually(() => Boolean(element.querySelector('main > [data-web-kept]')));
      expect(element.querySelector('main > [data-web-kept]')!.textContent).toStartWith(closed);
      expect(element.querySelector('#web [data-web-studio]')!.textContent).toStartWith(closed);
      element.querySelector('#picker')!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
      const option = (name: string) => [...page.document.querySelectorAll('[cmdk-item]')].find((item) => item.getAttribute('title') === `${name}-model`);
      await eventually(() => Boolean(option('tuturuuu-ai') && option('google')));
      expect([option('tuturuuu-ai')!.getAttribute('aria-disabled'), option('google')!.getAttribute('aria-disabled')]).toEqual(['true', 'false']);
      expect(page.document.querySelector('[cmdk-list] [data-web-kept]')!.textContent).toStartWith(closed);
    } finally { await window.close(); }
  }, 60_000);
});
