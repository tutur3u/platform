// The microphone is closed whenever no talk is running, whatever ended it. A made-up microphone, no sound, no network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { CallState } from '../src/ui/lib/voice-call';
import type { LiveEvent } from '../src/voice/types';
import { eventually, rest } from './browser-page';

class Track extends EventTarget { stopped = false; stop() { this.stopped = true; } }
const node = () => ({ connect() {}, disconnect() {} });
let tracks: Track[] = [];
let processors: { onaudioprocess: ((event: unknown) => void) | null }[] = [];
let contexts: { closed: boolean }[] = [];
let posts: string[] = [];
/** Answers the permission question. */
let ask: () => Promise<void> = async () => {};
let page: ReadableStreamDefaultController<Uint8Array> | undefined;
let hidden = 'visible';
/** The windows open in the page, and who is told when one opens. */
let windows: object[] = [];
const watching = new Set<() => void>();
class Observer { constructor(private readonly look: () => void) {} observe() { watching.add(this.look); } disconnect() { watching.delete(this.look); } }
const over = () => { windows = [...windows, {}]; for (const look of [...watching]) look(); };
const doc = new class extends EventTarget { body = {}; get visibilityState() { return hidden; } querySelectorAll() { return windows; } }();
const win = new EventTarget();
const say = (event: LiveEvent) => page!.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));

class Context {
  closed = false; sampleRate = 16_000; currentTime = 0; destination = {};
  constructor() { contexts.push(this); }
  createMediaStreamSource() { return node(); }
  createScriptProcessor() { const made = { ...node(), onaudioprocess: null }; processors.push(made); return made; }
  async resume() {}
  async close() { this.closed = true; }
}
const answer = async (url: string, init?: RequestInit) => {
  posts.push(url);
  if (url !== '/api/voice/live') return Response.json({ ok: true });
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) { page = controller; init?.signal?.addEventListener('abort', () => { try { controller.error(new DOMException('Aborted', 'AbortError')); } catch { /* Closed. */ } }); },
  }), { headers: { 'content-type': 'application/x-ndjson' } });
};
const browser: Record<string, unknown> = { window: win, document: doc, AudioContext: Context, MutationObserver: Observer, fetch: answer };
const before = new Map<string, PropertyDescriptor | undefined>();
const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
beforeAll(async () => {
  // The talk brings along parts of the page that write a style of their own when they are loaded. That needs a whole page
  // and not the small one below. All files of a run share what is loaded, so without this the file only worked after another.
  const { window: whole } = parseHTML('<!doctype html><html><head></head><body></body></html>');
  Object.assign(globalThis, { window: whole, document: whole.document });
  try { await import('../src/ui/lib/voice-call'); } finally { for (const name of ['window', 'document']) Reflect.deleteProperty(globalThis, name); }
  for (const [name, value] of Object.entries(browser)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => {
    const track = new Track();
    await ask();
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  } } });
});
afterAll(() => {
  for (const [name, found] of before) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name);
  if (devices) Object.defineProperty(navigator, 'mediaDevices', devices); else Reflect.deleteProperty(navigator, 'mediaDevices');
});
beforeEach(() => { tracks = []; processors = []; contexts = []; posts = []; ask = async () => {}; page = undefined; hidden = 'visible'; windows = [{}]; watching.clear(); });
let last: { call: { stop(): void }; states: CallState[] } | undefined;
// A talk that still waits for its last answer would end in the next file, where there is no page.
afterEach(async () => {
  last?.call.stop();
  try { page?.close(); } catch { /* It is over. */ }
  await eventually(() => !last || last.states.at(-1)?.phase === 'ended');
  last = undefined;
});

const chat = { id: 'chat', observed: { scope: { kind: 'all' as const }, studio: [], latest: null } };
async function begin(records = false) {
  const { VoiceCall } = await import('../src/ui/lib/voice-call');
  const states: CallState[] = [];
  const call = new VoiceCall((state) => { states.push(state); }, () => {});
  last = { call, states };
  void call.start({ voice: 'Kore', language: 'en', ...(records ? { chat } : {}) });
  return { call, state: () => states.at(-1)! };
}
async function live(records = false) {
  const made = await begin(records);
  await eventually(() => Boolean(page));
  say({ type: 'ready', id: 'talk', limitMs: 60_000, records });
  await eventually(() => made.state().phase === 'live');
  expect(tracks.map(({ stopped }) => stopped)).toEqual([false]);
  expect(processors[0]!.onaudioprocess).not.toBeNull();
  return made;
}
/** The device is let go, nothing listens any more, and no sound leaves the page after that. */
async function silent() {
  await eventually(() => tracks.every(({ stopped }) => stopped) && processors.every(({ onaudioprocess }) => onaudioprocess === null));
  await rest(60);
  const sent = posts.filter((url) => url.endsWith('/audio')).length;
  await rest(60);
  expect(posts.filter((url) => url.endsWith('/audio'))).toHaveLength(sent);
  expect(tracks.length).toBeLessThanOrEqual(1);
}

for (const records of [false, true]) describe(records ? 'a talk with records' : 'a talk without records', () => {
  const ends: [string, (call: { stop(): void }) => void][] = [
    // Closing its window, leaving the chat and opening another one all take the window of the talk away, which calls this.
    ['the person ends it, closes its window or leaves the chat', (call) => call.stop()],
    ['Google or Lumen ends it', () => say({ type: 'end', reason: 'limit' })],
    ['an error comes', () => say({ type: 'error', code: 'provider_error' })],
    ['the connection to Lumen is lost', () => page!.error(new TypeError('network'))],
    ['Lumen quits', () => page!.close()],
    ['the page is hidden', () => { hidden = 'hidden'; doc.dispatchEvent(new Event('visibilitychange')); }],
    ['another window opens over it', over],
    // Another project is another page.
    ['the page is left, as for another project', () => win.dispatchEvent(new Event('pagehide'))],
    ['the microphone is unplugged or its permission taken away', () => { tracks[0]!.dispatchEvent(new Event('ended')); }],
    ['the person ends it while the connection to Google is being made again', (call) => { say({ type: 'link', up: false }); call.stop(); }],
    ['the connection to Google cannot be made again', () => { say({ type: 'link', up: false }); say({ type: 'error', code: 'provider_error' }); }],
    ['nobody has spoken for a while', () => say({ type: 'end', reason: 'silent' })],
    ['something comes that the page cannot read', () => page!.enqueue(new TextEncoder().encode('not json\n'))],
  ];
  for (const [what, end] of ends) test(`closes the microphone when ${what}`, async () => {
    const { call } = await live(records);
    end(call);
    await silent();
  });

  test('closes the microphone at once when the person ends it, while the last answer is still being saved', async () => {
    const { call, state } = await live(records);
    call.stop();
    expect(tracks[0]!.stopped).toBe(true);
    expect(processors[0]!.onaudioprocess).toBeNull();
    if (records) {
      expect(state().phase).toBe('live');
      say({ type: 'saved' });
      say({ type: 'end', reason: 'stopped' });
    }
    await eventually(() => state().phase === 'ended');
    expect(state()).toMatchObject({ reason: 'stopped', saved: records ? 1 : 0 });
    expect(contexts[0]!.closed).toBe(true);
  });

  test('says that another window ended it, and keeps what was said', async () => {
    const { state } = await live(records);
    say({ type: 'heard', exchange: 1, text: 'The garden project is on time.' });
    await eventually(() => state().turns.length === 1);
    over();
    expect(tracks[0]!.stopped).toBe(true);
    if (records) {
      expect(posts).toContain('/api/voice/live/talk/stop');
      say({ type: 'saved' });
      say({ type: 'end', reason: 'stopped' });
    }
    await eventually(() => state().phase === 'ended');
    expect(state()).toMatchObject({ reason: 'covered', saved: records ? 1 : 0, turns: [{ text: 'The garden project is on time.' }] });
  });

  test('never keeps a microphone that is allowed only after the window was closed', async () => {
    let allow = () => {};
    ask = () => new Promise<void>((resolve) => { allow = resolve; });
    const { call } = await begin(records);
    await rest(10);
    call.stop();
    allow();
    await eventually(() => tracks.length === 1);
    await silent();
    // Nothing was opened at Google either.
    expect(posts).not.toContain('/api/voice/live');
  });
});

test('no microphone is asked for before the person starts a talk', async () => {
  const { VoiceCall } = await import('../src/ui/lib/voice-call');
  new VoiceCall(() => {}, () => {});
  await rest(20);
  expect(tracks).toEqual([]);
});
