import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import { type Switch, SWITCHES } from '../src/switches';
import { browserPage, eventually, rest } from './browser-page';
import { memoryKeychain, temporaryHome } from './helpers';

const switches = SWITCHES as Record<Switch, boolean>;
const before = { ...SWITCHES };
const asked: { path: string; body?: string }[] = [];
const page = browserPage(async (url, init) => {
  asked.push({ path: `${init?.method ?? 'GET'} ${url}`, body: init?.body as string | undefined });
  if (String(url) === '/api/voice/transcribe') return Response.json({ text: 'What was said' });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => { Object.assign(switches, before); asked.length = 0; for (const end of cleanup.splice(0).reverse()) await end(); });

test('no recording is started, looked at, kept or listed, whatever a request or a setting says, and nothing is on the disk', async () => {
  switches.voiceKeep = false;
  const temporary = temporaryHome();
  const app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  cleanup.push(temporary.cleanup, () => app.close());
  for (const name of ['voiceKeep', 'switches.voiceKeep', 'switch.voiceKeep', 'features.voiceKeep']) app.store.setSetting(name, 'true');
  const own = app.routes.filter(({ path }) => /^\/api\/voice\/(?:recordings|kept)(?:\/|$)/.test(path));
  expect(own.length).toBeGreaterThan(14);
  for (const { method, path } of own) {
    const request = new Request(`http://localhost${path.replace(':id', crypto.randomUUID())}?window=one&voiceKeep=true`, { method,
      ...(method === 'POST' && { body: '{}', headers: { 'content-type': 'application/json' } }) });
    await expect(Promise.resolve().then(() => dispatch(app.routes, request))).rejects.toMatchObject({ code: 'not_found' });
  }
  expect(existsSync(join(temporary.home, 'voice'))).toBe(false);
});

test('the page shows and asks for no recordings', async () => {
  const [{ KeptRecordings, MessageRecordings }, { keptQuery }, { I18nProvider }, { useLeftovers }] = await Promise.all([
    import('../src/ui/components/kept-recordings'), import('../src/ui/voice-kept-api'), import('../src/ui/i18n'), import('../src/ui/leftovers'),
  ]);
  const client = new QueryClient();
  client.setQueryData(keptQuery.queryKey, { recordings: [{ id: 'one', at: 1, seconds: 2, chat: 'a', turn: 'one', bytes: 3 }], waiting: [], bytes: 3, days: null } as never);
  const drawn = (node: ReactNode) => renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>{node}</I18nProvider></QueryClientProvider>);
  switches.voiceKeep = false;
  expect(drawn(<><KeptRecordings /><MessageRecordings turn="one" /></>)).toBe('');
  const { createRoot } = await import('react-dom/client');
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  const Left = () => <p>{useLeftovers().length}</p>;
  app.render(<Left />);
  cleanup.push(async () => { app.unmount(); await rest(); });
  await rest(50);
  expect(asked).toEqual([]);
});

test('dictating with Google stays in the page, names five minutes, and goes as one request after Send', async () => {
  switches.voiceKeep = false;
  const put = (on: object, name: string, value: unknown) => {
    const found = Object.getOwnPropertyDescriptor(on, name);
    Object.defineProperty(on, name, { value, configurable: true, writable: true });
    cleanup.push(() => { if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name); });
  };
  put(globalThis, 'FileReader', class { result = 'data:audio/wav;base64,UklGRg=='; onload?: () => void; readAsDataURL() { setTimeout(() => this.onload!(), 0); } });
  const track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} };
  const ear: { onaudioprocess?: ((event: unknown) => void) | null } = {};
  put(navigator, 'mediaDevices', { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) });
  put(globalThis, 'AudioContext', class {
    sampleRate = 16_000;
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return Object.assign(ear, { connect() {}, disconnect() {} }); }
    async resume() {}
    async close() {}
  });
  const [{ createRoot }, { VoiceDictation }, { I18nProvider }, router] = await Promise.all([
    import('react-dom/client'), import('../src/ui/components/voice-dictation'), import('../src/ui/i18n'), import('@tanstack/react-router'),
  ]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = page.document.getElementById('root')!;
  const app = createRoot(root as unknown as Element);
  const said: string[] = [];
  const component = () => <VoiceDictation disabled={false} onText={(text) => said.push(text)} onKeep={() => {}} onReady={() => {}} onRecord={() => {}} leave={() => {}} done={() => {}} />;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component }), history: router.createMemoryHistory() });
  app.render(<I18nProvider><QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></QueryClientProvider></I18nProvider>);
  cleanup.push(async () => { app.unmount(); await rest(); client.clear(); });
  const press = async (name: string) => {
    const find = () => [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === name);
    await eventually(() => Boolean(find()) && !find()!.hasAttribute('disabled'));
    find()!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }) as never);
  };
  await eventually(() => root.textContent!.includes('Audio stays in this page until you choose Send to Google.'));
  expect(root.textContent).not.toContain('as long as you like');
  await press('Record');
  await eventually(() => root.textContent!.includes('/ 5:00') && Boolean(ear.onaudioprocess));
  ear.onaudioprocess!({ inputBuffer: { getChannelData: () => new Float32Array(16_000).fill(0.2), sampleRate: 16_000, duration: 1, length: 16_000, numberOfChannels: 1 } });
  await press('Stop');
  await eventually(() => root.textContent!.includes('Send to Google') && !root.textContent!.includes('/ 5:00'));
  expect(asked.filter(({ path }) => path.includes('/recordings') || path.startsWith('POST'))).toEqual([]);
  await press('Send to Google');
  await eventually(() => asked.some(({ path }) => path === 'POST /api/voice/transcribe'));
  expect(asked.filter(({ path }) => path.startsWith('POST')).map(({ path }) => path)).toEqual(['POST /api/voice/transcribe']);
  await press('Add to message');
  expect(said).toEqual(['What was said']);
});
