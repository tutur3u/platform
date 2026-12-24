import { afterEach, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { Dictation } from '../src/ui/dictation';
import type { Said } from '../src/ui/dictation';
import type { TakeHooks } from '../src/ui/lib/voice-take';
import { browserPage, eventually, rest } from './browser-page';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const page = browserPage(async () => Response.json({ supported: true, models: [], job: { state: 'idle' }, providers: [],
  // The start of a recording.
  id: 'one', state: 'open', place: 'disk', words: [], have: 0, seconds: 0, written: 0 }));
const MODEL = 'cohere-transcribe-2-nano';
const clip: Said = { seconds: 2, take: { text: '', written: 0, drop() {}, keep: async () => undefined } as unknown as Said['take'] };
const cleanUp: (() => unknown)[] = [];
afterEach(async () => { for (const end of cleanUp.splice(0).reverse()) await end(); });
const put = (on: object, name: string, value: unknown) => {
  const found = Object.getOwnPropertyDescriptor(on, name);
  Object.defineProperty(on, name, { value, configurable: true, writable: true });
  cleanUp.push(() => { if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name); });
};

/** A page of one's own making, without the controls: only the bar decides here. */
async function shows() {
  const [{ createRoot }, { DictationBar }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('../src/ui/components/dictation-bar'), import('../src/ui/i18n'),
  ]);
  const root = createRoot(page.document.getElementById('root') as unknown as Element, { onUncaughtError() {} });
  cleanUp.push(async () => { root.unmount(); await rest(); });
  const show = async (part: ReactNode) => { root.render(<I18nProvider>{part}</I18nProvider>); await rest(); };
  return { show, DictationBar };
}
/** Recording in a chat, with a microphone that this test works by hand. */
async function record(id: string) {
  const spoken = await import('../src/ui/spoken');
  let hooks!: TakeHooks;
  let open = true;
  const dictation = new Dictation((options) => {
    hooks = options;
    return { stop: () => { open = false; options.onClip(clip); }, discard: () => { open = false; } };
  }, () => new Promise(() => {}));
  spoken.dictate(id, MODEL, dictation);
  cleanUp.push(() => spoken.dropSpoken(id));
  return { ...spoken, dictation, open: () => open, answer: () => hooks.onStart() };
}
const chat = () => `chat-${crypto.randomUUID()}`;
const Broken = (): ReactNode => { throw new Error('cannot be drawn'); };

for (const [what, lose] of [
  ['its chat is deleted', async ({ id, forgetSpoken }) => forgetSpoken(id)],
  ['another chat is opened', async ({ show, DictationBar }) => show(<DictationBar chat={chat()} />)],
  ['another page is opened', async ({ show }) => show(<p>Home</p>)],
  ['the page cannot be drawn', async ({ id, show, DictationBar }) => show(<><DictationBar chat={id} /><Broken /></>)],
] as [string, (at: Awaited<ReturnType<typeof shows>> & { id: string; forgetSpoken: (chat: string) => void }) => Promise<void> | void][]) {
  test(`the microphone closes when ${what}`, async () => {
    const id = chat();
    const view = await shows();
    await view.show(<view.DictationBar chat={id} />);
    const { open, answer, forgetSpoken } = await record(id);
    answer();
    // Longer than the bar may take: with it, the recording goes on.
    await rest(400);
    expect([open(), Boolean(page.document.querySelector('[data-dictation]'))]).toEqual([true, true]);
    await lose({ ...view, id, forgetSpoken });
    await rest();
    expect([open(), page.document.querySelector('[data-dictation]')]).toEqual([false, null]);
  });
}

test('the microphone closes by itself when no bar appears', async () => {
  const { open, answer, dictation } = await record(chat());
  answer();
  expect(open()).toBe(true);
  await rest(400);
  expect([open(), dictation.current()?.name]).toEqual([false, 'writing']);
});

test('a chat deleted while macOS asks: nothing records when it answers', async () => {
  let hooks!: TakeHooks;
  let open = true;
  let there = true;
  const dictation = new Dictation((options) => { hooks = options; return { stop() {}, discard: () => { open = false; } }; });
  dictation.start({ model: MODEL, may: () => there, room: () => 0, onText() {}, onGoogle() {} });
  there = false;
  hooks.onStart();
  expect([open, dictation.current()]).toEqual([false, undefined]);
});

test('the keys stop a recording that belongs to another chat', async () => {
  const { dictating, dictation, open, answer } = await record(chat());
  answer();
  expect(dictating(chat())).toBe(dictation);
  dictating(chat())!.stop();
  expect([open(), dictating(chat())]).toEqual([false, undefined]);
});

test('the microphone of the window for Dictate closes with it', async () => {
  const track = { readyState: 'none', stop() { this.readyState = 'ended'; }, addEventListener() {} };
  put(navigator, 'mediaDevices', { getUserMedia: async () => { track.readyState = 'live'; return { getTracks: () => [track], getAudioTracks: () => [track] }; } });
  put(globalThis, 'NodeFilter', { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 });
  put(globalThis, 'AudioContext', class {
    sampleRate = 16_000;
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {} }; }
    async resume() {}
    async close() {}
  });
  const [query, router, { VoiceDictation }] = await Promise.all([import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/voice-dictation')]);
  const { show } = await shows();
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  cleanUp.push(() => client.clear());
  const Window = () => <VoiceDictation kept={{ mode: 'dictate', engine: 'cloud', text: '' }} disabled={false} onText={() => {}} onKeep={() => {}} onReady={() => {}} onRecord={() => {}} leave={() => {}} done={() => {}} />;
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: Window }), history: router.createMemoryHistory(), origin: 'http://localhost' });
  await show(<query.QueryClientProvider client={client}><router.RouterProvider router={routes} /></query.QueryClientProvider>);
  const button = () => [...page.document.querySelectorAll('button')].find((item) => item.textContent === 'Record');
  await eventually(() => Boolean(button()));
  button()!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }) as never);
  await eventually(() => track.readyState === 'live');
  await show(null);
  expect(track.readyState).toBe('ended');
});
