import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { browserPage, eventually, rest } from './browser-page';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const MODEL = 'cohere-transcribe-2-nano';
const CHAT = 'a-chat';
let downloaded = false;
let answer: Promise<void> = Promise.resolve();
const asked: string[] = [];
const page = browserPage(async (url, init) => {
  asked.push(`${init?.method ?? 'GET'} ${url}`);
  if (String(url).startsWith('/api/voice/recordings')) return recording(String(url), init?.method);
  if (String(url) !== '/api/voice/local') return Response.json({ error: 'not_found' }, { status: 404 });
  await answer;
  return Response.json({ supported: true, models: [{ id: MODEL, name: 'Nano', bytes: 334_728_224, downloaded }], job: { state: 'idle' } });
});

/** Lumen's own side of a recording: it takes the sound, and `ends` says what becomes of it. */
let ends: () => Promise<object> = async () => ({ state: 'done', text: '' });
async function recording(asked: string, method = 'GET') {
  const url = asked.split('?')[0]!;
  if (method === 'DELETE') return Response.json({});
  if (url === '/api/voice/recordings' && method === 'GET') return Response.json({ recordings: [] });
  const view = { id: 'one', state: 'open', place: 'disk', words: [], have: 0, seconds: 1, written: 0 };
  return Response.json(url.endsWith('/end') ? { ...view, ...await ends() } : view);
}

/** Every way to the microphone. Nothing here opens one: it only counts who asks. */
let opened: string[];
const ear: { onaudioprocess?: ((event: unknown) => void) | null } = {};
let allow: () => void;
let track: { readyState: string; stop(): void; addEventListener(): void };
let close: (() => Promise<void>) | undefined;
const cleanUp: (() => void)[] = [];
/** The model on this Mac is chosen, as it is not the default where speech to text here is switched off. */
const chosen = () => new Map([['lumen.voice.dictation', MODEL]]);
const storageOf = (kept: Map<string, string>) => ({ value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) }, configurable: true });
const before = [['localStorage', globalThis], ['mediaDevices', navigator], ['AudioContext', globalThis], ['CustomEvent', globalThis], ['NodeFilter', globalThis]].map(([name, on]) => [name as string, on as object, Object.getOwnPropertyDescriptor(on as object, name as string)] as const);
beforeEach(() => {
  opened = [];
  track = { readyState: 'live', stop() { this.readyState = 'ended'; }, addEventListener() {} };
  asked.length = 0;
  Object.defineProperty(globalThis, 'localStorage', storageOf(chosen()));
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => { opened.push('microphone'); return new Promise((resolve) => { allow = () => resolve({ getTracks: () => [track], getAudioTracks: () => [track] }); }); } }, configurable: true });
  // A dialog that opens looks for its first control and sends the page an event. This page takes only its own kind.
  Object.defineProperty(globalThis, 'NodeFilter', { value: { SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_SKIP: 3 }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'CustomEvent', { value: (page as unknown as Record<string, unknown>).CustomEvent, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'AudioContext', { value: class {
    constructor() { opened.push('context'); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    sampleRate = 16_000;
    createScriptProcessor() { return Object.assign(ear, { connect() {}, disconnect() {} }); }
    async resume() {}
    async close() {}
  }, configurable: true });
});
afterEach(async () => {
  for (const end of cleanUp.splice(0)) end();
  await close?.();
  close = undefined;
  for (const [name, on, found] of before) if (found) Object.defineProperty(on, name, found); else Reflect.deleteProperty(on, name);
});

async function open(card?: ReactNode) {
  const [{ createRoot }, query, { VoiceControls }, { DictationBar }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/voice-controls'),
    import('../src/ui/components/dictation-bar'), import('../src/ui/i18n'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  const app = createRoot(page.document.getElementById('root') as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}>{card}<DictationBar chat={CHAT} /><VoiceControls threadId={CHAT} review={false} room={1_000} disabled={false} onText={() => {}} /></query.QueryClientProvider></I18nProvider>);
  const { dropSpoken } = await import('../src/ui/spoken');
  close = async () => { app.unmount(); await rest(); dropSpoken(CHAT); client.clear(); };
  await eventually(() => asked.length > 0);
}
const send = (type: string) => {
  const event = new (page as unknown as { Event: typeof Event }).Event(type, { bubbles: true, cancelable: true });
  page.dispatchEvent(Object.assign(event, { code: 'Space', key: ' ', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, repeat: false }) as never);
};
const press = () => send('keydown');
const bar = () => page.document.querySelector('[data-dictation]');
/** A window over the chat, such as Settings. */
const cover = () => { const over = page.document.createElement('div'); over.setAttribute('role', 'dialog'); over.setAttribute('data-state', 'open'); page.document.body.append(over); return () => over.remove(); };

test('without a model, dictating asks about the download first and opens no microphone', async () => {
  let known!: () => void;
  // Pressed before Lumen has said whether a model is here.
  answer = new Promise((resolve) => { known = resolve; });
  downloaded = false;
  await open();
  press();
  await rest();
  expect(opened).toEqual([]);
  known();
  await eventually(() => /needs a speech model/.test(page.document.body.textContent ?? ''));
  await rest();
  expect(opened).toEqual([]);
  // Looking for what was left the last time sends nothing.
  expect(asked.filter((item) => item !== 'GET /api/voice/local' && !item.startsWith('GET /api/voice/recordings?'))).toEqual([]);
});

test('once the model is here the window goes, the microphone says so, and the next press records in the chat', async () => {
  answer = Promise.resolve();
  downloaded = false;
  await open();
  await rest();
  press();
  const start = () => [...page.document.querySelectorAll('[role=dialog] button')].find((item) => /^Download/.test(item.textContent ?? ''));
  await eventually(() => Boolean(start()));
  expect(page.document.querySelector('.dictation-ready')).toBeNull();
  downloaded = true;
  start()!.dispatchEvent(new (page as unknown as { Event: typeof Event }).Event('click', { bubbles: true, cancelable: true }) as never);
  await eventually(() => !page.document.querySelector('[role=dialog]'));
  expect([page.document.querySelector('.dictation-ready')?.textContent, Boolean(page.document.querySelector('[data-ready]')), opened]).toEqual(['Dictation is ready', true, []]);
  press();
  await eventually(() => opened.includes('microphone'));
  expect([page.document.querySelector('[role=dialog]'), page.document.querySelector('.dictation-ready')]).toEqual([null, null]);
});

test('with a model, the same press opens it once', async () => {
  answer = Promise.resolve();
  downloaded = true;
  await open();
  await rest();
  press();
  await eventually(() => opened.includes('microphone'));
  expect(opened).toEqual(['context', 'microphone']);
});

test('a box on a question card is only typed into: no microphone there, and the keys do nothing', async () => {
  answer = Promise.resolve();
  downloaded = true;
  const { ChatAsk } = await import('../src/ui/components/chat-ask-card');
  await open(<ChatAsk turn={{ id: 'one', createdAt: 1 }}
    card={{ tail: 0, questions: [{ kind: 'text', question: 'What budget?' }] }} going={false} threadId={CHAT} disabled={false} onAnswer={() => {}} />);
  await rest();
  const box = page.document.querySelector('.ask-question textarea') as unknown as HTMLTextAreaElement;
  expect(page.document.querySelectorAll('.ask-question button')).toHaveLength(0);
  // This page does not know where the keyboard is.
  let at: Element = box;
  Object.defineProperty(page.document, 'activeElement', { get: () => at, configurable: true });
  cleanUp.push(() => { Reflect.deleteProperty(page.document, 'activeElement'); });
  press();
  await rest(100);
  send('keyup');
  // Not into the card, and not into the message either.
  expect([opened, bar(), page.document.querySelector('[role=dialog]')]).toEqual([[], null, null]);
  at = page.document.body as unknown as Element;
  press();
  await eventually(() => opened.includes('microphone'));
});

for (const [name, change] of Object.entries({
  'the keys were held and let go': async () => { await rest(400); send('keyup'); },
  'the keys were pressed again': async () => { send('keyup'); press(); },
  'a window was opened': async () => { cleanUp.push(cover()); },
})) {
  test(`the microphone stays closed when, before Lumen knew about the model, ${name}`, async () => {
    let known!: () => void;
    answer = new Promise((resolve) => { known = resolve; });
    downloaded = true;
    await open();
    press();
    await rest();
    await change();
    known();
    await rest(100);
    expect(opened).toEqual([]);
    expect(bar()).toBeNull();
  });
}

test('held and let go before the microphone was open, it does not stay open', async () => {
  answer = Promise.resolve();
  downloaded = true;
  await open();
  await rest();
  press();
  await eventually(() => opened.includes('microphone'));
  await rest(400);
  send('keyup');
  allow();
  await rest(50);
  expect(track.readyState).toBe('ended');
  expect(bar()).toBeNull();
});

test('the Mac app says once what to do with the permission, also when no window opens', async () => {
  Object.assign(page, { lumenMicrophone: async () => true });
  cleanUp.push(() => { Reflect.deleteProperty(page, 'lumenMicrophone'); });
  answer = Promise.resolve();
  downloaded = true;
  await open();
  await rest();
  const { dropSpoken } = await import('../src/ui/spoken');
  const notes: boolean[] = [];
  for (let time = 0; time < 2; time += 1) {
    press();
    send('keyup');
    await eventually(() => Boolean(bar()));
    notes.push(Boolean(bar()!.querySelector('[role="note"]')));
    dropSpoken(CHAT);
    await eventually(() => !bar());
  }
  expect(notes).toEqual([true, false]);
});

test('a window over the chat ends the recording', async () => {
  answer = Promise.resolve();
  downloaded = true;
  await open();
  await rest();
  press();
  send('keyup');
  await eventually(() => opened.includes('microphone'));
  allow();
  await eventually(() => Boolean(bar()?.querySelector('.dictation-level')));
  expect(track.readyState).toBe('live');
  cleanUp.push(cover());
  await eventually(() => track.readyState === 'ended');
});
