// What the switch and the card for the web say has to be true: with a second window, another model, and while Lumen has not answered. Everything is invented.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { browserPage, eventually, rest } from './browser-page';

const CHAT = '7f0c6f0e-0000-4000-8000-0000000000b4';
let on = false, key = false;
let answer: () => Response | Promise<Response>;
const status = () => Response.json({ on, here: false, key, daily: 60, today: { credits: 0, searches: 0, pages: 0 } });
const settings = () => Response.json({ values: { 'web.enabled': on } });
let saves = 0;
const tool = { capabilities: ['tool-use'] };
const page = browserPage(async (url, init) => {
  const path = String(url);
  if (path === '/api/settings' && init?.method === 'PUT') { saves += 1; on = (JSON.parse(String(init.body)) as { values: Record<string, unknown> }).values['web.enabled'] === true; return settings(); }
  if (path === '/api/settings') return settings();
  if (path === '/api/web') return answer();
  if (path === '/api/models/catalog') return Response.json({ updatedAt: 1, models: [{ provider: 'google', model: 'gemini-helium', ...tool }, { provider: 'google', model: 'gemini-plain', capabilities: [] }] });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const ownEvent = globalThis.CustomEvent;
beforeAll(() => { globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent; });
afterAll(() => { globalThis.CustomEvent = ownEvent; });
beforeEach(() => { on = key = false; saves = 0; answer = status; });

const google = { id: 'google', label: 'Google', defaultModel: 'gemini-helium', ready: true, local: false, canAnswer: true, checking: false };
const press = (target: { dispatchEvent: (event: Event) => boolean } | null | undefined) => target!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
type Parts = typeof import('../src/ui/components/web-switch');

/** One window with a cache of its own. */
async function open(make: (parts: Parts) => ReactNode) {
  const [{ createRoot }, query, router, { I18nProvider }, parts] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/i18n'), import('../src/ui/components/web-switch'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000, refetchOnWindowFocus: false } } });
  client.setQueryData(['settings'], await settings().json());
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: () => <main>{make(parts)}</main> }), history: router.createMemoryHistory() });
  const element = page.document.body.appendChild(page.document.createElement('div'));
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  await eventually(() => Boolean(element.querySelector('main')));
  await rest(60);
  const named = (key: keyof typeof en) => [...element.querySelectorAll('button')].find((item) => item.textContent === en[key]);
  return { client, element, named, web: () => element.querySelector('.chat-web')!, card: () => element.querySelector('[data-web-offer]'), close: async () => { app.unmount(); await rest(60); client.clear(); element.remove(); } };
}
const box = ({ WebSwitch }: Parts, disabled = false) => <WebSwitch provider={google as never} model="gemini-helium" scope={{ kind: 'all' }} disabled={disabled} />;
const pressed = (window: { web: () => Element }) => window.web().getAttribute('aria-pressed');

/** Draws again with another value, as the page does. */
function changing<T>(first: T, draw: (value: T, parts: Parts) => ReactNode) {
  let set = (_: T) => {};
  const make = async (parts: Parts) => { const { useState } = await import('react'); return function Part() { const [value, change] = useState(first); set = change; return <>{draw(value, parts)}</>; }; };
  return { set: (value: T) => set(value), open: async () => { const Part = await make(await import('../src/ui/components/web-switch')); return open(() => <Part />); } };
}

describe('the web is turned on somewhere else', () => {
  test('in a second window beside this one: both say so at once', async () => {
    const [one, two] = [await open(box), await open(box)];
    try {
      await eventually(() => pressed(one) === 'false' && pressed(two) === 'false');
      press(one.web());
      await eventually(() => Boolean(page.document.querySelector('[role="alertdialog"]')));
      press([...page.document.querySelectorAll('[role="alertdialog"] button')].find((item) => item.textContent === en['webSwitch.turnOn']) as never);
      await eventually(() => pressed(one) === 'true');
      await eventually(() => pressed(two) === 'true');
    } finally { await one.close(); await two.close(); }
  }, 60_000);

  test('by something that tells nobody: this window sees it when the person comes to it', async () => {
    const window = await open(box);
    try {
      await eventually(() => pressed(window) === 'false');
      on = true;
      page.dispatchEvent(new page.Event('focus'));
      await eventually(() => pressed(window) === 'true');
    } finally { await window.close(); }
  }, 60_000);

  test('and nobody comes to the window: a question that goes, and its answer, correct the switch', async () => {
    const resting = changing(false, (disabled, parts) => box(parts, disabled));
    const window = await resting.open();
    try {
      await eventually(() => pressed(window) === 'false');
      on = true;
      resting.set(true);
      await eventually(() => pressed(window) === 'true');
      on = false;
      resting.set(false);
      await eventually(() => pressed(window) === 'false');
    } finally { await window.close(); }
  }, 60_000);
});

describe('the card knows who answers next', () => {
  test.each([['a model on this computer', 'ollama', 'small'], ['a model without tools', 'google', 'gemini-plain']])('%s: it says so and offers nothing', async (_, provider, model) => {
    const target = changing({ provider: 'google', model: 'gemini-helium' }, (value, { WebOfferCard }) => <WebOfferCard threadId={CHAT} target={value} disabled={false} onAgain={() => {}} />);
    const window = await target.open();
    try {
      await eventually(() => Boolean(window.named('webSwitch.turnOnAsk')));
      target.set({ provider, model });
      await eventually(() => window.card()?.textContent === en['webSwitch.model']);
      expect(window.element.querySelectorAll('[data-web-offer] button')).toHaveLength(0);
      // Also while the web is on already.
      on = true;
      page.dispatchEvent(new page.Event('focus'));
      await rest(100);
      expect(window.card()!.textContent).toBe(en['webSwitch.model']);
      target.set({ provider: 'google', model: 'gemini-helium' });
      await eventually(() => Boolean(window.named('webSwitch.again')));
    } finally { await window.close(); }
  }, 60_000);

  test('the switch goes by the same list', async () => {
    const window = await open(({ WebSwitch }) => <WebSwitch provider={google as never} model="gemini-plain" scope={{ kind: 'all' }} disabled={false} />);
    try {
      await eventually(() => window.web().getAttribute('title') === en['webSwitch.model']);
      expect(window.web().hasAttribute('disabled')).toBe(true);
    } finally { await window.close(); }
  }, 60_000);
});

describe('nothing is said about the price, and nothing can be pressed', () => {
  const both = (parts: Parts) => <>{box(parts)}<parts.WebOfferCard threadId={CHAT} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} /></>;
  const silent = (window: Awaited<ReturnType<typeof open>>) => {
    expect(window.element.textContent).not.toContain(en['webSwitch.free']);
    expect(window.named('webSwitch.turnOnAsk')).toBeUndefined();
    expect(window.web().hasAttribute('disabled')).toBe(true);
    expect([pressed(window), window.web().getAttribute('title')]).toEqual([null, en['webSwitch.unknown']]);
  };
  test('while Lumen has not answered', async () => {
    let go = () => {};
    const waits = new Promise<void>((done) => { go = done; });
    answer = async () => { await waits; return status(); };
    const window = await open(both);
    try {
      silent(window);
      expect(window.card()).toBeNull();
      go();
      await eventually(() => Boolean(window.named('webSwitch.turnOnAsk')));
      expect(window.card()!.textContent).toContain(en['webSwitch.free']);
      expect(pressed(window)).toBe('false');
    } finally { go(); await window.close(); }
  }, 60_000);

  test('when that failed, until it works again', async () => {
    answer = () => Response.json({ error: 'internal' }, { status: 500 });
    const window = await open(both);
    try {
      await eventually(() => window.card()?.getAttribute('data-web-offer') === 'unknown');
      silent(window);
      answer = status;
      press(window.named('conversation.retry'));
      await eventually(() => Boolean(window.named('webSwitch.turnOnAsk')));
      // It fails later: what was known is no longer sure.
      answer = () => Response.json({ error: 'internal' }, { status: 500 });
      page.dispatchEvent(new page.Event('focus'));
      await eventually(() => window.card()?.getAttribute('data-web-offer') === 'unknown');
      silent(window);
      expect(saves).toBe(0);
    } finally { await window.close(); }
  }, 60_000);
});

describe('a key that is saved while the card stands there makes a search cost something', () => {
  const card = ({ WebOfferCard }: Parts) => <WebOfferCard threadId={CHAT} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} />;
  const costs = (text?: string | null) => Boolean(text?.includes('2 credits for a search')) && !text!.includes(en['webSwitch.free']);
  const free = async (window: Awaited<ReturnType<typeof open>>) => { await eventually(() => Boolean(window.card()?.textContent?.includes(en['webSwitch.free']))); /* Longer than a press on a new card is left out. */ await rest(700); };

  test('every window says so, and a press before that turns nothing on', async () => {
    const { refreshAfterKeyChange } = await import('../src/ui/keys-api');
    const [one, two] = [await open(card), await open(card)];
    let go = () => {};
    try {
      await free(one);
      await free(two);
      key = true;
      const waits = new Promise<void>((done) => { go = done; });
      answer = async () => { await waits; return status(); };
      const done = refreshAfterKeyChange(one.client);
      press(one.named('webSwitch.turnOnAsk'));
      await rest(100);
      go();
      await done;
      await eventually(() => costs(one.card()?.textContent) && costs(two.card()?.textContent));
      await rest(100);
      expect([saves, on]).toEqual([0, false]);
      await rest(700);
      press(one.named('webSwitch.turnOnAsk'));
      await eventually(() => on);
    } finally { go(); await one.close(); await two.close(); }
  }, 60_000);

  test('and when nobody said so, the press finds it: on the card and in the question', async () => {
    const window = await open((parts) => <>{box(parts)}{card(parts)}</>);
    const dialog = () => page.document.querySelector('[role="alertdialog"]');
    const yes = () => [...dialog()!.querySelectorAll('button')].find((item) => item.textContent === en['webSwitch.turnOn']);
    try {
      await free(window);
      key = true;
      press(window.named('webSwitch.turnOnAsk'));
      await eventually(() => costs(window.card()?.textContent));
      await rest(100);
      expect(saves).toBe(0);
      press(window.web());
      await eventually(() => Boolean(dialog()));
      key = false;
      press(yes());
      await eventually(() => Boolean(dialog()?.textContent?.includes(en['webSwitch.free'])));
      await rest(100);
      expect(saves).toBe(0);
      press(yes());
      await eventually(() => on && !dialog());
      expect(saves).toBe(1);
    } finally { await window.close(); }
  }, 60_000);
});

test('what stays here is said in the words of Settings, in both languages', async () => {
  const window = await open(({ WebOfferCard }) => <WebOfferCard threadId={CHAT} target={{ provider: 'google', model: 'gemini-helium' }} disabled={false} onAgain={() => {}} />);
  try {
    await eventually(() => Boolean(window.named('webSwitch.turnOnAsk')));
    const words = en['web.set.leavesNever'];
    // In front, and not only in the part that has to be opened.
    expect([...window.element.querySelectorAll('.web-terms > ul > li')].map((item) => item.textContent)).toContain(words);
    expect(window.card()!.textContent!.split(words)).toHaveLength(2);
  } finally { await window.close(); }
  for (const texts of [en, vi]) expect(Object.entries(texts).filter(([key]) => key.startsWith('webSwitch.')).map(([, text]) => text).join('\n')).not.toMatch(/Words you did not write wait|Những từ bạn không viết sẽ chờ/);
}, 60_000);
