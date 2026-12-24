import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Dictation } from '../src/ui/dictation';
import { checkMicrophone } from '../src/ui/lib/microphone-check';
import { chooseMicrophone, type Instead } from '../src/ui/lib/microphones';
import { type CallState, VoiceCall } from '../src/ui/lib/voice-call';
import { startRecording } from '../src/ui/lib/voice-recording';
import { startTake } from '../src/ui/lib/voice-take';
import { keptPlayer } from '../src/ui/lib/kept-player';
import { reader } from '../src/ui/reader';
import { requests } from '../src/ui/request-activity';

/** Everything that was opened. The microphone is closed when no track and no context is left. */
class Track extends EventTarget { readyState = 'live'; stop() { this.readyState = 'ended'; } }
let tracks: Track[];
let contexts: Context[];
let ask: () => Promise<void>;
let broken: boolean;
class Context {
  sampleRate = 16_000; state = 'running'; destination = {}; currentTime = 0;
  processor?: { onaudioprocess: ((event: unknown) => void) | null };
  constructor() { contexts.push(this); }
  createMediaStreamSource() { if (broken) throw new Error('no source'); return { connect() {}, disconnect() {} }; }
  createScriptProcessor() { this.processor = { onaudioprocess: null }; return Object.assign(this.processor, { connect() {}, disconnect() {} }); }
  async resume() {}
  async close() { this.state = 'closed'; }
}
const stream = () => { const track = new Track(); tracks.push(track); return { getTracks: () => [track], getAudioTracks: () => [track] }; };
const hear = (value = 0.5, blocks = 8) => { for (let n = 0; n < blocks; n += 1) contexts.at(-1)!.processor?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2048).fill(value) } }); };
const settle = () => Bun.sleep(5);
const open = () => [...tracks.filter((track) => track.readyState === 'live'), ...contexts.filter((context) => context.state !== 'closed')].length;

/** The windows open in the page, and who is told when one opens or closes. */
let windows: object[];
let watching: Set<() => void>;
class Observer { constructor(private readonly look: () => void) {} observe() { watching.add(this.look); } disconnect() { watching.delete(this.look); } }
const show = (...open: object[]) => { windows = open; for (const look of [...watching]) look(); };
const own = { name: 'the window that listens' };

const names = ['localStorage', 'window', 'document', 'AudioContext', 'MutationObserver', 'fetch'] as const;
const before = new Map<string, PropertyDescriptor | undefined>();
let unanswered: Set<() => void>;
const media = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
beforeEach(() => {
  tracks = []; contexts = []; broken = false; windows = [own]; watching = new Set(); unanswered = new Set();
  ask = async () => {};
  const kept = new Map<string, string>();
  const values = { localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } }, window: new EventTarget(), document: Object.assign(new EventTarget(), { visibilityState: 'visible', body: {}, querySelectorAll: () => windows }), AudioContext: Context, MutationObserver: Observer,
    // No answer comes during a test: a talk stays in its connection until something ends it.
    fetch: (_url: string, init?: RequestInit) => new Promise((resolve, reject) => {
      const answer = () => resolve(Response.json({ error: 'internal_error' }, { status: 500 }));
      unanswered.add(answer);
      init?.signal?.addEventListener('abort', () => { unanswered.delete(answer); reject(new DOMException('', 'AbortError')); });
    }) };
  for (const name of names) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value: values[name], configurable: true, writable: true });
  }
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => { await ask(); return stream(); } }, configurable: true });
});
afterEach(async () => {
  reader.stop();
  keptPlayer.stop();
  // Lumen answers every request in the end. Dictation begins a recording with one that nothing takes back.
  for (const answer of unanswered) answer();
  await settle();
  for (const [name, found] of before) if (found) Object.defineProperty(globalThis, name, found); else Reflect.deleteProperty(globalThis, name);
  if (media) Object.defineProperty(navigator, 'mediaDevices', media); else Reflect.deleteProperty(navigator, 'mediaDevices');
});
/** Chrome with these microphones, the first one being the usual. It takes `ideal` as no wish, as the real one does. */
function plug(...list: string[]) {
  const opened: string[] = [];
  const all = [{ kind: 'audioinput', deviceId: 'default', label: `Default - ${list[0]}`, groupId: list[0] }, ...list.map((name) => ({ kind: 'audioinput', deviceId: `id-${name}`, label: name, groupId: name }))];
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => all, getUserMedia: async ({ audio }: { audio: { deviceId?: { exact?: string } } }) => {
    const found = audio.deviceId?.exact ? all.find(({ deviceId }) => deviceId === audio.deviceId!.exact) : all[0];
    if (!found) throw Object.assign(new Error(), { name: 'OverconstrainedError' });
    opened.push(found.groupId!);
    const made = stream();
    return { ...made, getAudioTracks: () => [Object.assign(made.getAudioTracks()[0]!, { label: found.label, getSettings: () => found })] };
  } } });
  return { opened: () => opened.at(-1) };
}
const denied = async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }); };
const hide = () => { Object.assign(document, { visibilityState: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); };
/** What a page hears when the app quits, a project is switched or the page is reloaded. */
const leave = () => window.dispatchEvent(new Event('pagehide'));

/** The sound never arrives here, so nothing is played. */
const read = () => { expect(reader.start({ key: 'an-answer', compact: false, text: 'The garden project is on time.' })).toBe(true); };

function dictate(write: () => Promise<string> = async () => 'text') {
  const dictation = new Dictation(startTake, write);
  dictation.start({ model: 'cohere-transcribe-2-nano', room: () => 100, onText() {}, onGoogle() {} });
  return { stop: () => dictation.stop(), leaveChat: () => dictation.discard(), state: () => dictation.current()?.name,
    told: () => { const now = dictation.current(); return now && 'instead' in now ? now.instead : undefined; } };
}
function talk() {
  let phase = '';
  let told: Instead | undefined;
  const call = new VoiceCall((state) => { phase = state.phase; told = state.instead; }, () => {});
  void call.start({ voice: 'Kore' as never, language: 'en' });
  return { stop: () => call.stop(), leaveChat: () => call.stop(), state: () => phase, told: () => told };
}
function check() {
  let phase = 'on';
  let told: Instead | undefined;
  const end = checkMicrophone({ onInstead: (instead) => { told = instead; }, onLevel() {}, onHeard() {}, onEnd: () => { phase = 'off'; } });
  return { stop: end, leaveChat: end, state: () => phase, told: () => told };
}

for (const [name, start] of Object.entries({ dictation: dictate, talk, 'the microphone test': check })) {
  describe(`${name} leaves no microphone open`, () => {
    const ends: Record<string, (running: ReturnType<typeof start>) => void> = {
      'when it is stopped': (running) => running.stop(),
      'when its chat or page in Lumen is closed': (running) => running.leaveChat(),
      'when the app quits or the project is switched': leave,
      'when the window is hidden': hide,
      'when an answer is read aloud': read,
      'when Settings or the search opens over it': () => show(own, {}),
      'when the device is unplugged': () => tracks[0]!.dispatchEvent(new Event('ended')),
    };
    for (const [how, end] of Object.entries(ends)) {
      test(how, async () => {
        const running = start();
        await settle();
        // One track and one context are open, or the checks below would prove nothing.
        expect(open()).toBe(2);
        hear();
        end(running);
        expect(open()).toBe(0);
        await settle();
        expect(open()).toBe(0);
        expect(watching.size).toBe(0);
      });
    }

    test('when another window opens while macOS still asks', async () => {
      let yes!: () => void;
      ask = () => new Promise((resolve) => { yes = resolve; });
      start();
      await settle();
      show(own, {});
      expect(open()).toBe(0);
      yes();
      await settle();
      expect([tracks.length, open()]).toEqual([1, 0]);
    });

    test('it opens the chosen microphone, and says before it listens when that is another one', async () => {
      const devices = plug('Desk', 'Headset');
      chooseMicrophone({ id: 'id-Headset', name: 'Headset' });
      const chosen = start();
      await settle();
      expect([devices.opened(), chosen.told()]).toEqual(['Headset', undefined]);
      chosen.leaveChat();
      chooseMicrophone({ id: 'id-Gone', name: 'Gone' });
      const other = start();
      await settle();
      // It is named already, and nothing of it is heard yet.
      expect([devices.opened(), other.told(), contexts.at(-1)!.processor]).toEqual(['Desk', { wanted: 'Gone', used: 'Desk' }, undefined]);
      await Bun.sleep(130);
      expect(contexts.at(-1)!.processor).toBeDefined();
      expect(other.told()).toEqual({ wanted: 'Gone', used: 'Desk' });
      other.leaveChat();
      expect(open()).toBe(0);
    });

    test('it closes at once when it is ended while the names of the microphones are looked up', async () => {
      plug('Desk');
      const { mediaDevices } = navigator;
      const look = mediaDevices.enumerateDevices.bind(mediaDevices);
      let asked = 0;
      let names!: () => void;
      // The first look is before anything is open. The second one never comes back by itself.
      Object.assign(mediaDevices, { enumerateDevices: async () => { if (asked++) await new Promise<void>((done) => { names = done; }); return look(); } });
      chooseMicrophone({ id: 'id-Gone', name: 'Gone' });
      const running = start();
      await settle();
      expect([asked, open()]).toEqual([2, 2]);
      running.leaveChat();
      expect(open()).toBe(0);
      names();
      await settle();
      expect([tracks.length, open(), running.told()]).toEqual([1, 0, undefined]);
    });

    test('but goes on when only its own window, or one behind it, changes', async () => {
      const behind = {};
      windows = [behind, own];
      const running = start();
      await settle();
      show(behind, own);
      show(own);
      expect(open()).toBe(2);
      // Closed and opened again, it lies on top.
      show(own, behind);
      expect(open()).toBe(0);
      running.leaveChat();
    });

    test('while an answer is read aloud: the reading stops first', async () => {
      read();
      const running = start();
      expect(reader.current()).toBeUndefined();
      await settle();
      expect(reader.current()).toBeUndefined();
      expect(open()).toBe(2);
      running.leaveChat();
    });

    test('a kept recording and the microphone are never on together', async () => {
      keptPlayer.play('one', 60);
      const running = start();
      expect(keptPlayer.current()).toBeUndefined();
      await settle();
      expect(open()).toBe(2);
      keptPlayer.play('one', 60);
      // Only what plays is left.
      expect(open()).toBe(1);
      keptPlayer.stop();
      expect(open()).toBe(0);
      running.leaveChat();
    });

    test('when an answer is read aloud while macOS still asks', async () => {
      let yes!: () => void;
      ask = () => new Promise((resolve) => { yes = resolve; });
      start();
      await settle();
      read();
      expect(open()).toBe(0);
      yes();
      await settle();
      expect([tracks.length, open()]).toEqual([1, 0]);
      expect(reader.current()?.key).toBe('an-answer');
    });

    test('when macOS says no, or the audio cannot be read', async () => {
      ask = denied;
      start();
      await settle();
      expect([tracks.length, contexts.length, open()]).toEqual([0, 1, 0]);
      ask = async () => {};
      broken = true;
      start();
      await settle();
      expect([tracks.length, contexts.length, open()]).toEqual([1, 2, 0]);
    });

    test('when it is ended while macOS still asks', async () => {
      let yes!: () => void;
      ask = () => new Promise((resolve) => { yes = resolve; });
      const running = start();
      await settle();
      running.leaveChat();
      expect(open()).toBe(0);
      yes();
      await settle();
      expect([tracks.length, open()]).toEqual([1, 0]);
    });
  });
}

test('dictation closes the microphone before the words are written down, and stays closed when that fails', async () => {
  let fail!: () => void;
  const running = dictate(() => new Promise((_resolve, reject) => { fail = () => reject(new Error('no')); }));
  await settle();
  hear();
  running.stop();
  expect([running.state(), open()]).toEqual(['writing', 0]);
  await settle();
  fail();
  await settle();
  expect([running.state(), open()]).toEqual(['failed', 0]);
});

test('the microphone test ends by itself and says what it heard', async () => {
  const results: unknown[] = [];
  for (const level of [0, 0.5]) {
    checkMicrophone({ onInstead() {}, onLevel() {}, onHeard() {}, onEnd: (result) => results.push(result), time: 20 });
    await settle();
    hear(level);
    await Bun.sleep(40);
    expect(open()).toBe(0);
  }
  expect(results).toEqual([{ heard: false }, { heard: true }]);
});

test('what was said before another window opened is kept', async () => {
  const clips: number[] = [];
  startRecording({ onInstead() {}, onStart() {}, onLevel() {}, onClip: (clip) => clips.push(clip.seconds!), onError: (error) => { throw error; } });
  await settle();
  hear();
  show(own, {});
  expect([clips, open()]).toEqual([[8 * 2048 / 16_000], 0]);

  // Google answers this once: it is ready, and has written down one sentence. As in a browser, the answer ends with the request.
  const said = [{ type: 'ready', id: 'talk', limitMs: 60_000 }, { type: 'heard', text: 'The garden project is on time.' }];
  const answer = (signal: AbortSignal) => new ReadableStream({ start: (stream) => {
    stream.enqueue(new TextEncoder().encode(said.map((event) => `${JSON.stringify(event)}\n`).join('')));
    signal.addEventListener('abort', () => stream.error(new DOMException('', 'AbortError')));
  } });
  Object.assign(globalThis, { fetch: async (url: string, init: RequestInit) => String(url).endsWith('/live') ? new Response(answer(init.signal!)) : Response.json({}) });
  let state: CallState | undefined;
  void new VoiceCall((next) => { state = next; }, () => {}).start({ voice: 'Kore' as never, language: 'en' });
  await settle();
  await settle();
  expect(state!.phase).toBe('live');
  show(own, {}, {});
  expect([state!.phase, state!.reason, state!.turns.map((turn) => turn.text), open()]).toEqual(['ended', 'covered', ['The garden project is on time.'], 0]);
  // A request left open would count as work, here and for every test file after this one.
  await settle();
  expect(requests.running()).toBe(false);
});
