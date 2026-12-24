import { afterEach, beforeEach, expect, test } from 'bun:test';
import { Script } from 'node:vm';
import { buildAssets } from '../src/server/assets';
import { drawsPdf, FRAME_CODE, FramedWorker, framesApart, PDF_FRAME, type Taken, untilFree } from '../src/ui/files/pdf-frame';
import { PDF_WORKER } from '../src/ui/files/pdf-limits';

interface Frame { rules: Record<string, string>; hidden: boolean; src: string; there: boolean; said: unknown[]; contentWindow: { postMessage(message: unknown): void }; setAttribute(name: string, value: string): void; remove(): void }
/** Just enough of a page for one hidden frame. */
function page() {
  const listeners = new Set<(event: unknown) => void>();
  const frames: Frame[] = [];
  const frame = () => {
    const made: Frame = { rules: {}, hidden: false, src: '', there: false, said: [], contentWindow: { postMessage: (message: unknown) => { made.said.push(message); } },
      setAttribute: (name: string, value: string) => { made.rules[name] = value; }, remove: () => { made.there = false; } };
    frames.push(made);
    return made;
  };
  const hear = (source: unknown, data: unknown) => { for (const listener of [...listeners]) listener({ source, data }); };
  Object.assign(globalThis, {
    document: { createElement: frame, body: { append: (item: Frame) => { item.there = true; } } },
    window: { addEventListener: (_: string, listener: (event: unknown) => void) => listeners.add(listener), removeEventListener: (_: string, listener: (event: unknown) => void) => listeners.delete(listener) },
  });
  return { frames, hear, listeners };
}
const before = { document: globalThis.document, window: globalThis.window };
let made: ReturnType<typeof page>;
beforeEach(() => { made = page(); });
afterEach(() => { Object.assign(globalThis, before); });

test('the worker gets its code first, then everything that was asked meanwhile, and is gone with its frame', async () => {
  const worker = new FramedWorker(async () => 'the code', 60_000);
  const [frame] = made.frames;
  expect(frame).toMatchObject({ rules: { sandbox: 'allow-scripts' }, hidden: true, src: PDF_FRAME, there: true });
  const heard: unknown[] = [];
  worker.onmessage = ({ data }) => heard.push(data);
  worker.postMessage({ id: 1 });
  expect(frame!.said).toEqual([]);
  made.hear(frame!.contentWindow, 'ready');
  await Bun.sleep(1);
  worker.postMessage({ id: 2 });
  expect(frame!.said).toEqual(['the code', { id: 1 }, { id: 2 }]);
  // Another window that says something is not the frame.
  made.hear({}, { id: 1, value: 'false' });
  made.hear(frame!.contentWindow, { id: 1, value: 'true' });
  expect(heard).toEqual([{ id: 1, value: 'true' }]);
  worker.terminate();
  expect(frame!.there).toBe(false);
  expect(made.listeners.size).toBe(0);
});

test('a frame whose process is gone is noticed, and one that answers is left alone', async () => {
  const worker = new FramedWorker(async () => 'code', 10);
  const [frame] = made.frames;
  let lost = 0, broke = 0;
  worker.onlost = () => { lost += 1; };
  worker.onerror = () => { broke += 1; };
  const answers = setInterval(() => { if (frame!.said.at(-1) === 'ping') made.hear(frame!.contentWindow, 'pong'); }, 3);
  made.hear(frame!.contentWindow, 'ready');
  await Bun.sleep(100);
  expect([lost, broke]).toEqual([0, 0]);
  clearInterval(answers);
  await Bun.sleep(100);
  expect([lost, broke]).toEqual([1, 0]);
  made.hear(frame!.contentWindow, 'broke');
  expect(broke).toBe(1);
  worker.terminate();
});

test('after a heavy file the next frame waits until the old process is gone, and not forever', async () => {
  const say = (used: number, left: number, apart: boolean): Taken => ({ used, left, most: 1_600, apart });
  // The frame is still known, then it is taken away, then its process ends.
  const answers = [say(2_863, 0, true), say(250, 2_863, false), say(250, 0, false)];
  let asked = 0;
  await untilFree(async () => answers[asked++], 1);
  expect(asked).toBe(3);
  asked = 0;
  await untilFree(async () => { asked += 1; return say(250, 180, false); }, 1);
  expect(asked).toBe(1);
  asked = 0;
  await untilFree(async () => { asked += 1; return say(250, 2_863, false); }, 1, 5);
  expect(asked).toBe(5);

  let free!: () => void;
  const worker = new FramedWorker(async () => 'code', 60_000, new Promise((done) => { free = done; }));
  const closed = new FramedWorker(async () => 'code', 60_000, new Promise((done) => setTimeout(done, 5)));
  closed.terminate();
  expect(made.frames.map(({ there }) => there)).toEqual([false, false]);
  free();
  await Bun.sleep(20);
  expect(made.frames.map(({ there }) => there)).toEqual([true, false]);
  worker.terminate();
});

/** A frame that answers like the real one. `together`: it works on the thread of the page, which stands still meanwhile. */
async function answers(together: (turn: number) => boolean) {
  await Bun.sleep(1);
  const frame = made.frames.at(-1)!;
  expect(frame).toMatchObject({ rules: { sandbox: 'allow-scripts' }, hidden: true, src: PDF_FRAME, there: true });
  let turn = 0;
  frame.contentWindow.postMessage = (message) => {
    expect(message).toBe('work');
    turn += 1;
    const worked = () => made.hear(frame.contentWindow, 'worked');
    if (together(turn)) setTimeout(() => { const end = performance.now() + 80; while (performance.now() < end); worked(); }, 0);
    else setTimeout(worked, 80);
  };
  made.hear({}, 'worked');
  made.hear(frame.contentWindow, 'ready');
  return { frame, turns: () => turn };
}

test('a browser that runs the frame on the thread of the page is told apart from one that does not', async () => {
  const same = framesApart();
  const first = await answers(() => true);
  expect(await same).toBe(false);
  expect(first.turns()).toBe(4);
  // The page was busy with something else in the first two turns.
  const other = framesApart();
  const second = await answers((turn) => turn < 3);
  expect(await other).toBe(true);
  expect(second.turns()).toBeGreaterThanOrEqual(3);
  expect([first.frame.there, second.frame.there, made.listeners.size]).toEqual([false, false, 0]);
  // It never came.
  expect(await framesApart(20)).toBeUndefined();
  expect(made.frames.at(-1)!.there).toBe(false);
});

test('the browser is asked once, again only when it gave no answer, and the desktop app not at all', async () => {
  let asked = 0;
  const says = (said: boolean | undefined) => async () => { asked += 1; return said; };
  expect(await drawsPdf(says(undefined))).toBe(false);
  expect(await drawsPdf(says(false))).toBe(false);
  expect(await drawsPdf(says(true))).toBe(false);
  expect(asked).toBe(2);
  Object.assign(globalThis.window, { lumenWindow: { memory: async () => undefined } });
  expect(await drawsPdf(says(false))).toBe(true);
  expect(asked).toBe(2);
});

test('the frame works at a stretch when it is asked to, and starts nothing for it', () => {
  const said: unknown[] = [];
  const parent = { postMessage: (message: unknown) => said.push(message) };
  const scope: { onmessage?: (event: unknown) => void } & Record<string, unknown> = { parent, performance };
  new Script(`${FRAME_CODE};globalThis.hear=onmessage`).runInNewContext(scope);
  const began = performance.now();
  (scope.hear as (event: unknown) => void)({ source: parent, data: 'work' });
  expect(performance.now() - began).toBeGreaterThanOrEqual(80);
  (scope.hear as (event: unknown) => void)({ source: {}, data: 'work' });
  expect(said).toEqual(['ready', 'worked']);
});

test('without its code the worker says that it broke', async () => {
  const worker = new FramedWorker(async () => { throw new Error('offline'); });
  const broke = new Promise((done) => { worker.onerror = done; });
  made.hear(made.frames[0]!.contentWindow, 'ready');
  await broke;
  worker.terminate();
});

test('the reader is one plain script, because Electron starts no module in a frame without an address', async () => {
  Object.assign(globalThis, before);
  const code = await new Response((await buildAssets())[PDF_WORKER]!.body).text();
  expect(() => new Script(code)).not.toThrow();
  expect(code).toStartWith('"use strict";');
  expect(code).not.toContain('import.meta');
}, 60_000);
