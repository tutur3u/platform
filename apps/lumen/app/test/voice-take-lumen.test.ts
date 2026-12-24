import { afterEach, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import type { LumenError } from '../src/errors';
import { recordingRoutes } from '../src/server/recording-routes';
import { dispatch } from '../src/server/router';
import { leftTakes, Take } from '../src/ui/lib/voice-take';
import { Recordings } from '../src/voice/recordings';
import { temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

/** The page and Lumen together: the real requests on the real routes, with an invented sound and a model that only counts. */
const RATE = 16_000;
const MODEL = 'cohere-transcribe-2-nano';
const KEY = randomBytes(32);
const cleanups: (() => unknown)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const second = (from: number) => new Int16Array(RATE).map((_, index) => Math.round(8_000 * Math.sin((from * RATE + index) * 0.35)));
const signal = () => new AbortController().signal;

function start(home: string) {
  const got: Buffer[] = [];
  const recordings = new Recordings(home, {
    status: () => ({ supported: true, unchecked: false, models: [{ id: MODEL, name: '', source: '', license: '', bytes: 1, downloaded: true }] }),
    transcribe: async (_model, audio) => { got.push(Buffer.from(audio)); return 'word'; },
  }, { find: async () => KEY, make: async () => KEY });
  cleanups.push(() => recordings.close());
  return { recordings, got, routes: recordingRoutes(recordings) };
}
function connect() {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  const lumen = { ...start(home), fault: undefined as 'down' | 'lost' | undefined, again: () => { lumen.recordings.close(); Object.assign(lumen, start(home)); } };
  const original = globalThis.fetch;
  cleanups.push(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string, { signal: _signal, keepalive: _keepalive, ...init }: RequestInit = {}) => {
    if (lumen.fault === 'down') throw new TypeError('refused');
    const answer = await dispatch(lumen.routes, new Request(`http://localhost${url}`, init))
      .then((value) => Response.json(value), (error: LumenError) => Response.json({ error: error.code }, { status: error.status ?? 500 }));
    if (lumen.fault === 'lost' && url.includes('/sound')) throw new TypeError('the answer never came');
    return answer;
  }) as typeof fetch;
  return lumen;
}
const said = (count: number) => Buffer.concat(Array.from({ length: count }, (_, index) => Buffer.from(second(index).buffer)));

test('every answer to a piece is lost: all that was said arrives once and in order', async () => {
  const lumen = connect();
  const take = new Take(MODEL);
  const broken = new Promise((resolve) => { take.onBroken = resolve; });
  take.push(second(0));
  await Bun.sleep(30);
  lumen.fault = 'lost';
  for (const index of [1, 2, 3]) { take.push(second(index)); await Bun.sleep(5); }
  await broken;
  lumen.fault = undefined;
  await take.write(MODEL, signal());
  expect(Buffer.concat(lumen.got).equals(said(4))).toBe(true);
  take.drop();
}, 20_000);

test('Lumen starts again while somebody speaks: nothing that was said until then is missing', async () => {
  const lumen = connect();
  const take = new Take(MODEL);
  const broken = new Promise((resolve) => { take.onBroken = resolve; });
  take.push(second(0));
  take.push(second(1));
  while (lumen.recordings.later() === undefined) await Bun.sleep(1);
  await Bun.sleep(50);
  lumen.fault = 'down';
  lumen.again();
  for (const index of [2, 3, 4, 5]) take.push(second(index));
  await broken;
  lumen.fault = undefined;
  await take.write(MODEL, signal());
  expect(Buffer.concat(lumen.got).equals(said(6))).toBe(true);
  expect(take.missing).toBe(0);
  take.drop();
}, 20_000);

test('another browser is offered nothing that is being spoken, and gets it once its window went away', async () => {
  const lumen = connect();
  const take = new Take(MODEL);
  take.push(second(0));
  while (lumen.recordings.later() === undefined) await Bun.sleep(1);
  await Bun.sleep(30);
  const ask = () => fetch('/api/voice/recordings?window=other').then((response) => response.json()) as Promise<{ recordings: unknown[]; later?: number }>;
  expect(await ask()).toEqual({ recordings: [], later: expect.any(Number) });
  expect(await leftTakes()).toMatchObject({ left: [] });
  take.away();
  await Bun.sleep(5);
  expect((await ask()).recordings).toHaveLength(1);
  take.drop();
});
