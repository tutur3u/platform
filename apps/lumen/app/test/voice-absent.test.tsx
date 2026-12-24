import { afterEach, expect, test } from 'bun:test';
import { browserPage, eventually, rest } from './browser-page';

const MODEL = 'cohere-transcribe-2-nano';
let supported = false;
const page = browserPage(async (url) => String(url) === '/api/voice/local'
  ? Response.json({ supported, models: [{ id: MODEL, name: 'Nano', bytes: 334_728_224, downloaded: false }, { id: 'cohere-transcribe-2', name: 'Large', bytes: 1_404_711_296, downloaded: false }], job: { state: 'idle' } })
  : Response.json({ error: 'not_found' }, { status: 404 }));

const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
  if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else Reflect.deleteProperty(globalThis, 'localStorage');
});

/** The dictation window of a person who had chosen the model on this computer. */
async function open() {
  const [{ createRoot }, query, router, { VoiceDictation }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'),
    import('../src/ui/components/voice-dictation'), import('../src/ui/i18n'),
  ]);
  const chosen: Record<string, string> = { 'lumen.voice.dictation': MODEL };
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key: string) => chosen[key] ?? null, setItem() {} }, configurable: true, writable: true });
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const component = () => <VoiceDictation disabled={false} onText={() => {}} onKeep={() => {}} onReady={() => {}} onRecord={() => {}} leave={() => {}} done={() => {}} />;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><router.RouterProvider router={routes as never} /></query.QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); client.clear(); };
  await eventually(() => /this copy of Lumen|needs a speech model/.test(element.textContent ?? ''));
  return { text: element.textContent ?? '', buttons: [...element.querySelectorAll('button:not([role="radio"])')].map((button) => button.textContent) };
}

test('a Lumen without the speech engine says so and offers no download', async () => {
  supported = false;
  const { text, buttons } = await open();
  expect(text).toContain('is not available in this copy of Lumen');
  expect(text).not.toContain('Download');
  expect(buttons).toEqual(['Use Google this time']);
});

test('with the engine, a model that is not downloaded is asked about first, with its size', async () => {
  supported = true;
  const { text, buttons } = await open();
  expect(text).toContain('334.7 MB');
  expect(text).toContain('1.4 GB');
  expect(buttons).toEqual(['Use Google this time', 'Download (334.7 MB)']);
});
