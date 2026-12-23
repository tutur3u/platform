import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelJobs } from '../src/ui/components/model-jobs';
import { VoiceControls } from '../src/ui/components/voice-controls';
import { VoiceSettings } from '../src/ui/components/voice-settings';
import { I18nProvider } from '../src/ui/i18n';
import { en } from '../src/ui/i18n/en';
import { settingsQuery } from '../src/ui/settings-api';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
const page = Object.getOwnPropertyDescriptor(globalThis, 'window');
const noWindow = () => { if (page) Object.defineProperty(globalThis, 'window', page); else Reflect.deleteProperty(globalThis, 'window'); };
afterEach(() => { noWindow(); restore(); });

async function render(part: () => ReactNode, publicApp: boolean) {
  restore();
  restore = pretendBrowser('en');
  const client = new QueryClient();
  client.setQueryData(settingsQuery.queryKey, { values: {} } as never);
  const router = createRouter({ routeTree: createRootRoute({ component: part }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  const page = <I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>;
  if (publicApp) Object.defineProperty(globalThis, 'window', { configurable: true, value: { lumenDesktop: {} } });
  try { return renderToStaticMarkup(page); } finally { noWindow(); }
}

const chat = () => <><p>chat</p><VoiceControls threadId="a-chat" review={false} room={100} disabled={false} onText={() => {}} /></>;

test('Dictate and Talk are offered in a browser, and nowhere in the public Mac app', async () => {
  for (const [name, part, shown, stays] of [
    ['chat', chat, `aria-label="${en['settings.tab.voice']}"`, '<p>chat</p>'],
    ['settings', () => <><p>chats</p><VoiceSettings /></>, 'id="voice"', '<p>chats</p>'],
    ['models', () => <ModelJobs />, en['models.voiceSettings'], 'id="guide-embeddings"'],
  ] as const) {
    const [browser, app] = [await render(part, false), await render(part, true)];
    expect([name, browser.includes(shown), browser.includes(stays)]).toEqual([name, true, true]);
    expect([name, app.includes(shown), app.includes(stays)]).toEqual([name, false, true]);
  }
});
