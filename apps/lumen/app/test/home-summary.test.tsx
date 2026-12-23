import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { BriefView, MindStatus } from '../src/mind/types';
import { browserPage } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const model = { provider: 'ollama', model: 'gemma4:e4b', place: 'device' };
const EMPTY: BriefView = { lead: '', points: [], questions: ['Who feeds it?'], model: 'm', ts: 1 };

/** What Home shows in place of a summary while the status is this. */
async function shown(brief: BriefView | null, ai: Partial<MindStatus['ai']>, language: 'en' | 'vi' = 'en') {
  const { I18nProvider, useI18n } = await import('../src/ui/i18n');
  const { BigPicture } = await import('../src/ui/routes/home/brief');
  const { mindStatusQuery } = await import('../src/ui/mind-api');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, enabled: false } } });
  client.setQueryData(mindStatusQuery.queryKey, { phase: 'idle', lastPass: null, settings: { running: true },
    ai: { state: 'ready', summaryAt: Date.now() + 30_000, lastError: null, elsewhere: false, provider: 'ollama', models: { links: model, other: model }, ...ai } } as unknown as MindStatus);
  function Shown() {
    const { setLanguage, language: now } = useI18n();
    if (now !== language) queueMicrotask(() => setLanguage(language));
    return <BigPicture brief={brief} />;
  }
  const router = createRouter({ routeTree: createRootRoute({ component: Shown }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><RouterProvider router={router as never} /></I18nProvider></QueryClientProvider>));
  const said = { text: place.querySelector('[role="status"]')?.textContent ?? '', all: place.textContent ?? '', buttons: [...place.querySelectorAll('button')].map((button) => button.textContent) };
  await act(async () => { root.unmount(); place.remove(); });
  return said;
}

test('a summary is promised only when one can come', async () => {
  expect((await shown(null, {})).text).toBe('A new summary comes in about a minute.');
  // Ollama passes the model on: it is tried every minute, but nothing is ever sent.
  const elsewhere = { elsewhere: true, lastError: 'local_model_elsewhere' };
  for (const ai of [elsewhere, { ...elsewhere, summaryAt: null }, { ...elsewhere, state: 'waiting' as const }]) {
    const said = await shown(null, ai);
    expect(said.text).toBe('Ollama passes gemma4:e4b on to another computer, so Lumen sends it nothing and no summary comes. Choose another model.');
    expect(said.buttons).toEqual(['Choose a model']);
  }
  expect((await shown(null, elsewhere, 'vi')).text).toContain('Ollama chuyển gemma4:e4b sang máy khác');
  // After any other failure the time of the next try is said, also in its last minute.
  const failed = await shown(null, { lastError: 'provider_unreachable' });
  expect(failed.text).toMatch(/^The last try did not finish\. The next one comes at about .+\.$/);
  // Switched off, the offer stands whatever happened before.
  expect((await shown(null, { ...elsewhere, state: 'off' })).text).toContain('Sends records to your default model');
});

test('a summary with nothing left to say gives way to a line, and says so in both languages', async () => {
  const gone = await shown(EMPTY, { summaryAt: null });
  expect(gone.text).toBe('What the last summary was about is deleted. The next one comes after a few more changes.');
  expect(gone.all).not.toContain('Written by');
  // Nothing new to read, so a try would do nothing.
  expect(gone.buttons).toEqual([]);
  expect((await shown(EMPTY, { summaryAt: null }, 'vi')).text).toContain('đã bị xóa');
  expect((await shown(EMPTY, {})).text).toBe('A new summary comes in about a minute.');
  expect((await shown(null, { summaryAt: null })).buttons).toEqual(['Try now']);
  for (const brief of [{ ...EMPTY, lead: 'The lamps are missing.' }, { ...EMPTY, points: [{ topic: 'Lamps', text: 'Two are missing.', record: null }] }]) {
    expect((await shown(brief, { summaryAt: null })).all).toContain('missing.');
  }
});
