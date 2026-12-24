import { afterEach, beforeEach, expect, test } from 'bun:test';
import { leftTakes, Take } from '../src/ui/lib/voice-take';
import { type RecordingView, TRANSCRIBE_MODEL } from '../src/voice/types';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

/** Lumen's side: it keeps what it gets and writes one word for each second of it. */
const MODEL = 'cohere-transcribe-2-nano';
let got: number[];
let samples: number;
let state: RecordingView['state'];
let answer: (path: string, method: string) => Response | undefined;
let asked: string[];
/** Lumen took the sound, and its answer did not arrive. */
let lost = false;
const original = globalThis.fetch;
const view = (have: number): RecordingView => {
  const words = Array.from({ length: Math.floor(samples / 16_000) }, (_, index) => `word${index}`);
  return { id: 'one', state, place: 'disk', words: words.slice(have), have: words.length, seconds: samples / 16_000, written: words.length, ...(state === 'done' ? { text: words.join(' ') } : {}) };
};
beforeEach(() => {
  [got, samples, state, asked] = [[], 0, 'open', []];
  answer = () => undefined;
  lost = false;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    asked.push(`${method} ${url.split('?')[0]}`);
    const other = answer(url.split('?')[0]!, method);
    if (other) return other;
    const body = init?.body ? JSON.parse(String(init.body)) as { at: number; audio: string; have: number; more?: boolean } : undefined;
    const path = url.split('?')[0]!;
    // Every request says which window asks.
    expect(new URL(url, 'http://x').searchParams.get('window')).toMatch(/^[0-9a-f-]{36}$/);
    if (path.endsWith('/sound')) {
      // As Lumen does: nothing twice, and never with a gap.
      expect(body!.at).toBeLessThanOrEqual(samples);
      const fresh = atob(body!.audio).length / 2 - (samples - body!.at);
      if (fresh > 0) { got.push(fresh); samples += fresh; }
      if (lost) throw new TypeError('the answer never came');
    }
    if (path.endsWith('/end')) state = 'done';
    if (path.endsWith('/again')) state = 'open';
    return Response.json(view(body?.have ?? Number(new URL(url, 'http://x').searchParams.get('have') ?? 0)));
  }) as typeof fetch;
});
const takes: Take[] = [];
const begin = (model = MODEL) => { const take = new Take(model); takes.push(take); return take; };
// One that nobody ends goes on telling Lumen that it is here, also in the next file.
afterEach(async () => { for (const take of takes.splice(0)) take.drop(); await Bun.sleep(5); globalThis.fetch = original; });
const settle = (ms = 5) => Bun.sleep(ms);
const second = () => new Int16Array(16_000).fill(9);
const signal = () => new AbortController().signal;

test('sound leaves the page as it comes, words come back, and nothing piles up here', async () => {
  const take = begin();
  for (let time = 0; time < 40; time += 1) { take.push(second()); await settle(1); }
  await settle();
  expect(samples).toBe(40 * 16_000);
  expect((take as unknown as { waiting: unknown[] }).waiting).toHaveLength(0);
  expect(take.text.split(' ')).toHaveLength(40);
  expect(await take.write(MODEL, signal())).toBe(Array.from({ length: 40 }, (_, index) => `word${index}`).join(' '));
  expect(take.text.split(' ')).toHaveLength(40);
  take.drop();
  await settle();
  expect(asked.at(-1)).toBe('DELETE /api/voice/recordings/one');
});

test('when Lumen does not answer for a moment, the sound waits and arrives once', async () => {
  let down = true;
  answer = (path) => { if (down && path.endsWith('/sound')) throw new TypeError('refused'); return undefined; };
  const take = begin();
  let broken = 0;
  take.onBroken = () => { broken += 1; };
  take.push(second());
  await settle(50);
  take.push(second());
  down = false;
  await settle(600);
  expect([samples, broken]).toEqual([2 * 16_000, 0]);
});

test('a model that fails ends the recording at once, and trying again goes on with the same sound', async () => {
  const take = begin();
  const errors: unknown[] = [];
  take.onBroken = (error) => { errors.push((error as { code: string }).code); };
  answer = (path) => path.endsWith('/sound') ? (answer = () => undefined, Response.json({ ...view(0), state: 'failed', error: 'voice_local_failed' })) : undefined;
  take.push(second());
  await settle();
  expect(errors).toEqual(['voice_local_failed']);
  // Said while the answer was on its way.
  take.push(new Int16Array(4_000));
  got = [16_000];
  samples = 16_000;
  expect(await take.write(MODEL, signal())).toBe('word0');
  expect(got).toEqual([16_000, 4_000]);
  expect(asked.some((item) => item.endsWith('/again'))).toBe(true);
});

test('a recording that was not begun, for want of a model, keeps its sound for the next try', async () => {
  answer = (path, method) => path === '/api/voice/recordings' && method === 'POST' ? Response.json({ error: 'voice_local_missing' }, { status: 409 }) : undefined;
  const take = begin();
  take.push(second());
  await settle();
  await expect(take.write(MODEL, signal())).rejects.toMatchObject({ code: 'voice_local_missing' });
  answer = () => undefined;
  expect(await take.write(MODEL, signal())).toBe('word0');
  expect(samples).toBe(16_000);
});

test('leaving stops it, and nothing it knows reaches any other server', async () => {
  state = 'open';
  answer = (path) => path.endsWith('/end') ? Response.json({ ...view(0), state: 'writing' }) : path.endsWith('/one') ? Response.json({ ...view(0), state: 'writing' }) : undefined;
  const take = begin();
  take.push(second());
  await settle();
  const leave = new AbortController();
  const writing = take.write(MODEL, leave.signal);
  await settle(20);
  leave.abort();
  await expect(writing).rejects.toMatchObject({ code: 'cancelled' });
  expect(asked.every((item) => / \/api\/voice\/recordings/.test(item))).toBe(true);
});

test('sound whose answers were all lost is sent again with what came after it, and all of it arrives once', async () => {
  const take = begin();
  const broken = new Promise((resolve) => { take.onBroken = resolve; });
  lost = true;
  take.push(second());
  await settle(20);
  take.push(second());
  take.push(second());
  await broken;
  lost = false;
  expect(await take.write(MODEL, signal())).toBe('word0 word1 word2');
  expect([samples, take.missing]).toEqual([3 * 16_000, 0]);
  take.drop();
}, 20_000);

test('what is said while Lumen starts again goes on behind what it has, and what only its memory had is named', async () => {
  const take = begin();
  take.push(second());
  take.push(second());
  await settle(20);
  expect(samples).toBe(2 * 16_000);
  // It starts again and found one second in the file.
  answer = (path) => path.endsWith('/sound') ? Response.json({ error: 'voice_recording_gone' }, { status: 404 }) : undefined;
  const broken = new Promise((resolve) => { take.onBroken = resolve; });
  take.push(second());
  take.push(second());
  await broken;
  samples = 16_000;
  answer = () => undefined;
  expect(await take.write(MODEL, signal())).toBe('word0 word1 word2');
  expect([samples, take.missing]).toEqual([3 * 16_000, 1]);
  take.drop();
});

test('Lumen says what is left. What a window of this browser still holds is not, even when Lumen has not heard it for long', async () => {
  const all = [{ id: 'one', at: 1, seconds: 3, open: true, bytes: 1 }, { id: 'two', at: 2, seconds: 4, open: false, bytes: 1 }];
  answer = () => Response.json({ recordings: all, later: 7_000 });
  const locks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  try {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { query: async () => ({ held: [{ name: 'lumen-dictation:one' }] }) } });
    expect(await leftTakes()).toEqual({ left: [all[1]!], later: 7_000 });
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { query: async () => ({ held: [] }) } });
    expect((await leftTakes()).left).toEqual(all);
  } finally {
    if (locks) Object.defineProperty(navigator, 'locks', locks);
    else delete (navigator as unknown as { locks?: unknown }).locks;
  }
});

test('for Google the yes goes along only with the person\'s own press, and Cancel takes it back before a new one', async () => {
  const bodies: Record<string, unknown>[] = [];
  const held: string[] = [];
  const through = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => { if (String(url).includes('/again')) bodies.push(JSON.parse(String(init!.body))); if (String(url).includes('/hold')) held.push(JSON.parse(String(init!.body)).yes); return through(url, init); }) as typeof fetch;
  answer = (path) => path.endsWith('/end') || path.endsWith('/one') ? Response.json({ ...view(0), state: 'writing' }) : undefined;
  const take = begin(TRANSCRIBE_MODEL);
  take.push(second());
  await settle(20);
  expect(asked.some((item) => /\/(again|end)$/.test(item))).toBe(false);
  const leave = new AbortController();
  const writing = take.write(TRANSCRIBE_MODEL, leave.signal);
  await settle(20);
  expect(bodies).toMatchObject([{ model: TRANSCRIBE_MODEL, consent: true }]);
  leave.abort();
  await expect(writing).rejects.toMatchObject({ code: 'cancelled' });
  answer = () => undefined;
  expect(await take.write(TRANSCRIBE_MODEL, signal())).toBe('word0');
  const [one, two] = bodies as { yes: string }[];
  expect(one!.yes).not.toBe(two!.yes);
  expect(held).toEqual([one!.yes]);
  const order = asked.filter((item) => /\/(again|hold)$/.test(item)).map((item) => item.split('/').at(-1));
  expect([order, samples]).toEqual([['again', 'hold', 'again'], 16_000]);
});
