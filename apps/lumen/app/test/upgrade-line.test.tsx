import { afterAll, afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { UpgradeStatus } from '../src/ui/components/upgrade-row';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { browserPage, rest } from './browser-page';

const requests: string[] = [];
const page = browserPage(async (url) => { requests.push(String(url)); return Response.json({ error: 'not_found' }, { status: 404 }); });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** Other test files share this page, so what the Mac app gives it goes again at the end. */
const given = ['lumenHolding', 'lumenOccupied', 'lumenDesktop'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
afterAll(() => {
  for (const [name, before] of given) if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name);
});
let close = async () => {};
afterEach(async () => { await close(); close = async () => {}; });

const offered = { phase: 'offered', done: 0, size: 171_000_000, shown: false, missing: 0, notCopied: false, mayHave: false } as const;

async function open(status: UpgradeStatus, moved: { data: 'stays'; shown: boolean } | null = null, opens = true) {
  const did: string[] = [];
  const bridge = {
    onStatus: () => () => {}, getStatus: async () => status,
    start: async () => { did.push('start'); return status; }, shown: async () => { did.push('shown'); return status; }, open: async () => { did.push('open'); return opens; },
  };
  Object.assign(page.document, { hasFocus: () => true });
  Object.assign(page, { lumenHolding: async () => '', lumenOccupied: async () => false,
    lumenDesktop: { onStatus: () => () => {}, getStatus: async () => ({ version: '0.7.1', automatic: true, phase: 'current', next: null, moved }), upgrade: bridge } });
  const [{ UpgradeLine }, { UpgradeRow }, { I18nProvider }] = await Promise.all([import('../src/ui/components/upgrade-line'), import('../src/ui/components/upgrade-row'), import('../src/ui/i18n')]);
  const root = createRootRoute({ component: () => <><section><UpgradeRow bridge={bridge} /></section><UpgradeLine onOpen={() => did.push('settings')} /></> });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ['/'] }), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const view = createRoot(place as unknown as Element);
  close = () => act(async () => { view.unmount(); place.remove(); });
  await act(async () => { view.render(<QueryClientProvider client={new QueryClient()}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>); await rest(100); });
  // The answer about the upgrade may come just after the page was drawn, so the row is waited for wherever there is one.
  const row = () => place.querySelector('section')!;
  for (let tries = 0; status && tries < 100 && !row().textContent; tries++) await act(() => rest());
  const line = () => place.querySelector('[data-moved]');
  return {
    did, line, row,
    /** The app is asked several things before the line may appear. */
    appears: async () => { for (let tries = 0; tries < 100 && !line(); tries++) await act(() => rest()); expect(line()?.textContent).toContain(en['toTuturuuu.line']); },
    press: (where: 'section' | '[data-moved]', words: string) => act(async () => { ([...place.querySelectorAll(`${where} button`)].find((button) => button.textContent === words) as unknown as HTMLButtonElement).click(); await rest(); }),
  };
}

test('one press on the line starts the upgrade, shows Settings and never brings the line back', async () => {
  const app = await open(offered);
  await app.appears();
  expect(app.line()?.textContent).toContain('Lumen closes');
  // Both places can start it, so both say this before the press.
  for (const place of [app.line(), app.row()]) expect(place?.textContent).toContain("Tuturuuu only copies your data if you haven't added or changed anything in Lumen inside Tuturuuu yet. If you have, even if you deleted it again, nothing is copied, joined or overwritten, and you can go on using Lumen here. We plan to let a later version of Tuturuuu bring your data over.");
  for (const place of [app.line(), app.row()]) expect(place?.textContent).toContain('Your Lumen data is not encrypted in Tuturuuu, just as in Lumen today. Anyone who can open the files of your Mac account can read it.');
  expect(app.line()?.textContent).toContain('the data here stays as it is');
  expect(app.did).toEqual([]);
  await app.press('[data-moved]', en['toTuturuuu.button']);
  expect(app.did.sort()).toEqual(['settings', 'shown', 'start']);
  expect(app.line()).toBeNull();
});

test('before the press both places say when Tuturuuu may already have data, and only then', async () => {
  for (const mayHave of [true, false]) {
    const app = await open({ ...offered, mayHave });
    await app.appears();
    for (const place of [app.line(), app.row()]) {
      expect(place?.textContent?.includes(en['toTuturuuu.mayHave'])).toBe(mayHave);
      expect(place?.textContent).toContain(en['toTuturuuu.onlyUnused']);
    }
    expect(app.row().querySelector('button')!.hasAttribute('disabled')).toBe(false);
    await close();
  }
});

test('Later only closes the line, and the button stays in Settings', async () => {
  const app = await open(offered);
  await app.appears();
  await app.press('[data-moved]', en['moved.later']);
  expect(app.did).toEqual(['shown']);
  expect(app.line()).toBeNull();
  await app.press('section', en['toTuturuuu.button']);
  expect(app.did).toEqual(['shown', 'start']);
});

test('without an offer there is nothing, and the line waits for the notice and comes once', async () => {
  const none = await open(null);
  expect([none.row().textContent, none.line()]).toEqual(['', null]);
  await close();
  for (const [status, moved] of [[{ ...offered, shown: true }, null], [offered, { data: 'stays', shown: false }], [{ ...offered, phase: 'downloading' }, null]] as const) {
    const app = await open(status, moved);
    await act(() => rest(300));
    expect(app.line()).toBeNull();
    expect(app.row().textContent).toContain(en['toTuturuuu.button']);
    await close();
  }
});

test('every step says what happens, and only a step that waits for the person can be pressed', async () => {
  for (const [status, words, free] of [
    [offered, en['toTuturuuu.offered'], true], [{ ...offered, phase: 'downloading', done: 42 }, '42%', false], [{ ...offered, phase: 'checking' }, en['toTuturuuu.checking'], false],
    [{ ...offered, phase: 'waiting' }, en['toTuturuuu.waiting'], false], [{ ...offered, phase: 'failed' }, en['toTuturuuu.failed'], true], [{ ...offered, phase: 'later' }, en['toTuturuuu.later'], true],
    [{ ...offered, phase: 'older' }, en['toTuturuuu.older'], true], [{ ...offered, phase: 'space', missing: 2_100_000_000 }, '3 GB', true], [{ ...offered, notCopied: true }, en['toTuturuuu.notCopied'], true],
  ] as const) {
    const app = await open(status);
    expect(app.row().textContent).toContain(words);
    expect(app.row().textContent).toContain('171 MB');
    expect([words, app.row().querySelector('button')!.hasAttribute('disabled')]).toEqual([words, !free]);
    await close();
  }
});

test('after a copy that did not happen it says why trying again may not help, and what a press does', async () => {
  const app = await open({ ...offered, shown: true, notCopied: true });
  for (const words of [en['toTuturuuu.notCopied'], en['toTuturuuu.whyNot'], '171 MB', en['toTuturuuu.readable']]) expect(app.row().textContent).toContain(words);
  expect(app.row().textContent).not.toContain(en['toTuturuuu.onlyUnused']);
});

test('after the copy it says what stays here and opens Tuturuuu, without a second upgrade', async () => {
  const app = await open({ phase: 'copied', at: Date.parse('2026-12-25T06:00:00Z') });
  expect(app.row().textContent).toContain(en['toTuturuuu.stays']);
  expect(app.row().textContent).not.toContain(en['toTuturuuu.button']);
  expect(app.line()).toBeNull();
  await app.press('section', en['toTuturuuu.openNow']);
  expect(app.did).toEqual(['open']);
});

test('inside Tuturuuu, which gives the page no way to upgrade, there is no button, no line and no question about one', async () => {
  const never = () => new Promise<never>(() => {});
  const answers = async () => ({ version: '0.7.2', automatic: true, phase: 'current' as const, next: null, moved: null });
  let looks = 0;
  const upgrade = { onStatus: () => { looks++; return () => {}; }, getStatus: async () => { looks++; return offered; }, start: async () => offered, shown: async () => offered, open: async () => true };
  // What Tuturuuu gives the page. Then the same with an answer, so only the missing part can keep the offer away. Last with that part, where all of it appears.
  const theirs = { onStatus: () => () => {}, getStatus: never, check: never, automatic: never, install: async () => false, seen: never };
  for (const [bridge, there] of [[theirs, false], [{ ...theirs, getStatus: answers }, false], [{ ...theirs, getStatus: answers, upgrade }, true]] as const) {
    looks = 0;
    requests.length = 0;
    Object.assign(page.document, { hasFocus: () => true });
    Object.assign(page, { lumenHolding: async () => '', lumenOccupied: async () => false, lumenDesktop: bridge });
    const [{ UpgradeLine }, { UpdatesSection }, { I18nProvider }] = await Promise.all([import('../src/ui/components/upgrade-line'), import('../src/ui/components/settings-updates'), import('../src/ui/i18n')]);
    const client = new QueryClient();
    const router = createRouter({ routeTree: createRootRoute({ component: () => <><section><UpdatesSection /></section><UpgradeLine onOpen={() => {}} /></> }), history: createMemoryHistory({ initialEntries: ['/'] }), origin: 'http://localhost' });
    await router.load();
    const place = page.document.createElement('div');
    page.document.body.append(place);
    const view = createRoot(place as unknown as Element);
    close = () => act(async () => { view.unmount(); place.remove(); });
    await act(async () => { view.render(<QueryClientProvider client={client}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>); await rest(there ? 100 : 1000); });
    for (let tries = 0; there && tries < 100 && !place.querySelector('[data-moved]'); tries++) await act(() => rest());
    expect(place.textContent).toContain(en['desktopUpdate.automatic']);
    expect([there, place.textContent!.includes(en['toTuturuuu.button']), Boolean(place.querySelector('[data-moved]')), looks > 0]).toEqual([there, there, there, there]);
    const asked = client.getQueryState(['desktop-upgrade']);
    if (!there) expect([asked?.fetchStatus, asked?.fetchFailureCount, asked?.data]).toEqual(['idle', 0, undefined]);
    expect(requests.filter((url) => /upgrade|tuturuuu\.com/.test(url))).toEqual([]);
    await close();
    close = async () => {};
  }
  // Tuturuuu takes only the program that is made from src. The offer's address and all that asks for it are in the Mac app's own files.
  const src = join(import.meta.dir, '../src'), address = /download\/upgrade|lumen-upgrade 1/;
  expect(readFileSync(join(src, '../desktop/upgrade.cjs'), 'utf8')).toMatch(address);
  expect(readFileSync(join(src, '../desktop/offer.cjs'), 'utf8')).toMatch(address);
  for (const name of readdirSync(src, { recursive: true }).map(String)) if (/\.(?:tsx?|m?js|json)$/.test(name)) expect([name, address.test(readFileSync(join(src, name), 'utf8'))]).toEqual([name, false]);
});

test('both languages fill in the same values', () => {
  const values = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
  const keys = (Object.keys(en) as (keyof typeof en)[]).filter((key) => key.startsWith('toTuturuuu.'));
  expect(keys.length).toBeGreaterThan(15);
  for (const key of keys) {
    expect([key, values(vi[key])]).toEqual([key, values(en[key])]);
    expect(vi[key]).not.toBe(en[key]);
  }
});
