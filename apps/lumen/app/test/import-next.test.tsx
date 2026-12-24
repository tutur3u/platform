import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { afterEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { IndexStatus } from '../src/embeddings/types';
import type { MindSettings, MindStatus } from '../src/mind/types';
import { browserPage } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const usual = globalThis.fetch;
afterEach(() => { globalThis.fetch = usual; });

const CLOUD = { provider: 'google', label: 'Google Gemini', model: 'gemini-test', place: 'cloud' };
const HERE = { provider: 'ollama', label: 'Ollama', model: 'gemma4:e4b', place: 'device' };
const SETTINGS: MindSettings = { running: true, autonomy: 'ask', recall: true, ai: false, aiChats: false, aiQuestions: false, aiDaily: 10, aiDailyUsd: 1, everywhereUsd: 3, everywhereUnpriced: 30 };

/** The card with this status, or the same on Home or in Settings: its words, its buttons, and what its first button or its switch for AI sends. */
async function shown(ai: object, settings: Partial<MindSettings> = {}, { language = 'en', where = 'card', search }: { language?: 'en' | 'vi'; where?: 'card' | 'home' | 'settings'; search?: Partial<IndexStatus> } = {}) {
  const { I18nProvider, useI18n } = await import('../src/ui/i18n');
  const { WhatComesNext } = await import('../src/ui/routes/explorer/import-next');
  const { BigPicture } = await import('../src/ui/routes/home/brief');
  const { AutopilotSettings } = await import('../src/ui/components/mind-settings');
  const { mindStatusQuery } = await import('../src/ui/mind-api');
  const { importResultQuery } = await import('../src/ui/import-api');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, enabled: false } } });
  client.setQueryData(mindStatusQuery.queryKey, { phase: 'idle', lastPass: null, settings: { ...SETTINGS, ...settings },
    ai: { state: 'off', summaryAt: null, lastError: null, elsewhere: false, provider: 'google', priced: true, usedToday: 0, limit: 10, spent: 0, unpriced: 0, costReached: false, everywhere: { usd: 0, unpriced: 0, reached: false, needs: 0, byNumber: false }, models: { links: CLOUD, other: CLOUD }, ...ai } } as unknown as MindStatus);
  if (where === 'card') client.setQueryData(importResultQuery.queryKey, { result: { read: 2 } } as never);
  if (search) client.setQueryData(['embeddings'], { model: 'test', state: 'ready', ready: 2, total: 2, ...search });
  const sent: unknown[] = [];
  globalThis.fetch = (async (_: unknown, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ jobs: [] }); }) as unknown as typeof fetch;
  function Shown() {
    const { setLanguage, language: now } = useI18n();
    if (now !== language) queueMicrotask(() => setLanguage(language));
    return <><div id="card">{where === 'card' && <WhatComesNext over={false} />}</div><div id="home"><BigPicture brief={null} /></div><div id="settings">{where === 'settings' && <AutopilotSettings />}</div></>;
  }
  const router = createRouter({ routeTree: createRootRoute({ component: Shown }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>));
  const part = place.querySelector(`#${where}`)!;
  const said = { lines: [...part.querySelectorAll('[role="status"] p, li')].map((line) => line.textContent), buttons: [...part.querySelectorAll('button')].map((button) => button.textContent), home: place.querySelector('#home')!.textContent, text: part.textContent };
  await act(async () => { (part.querySelector(where === 'settings' ? '#autopilot-ai [role="switch"]' : 'button') as unknown as HTMLButtonElement | null)?.click(); await Bun.sleep(20); });
  await act(async () => { root.unmount(); place.remove(); });
  return { ...said, sent };
}

test('before a yes the card names who reads, what goes along and both limits, and Start sends just that', async () => {
  const { lines, buttons, sent, home } = await shown({});
  expect(lines).toEqual([
    'Lumen can look for connections between these records and write a short summary.',
    'If you start it, the model reads the records of this project and your profile in the background, also records you add later.',
    expect.stringMatching(/: Your records are sent to Google Gemini\.$/),
    'Most requests in a day for this project: 10. Lumen also stops for the day once they have cost $1.00. The last one can go a little over that.',
    'Stop switches this off for the project until you start it again. If you choose a model from another provider, Lumen asks you first.',
  ]);
  expect(buttons).toEqual(['Start']);
  expect(sent).toEqual([{ ai: true, seen: { readers: [{ provider: 'google', model: 'gemini-test', place: 'cloud' }], aiChats: false, aiDaily: 10, aiDailyUsd: 1 } }]);
  // The card is the only place that asks while it is open.
  expect(home).toBe('');
});

test('it says when chats go along, when there is no limit for the cost, and when none can hold', async () => {
  const line = async (...given: Parameters<typeof shown>) => (await shown(...given)).lines.join('\n');
  expect(await line({}, { aiChats: true })).toContain('It also reads what you write in chats, as you chose before.');
  expect(await line({}, { aiDailyUsd: null })).toContain('Most requests in a day for this project: 10. There is no limit for the cost.');
  const unknown = await line({ priced: false });
  expect(unknown).toContain('Most requests in a day for this project: 10. The price of this model is not known, so only this number limits it, not an amount.');
  expect(unknown).not.toContain('$');
  const both = await line({ models: { links: HERE, other: CLOUD } });
  expect(both).toContain('Your records are sent to Google Gemini.');
  expect(both).toContain('Your records stay on this computer.');
  const here = await line({ models: { links: HERE, other: HERE } });
  expect(here).toContain('Most requests in a day for this project: 10.');
  expect(here).not.toContain('cost');
});

test('the same is said in Vietnamese', async () => {
  const { lines, buttons } = await shown({}, { aiChats: true }, { language: 'vi' });
  expect(lines.join('\n')).toContain('hồ sơ của bạn');
  expect(lines.join('\n')).toContain('Số yêu cầu tối đa mỗi ngày cho dự án này: 10.');
  expect(lines.join('\n')).toContain('Lumen cũng đọc những gì bạn viết trong trò chuyện');
  expect(buttons).toEqual(['Bắt đầu']);
  expect((await shown({ priced: false }, {}, { language: 'vi' })).lines.join('\n')).toContain('Chưa rõ giá của mô hình này');
});

test('after a change of provider it asks again, on the card or on Home, never on both', async () => {
  const card = await shown({ state: 'ask' }, { ai: true });
  expect(card.lines[0]).toBe('Your model is from another provider now, or runs somewhere else. Lumen stopped working in the background until you agree.');
  expect(card.buttons).toEqual(['Go on with this model']);
  expect(card.sent).toMatchObject([{ ai: true, seen: { readers: [{ provider: 'google' }] } }]);
  expect(card.home).toBe('');
  const home = await shown({ state: 'ask' }, { ai: true }, { where: 'home' });
  expect(home.buttons).toEqual(['Go on with this model']);
  expect(home.sent).toEqual(card.sent);
});

test('Home and Settings name who would read before they switch it on, and send just that', async () => {
  for (const where of ['home', 'settings'] as const) {
    const { text, sent } = await shown({}, {}, { where });
    expect(text).toContain('Your records are sent to Google Gemini.');
    expect(sent).toEqual([{ ai: true, seen: { readers: [{ provider: 'google', model: 'gemini-test', place: 'cloud' }], aiChats: false, aiDaily: 10, aiDailyUsd: 1 } }]);
    const both = await shown({ models: { links: HERE, other: CLOUD } }, {}, { where, language: 'vi' });
    expect(both.text).toContain('Bản ghi được gửi đến Google Gemini.');
    expect(both.text).toContain('Bản ghi ở lại trên máy này.');
    expect(both.sent).toMatchObject([{ seen: { readers: [{ provider: 'google' }, { provider: 'ollama', place: 'device' }] } }]);
    // A server in the network is named with its address, and the answer says which one was read.
    const near = { ...HERE, place: 'network', address: '192.0.2.7:11434' };
    const server = await shown({ models: { links: near, other: near } }, {}, { where });
    expect(server.text).toContain('192.0.2.7:11434');
    expect(server.sent).toMatchObject([{ seen: { readers: [{ provider: 'ollama', place: 'network', address: '192.0.2.7:11434' }] } }]);
  }
  // The profile always goes along, and what is written in chats only when that was chosen before.
  const home = async (aiChats: boolean, language?: 'vi') => (await shown({}, { aiChats }, { where: 'home', language })).text;
  expect(await home(false)).toContain('Your profile goes along.');
  expect(await home(false)).not.toContain('chats');
  expect(await home(true)).toContain('It also reads what you write in chats');
  expect(await home(true, 'vi')).toContain('Hồ sơ của bạn cũng được gửi kèm. Lumen cũng đọc những gì bạn viết trong trò chuyện');
  expect((await shown({}, {}, { where: 'settings' })).text).toContain('Your profile goes along.');
  // Switching it off is no yes and names nothing.
  expect((await shown({ state: 'ready' }, { ai: true }, { where: 'settings' })).sent).toEqual([{ ai: false }]);
});

test('a key that is missing is still named once its line in the list of running work was put away', async () => {
  const { text, buttons } = await shown({ state: 'needs_key' }, { ai: true });
  expect(text).toContain("Waits for the model's saved key.");
  expect(text).not.toContain('They start in a moment.');
  expect(buttons).toHaveLength(2);
  expect(buttons[1]).toBe('Stop');
});

test('a request that failed keeps saying so once its line was put away, and can be tried again or stopped', async () => {
  const { text, buttons, sent } = await shown({ state: 'ready', lastError: 'provider_auth' }, { ai: true });
  expect(text).toContain('The provider refused your key.');
  expect(text).not.toContain('They start in a moment.');
  expect(buttons).toEqual(['Try again', 'Stop']);
  expect(sent).toEqual([{ id: 'think', action: 'retry' }]);
});

const besideSwitch = async (search: Partial<IndexStatus>, language: 'en' | 'vi' = 'en') => (await shown({}, {}, { where: 'settings', search, language })).text!;
const GOOGLE = 'Search by meaning with Google';

test('beside the switch for background AI stands the search with Google that it does not stop', async () => {
  expect(await besideSwitch({ provider: 'google' })).toContain('Turning background AI off doesn’t stop this search.');
  expect(await besideSwitch({ provider: 'google' }, 'vi')).toContain('Tắt AI chạy nền không dừng cách tìm kiếm này.');
  for (const provider of ['builtin', 'off', 'ollama'] as const) expect(await besideSwitch({ provider })).not.toContain(GOOGLE);
});

test('it stands there while the first index with Google is built and another one, or none, is still in use', async () => {
  const next = { provider: 'google', model: 'test', state: 'indexing', ready: 1, total: 9 } as const;
  for (const provider of ['off', 'builtin'] as const) expect(await besideSwitch({ provider, next })).toContain(GOOGLE);
});

test('it does not stand there once the agreement has ended and nothing goes to Google, though it is still the choice', async () => {
  expect(await besideSwitch({ provider: 'google', state: 'unavailable', reason: 'embeddings_consent_required' })).not.toContain(GOOGLE);
  // Another trouble passes, and then records go there again.
  expect(await besideSwitch({ provider: 'google', state: 'unavailable', reason: 'embeddings_timeout' })).toContain(GOOGLE);
});
