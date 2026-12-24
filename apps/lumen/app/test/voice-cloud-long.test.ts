import { afterEach, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import { recordingRoutes } from '../src/server/recording-routes';
import { AudioKey } from '../src/voice/audio-key';
import { Recordings, type RecordingOptions } from '../src/voice/recordings';
import { TRANSCRIBE_MODEL } from '../src/voice/types';
import { temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const RATE = 16_000;
const cleanups: (() => unknown)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const place = () => { const { home, cleanup } = temporaryHome(); cleanups.push(cleanup); return home; };
const GOOGLE = { model: TRANSCRIBE_MODEL, style: 'smart', language: 'vi' } as const;
const HERE = { ...GOOGLE, model: 'cohere-transcribe-2-nano' } as const;

/** Five seconds of sound and one of quiet, over and over. */
function talk(seconds: number) {
  const pcm = new Int16Array(seconds * RATE);
  for (let index = 0; index < pcm.length; index += 1) pcm[index] = Math.round(((index / RATE) % 6 < 5 ? 8_000 : 12) * Math.sin(index * 0.35));
  return Buffer.from(pcm.buffer);
}

function service(cloud: NonNullable<RecordingOptions['cloud']>, options: RecordingOptions = {}, home = place(), secrets = new Map<string, string>(), slow: () => Promise<void> = async () => {}) {
  const key = new AudioKey(home, { get: async ({ name }) => { await slow(); return secrets.get(name) ?? null; }, set: async ({ name, value }) => { secrets.set(name, value); }, delete: async ({ name }) => secrets.delete(name) });
  let here = 0;
  const recordings = new Recordings(home, {
    status: () => ({ supported: true, unchecked: false, models: [{ id: HERE.model, name: '', source: '', license: '', bytes: 1, downloaded: true }] }),
    transcribe: async () => { here += 1; return `here${here}`; },
  }, key, { cloudTries: [1, 1], ...options, cloud });
  cleanups.push(() => recordings.close());
  const until = async (id: string, check: (view: ReturnType<Recordings['look']>) => boolean) => {
    for (;;) { const view = recordings.look(id, 0); if (check(view)) return view; await Bun.sleep(1); }
  };
  const said = async (pcm: Buffer) => {
    const { id } = recordings.start(GOOGLE);
    await until(id, ({ place }) => place === 'disk');
    for (let at = 0; at < pcm.length; at += 20 * RATE * 2) recordings.add(id, at / 2, Buffer.from(pcm.subarray(at, at + 20 * RATE * 2)), 0);
    recordings.end(id, 0);
    return id;
  };
  return { recordings, until, said, here: () => here, files: () => readdirSync(join(home, 'voice')).filter((name) => name.endsWith('.sound')) };
}
const settled = ({ state }: { state: string }) => state === 'done' || state === 'failed';
/** Presses "Send to Google". Gives back that yes. */
async function agree(recordings: Recordings, id: string, yes: string = crypto.randomUUID()) {
  await recordings.again(id, GOOGLE, 0, '', false, yes);
  return yes;
}
const inside = (audio: string) => Buffer.from(audio, 'base64').subarray(44);

test('Google gets nothing before the yes, then every sample once and in order, in pieces of at most four minutes', async () => {
  const got: Buffer[] = [];
  let [now, most] = [0, 0];
  const { recordings, until, said, files } = service(async ({ audio, mime }) => {
    most = Math.max(most, now += 1);
    expect([mime, Buffer.from(audio, 'base64').toString('latin1', 0, 4)]).toEqual(['audio/wav', 'RIFF']);
    got.push(inside(audio));
    await Bun.sleep(1);
    now -= 1;
    return `part${got.length}`;
  });
  const pcm = talk(17 * 60);
  const id = await said(pcm);
  await Bun.sleep(20);
  expect([got.length, recordings.look(id, 0).state, files().length]).toEqual([0, 'writing', 1]);
  await expect(recordings.again(id, GOOGLE, 0)).rejects.toThrow('voice_consent_required');
  expect(got).toHaveLength(0);
  await agree(recordings, id);
  const view = await until(id, settled);
  expect(view).toMatchObject({ state: 'done', seconds: 17 * 60, text: got.map((_, index) => `part${index + 1}`).join(' ') });
  // Only quiet at the very end may be left out.
  const all = Buffer.concat(got);
  expect(pcm.length - all.length).toBeLessThanOrEqual(2 * RATE * 2);
  expect(all.equals(pcm.subarray(0, all.length))).toBe(true);
  expect([most, Math.max(...got.map(({ length }) => length)) <= 4 * 60 * RATE * 2, got.length]).toEqual([1, true, 5]);
  recordings.remove(id);
  expect(files()).toEqual([]);
});

test('the connection goes in the middle: it says so, keeps everything, and goes on where it stopped', async () => {
  const got: number[] = [];
  let offline = false;
  let asked = 0;
  const { recordings, until, said, files } = service(async ({ audio }) => {
    asked += 1;
    if (got.length === 2 && !offline && asked === 3) offline = true;
    if (offline) throw new LumenError('provider_error', 502);
    got.push(inside(audio).length);
    return `part${got.length}`;
  });
  const id = await said(talk(15 * 60));
  await agree(recordings, id);
  expect(await until(id, settled)).toMatchObject({ state: 'failed', error: 'provider_error' });
  // Tried three times, and then not by itself any more.
  await Bun.sleep(20);
  expect([asked, got.length, files().length]).toEqual([5, 2, 1]);
  offline = false;
  await agree(recordings, id);
  expect((await until(id, settled)).text).toBe('part1 part2 part3 part4');
  expect(got).toHaveLength(4);
});

test('taking the yes back ends the request that runs and sends no other, until it is given again', async () => {
  let asked = 0;
  let stopped = 0;
  let wait = true;
  const { recordings, until, said, here } = service((_, signal) => new Promise((resolve, reject) => {
    asked += 1;
    if (!wait || asked === 1) return resolve(`part${asked}`);
    signal.addEventListener('abort', () => { stopped += 1; reject(new LumenError('cancelled', 499)); }, { once: true });
  }));
  const id = await said(talk(11 * 60));
  const first = await agree(recordings, id);
  while (asked < 2) await Bun.sleep(1);
  recordings.hold(id, first);
  await Bun.sleep(20);
  const view = recordings.look(id, 0);
  expect([asked, stopped, view.state, view.error, view.words[0]]).toEqual([2, 1, 'writing', undefined, 'part1']);
  // Its window goes: that is no yes either.
  await agree(recordings, id);
  while (asked < 3) await Bun.sleep(1);
  recordings.letGo(id);
  await Bun.sleep(20);
  expect([asked, stopped]).toEqual([3, 2]);
  wait = false;
  // Taken back and given again at once, before the last one has ended.
  const quick = await agree(recordings, id);
  recordings.hold(id, quick);
  await agree(recordings, id);
  // The first Cancel arrives a second time, late. It is not about this yes.
  recordings.hold(id, quick);
  const { text } = await until(id, settled);
  expect(text!.split(' ')).toHaveLength(3);
  expect(here()).toBe(0);
});

test('a model on this Mac can take over, and then Google gets nothing more', async () => {
  let asked = 0;
  const { recordings, until, said, here } = service((_, signal) => new Promise((resolve, reject) => {
    asked += 1;
    if (asked === 1) return resolve('google');
    signal.addEventListener('abort', () => reject(new LumenError('cancelled', 499)), { once: true });
  }));
  const id = await said(talk(9 * 60));
  await agree(recordings, id);
  while (asked < 2) await Bun.sleep(1);
  await recordings.again(id, HERE, 0);
  const view = await until(id, settled);
  expect([view.state, asked, view.text!.startsWith('google here1'), here() > 5]).toEqual(['done', 2, true, true]);
});

test('over the local API only the exact yes counts', async () => {
  let asked = 0;
  const { recordings, until, said } = service(async () => { asked += 1; return 'words'; });
  const again = recordingRoutes(recordings).find(({ path }) => path.endsWith('/again'))!;
  const id = await said(talk(10));
  const ask = async (more: object) => again.handle({ params: { id }, query: new URLSearchParams(), body: { ...GOOGLE, have: 0, ...more } } as unknown as Parameters<typeof again.handle>[0]);
  await expect(ask({})).rejects.toThrow('voice_consent_required');
  for (const consent of [false, 'true', 1]) await expect(ask({ consent })).rejects.toThrow('invalid_request');
  expect(asked).toBe(0);
  await expect(ask({ consent: true })).rejects.toThrow('voice_consent_required');
  await expect(ask({ yes: crypto.randomUUID() })).rejects.toThrow('voice_consent_required');
  expect(asked).toBe(0);
  await ask({ consent: true, yes: crypto.randomUUID() });
  expect((await until(id, settled)).text).toBe('words');
  expect(asked).toBe(1);
});

for (const [what, stop] of [
  ['Cancel', (recordings: Recordings, id: string, yes: string) => recordings.hold(id, yes)],
  ['closing the window', (recordings: Recordings, id: string, yes: string) => recordings.letGo(id, 'app', yes)],
] as const) {
  test(`${what} while the Keychain still asks for a recording from before: Google gets nothing`, async () => {
    const [home, secrets] = [place(), new Map<string, string>()];
    let asked = 0;
    const cloud = async () => { asked += 1; return 'words'; };
    const before = service(cloud, {}, home, secrets);
    const id = await before.said(talk(30));
    before.recordings.close();
    let open!: () => void;
    const answer = new Promise<void>((resolve) => { open = resolve; });
    const { recordings } = service(cloud, {}, home, secrets, () => answer);
    const yes = crypto.randomUUID();
    const again = recordings.again(id, GOOGLE, 0, 'app', false, yes);
    await Bun.sleep(5);
    stop(recordings, id, yes);
    open();
    await again;
    await Bun.sleep(30);
    expect([asked, recordings.look(id, 0, 'app').state]).toEqual([0, 'writing']);
    // It is all still here, and a new yes sends it.
    await recordings.again(id, GOOGLE, 0, 'app', false, crypto.randomUUID());
    for (;;) { if (recordings.look(id, 0, 'app').state === 'done') break; await Bun.sleep(1); }
    expect(asked).toBe(1);
  });
}

test('Cancel that arrives before the yes it takes back still counts', async () => {
  let asked = 0;
  const { recordings, said } = service(async () => { asked += 1; return 'words'; });
  const id = await said(talk(30));
  const yes = crypto.randomUUID();
  recordings.hold(id, yes);
  await agree(recordings, id, yes);
  await Bun.sleep(20);
  expect(asked).toBe(0);
});

test('discarding while the Keychain still asks sends nothing and leaves nothing', async () => {
  const [home, secrets] = [place(), new Map<string, string>()];
  let asked = 0;
  const cloud = async () => { asked += 1; return 'words'; };
  const before = service(cloud, {}, home, secrets);
  const id = await before.said(talk(30));
  before.recordings.close();
  let open!: () => void;
  const answer = new Promise<void>((resolve) => { open = resolve; });
  const { recordings, files } = service(cloud, {}, home, secrets, () => answer);
  const again = recordings.again(id, GOOGLE, 0, '', false, crypto.randomUUID()).then(() => 'open', () => 'gone');
  await Bun.sleep(5);
  recordings.remove(id);
  open();
  expect(await again).toBe('gone');
  await Bun.sleep(20);
  expect([asked, files()]).toEqual([0, []]);
});

test('a yes that waits for the Keychain while the project is told to stay on this Mac sends nothing', async () => {
  const [home, secrets] = [place(), new Map<string, string>()];
  let asked = 0;
  const cloud = async () => { asked += 1; return 'words'; };
  const before = service(cloud, {}, home, secrets);
  const id = await before.said(talk(30));
  before.recordings.close();
  let open!: () => void;
  const answer = new Promise<void>((resolve) => { open = resolve; });
  const { recordings, until } = service(cloud, {}, home, secrets, () => answer);
  const again = agree(recordings, id);
  await Bun.sleep(5);
  recordings.stayHere();
  open();
  await again;
  await Bun.sleep(20);
  expect([asked, recordings.look(id, 0)]).toMatchObject([0, { state: 'failed', error: 'voice_stays_here', words: [] }]);
  await agree(recordings, id);
  expect((await until(id, settled)).state).toBe('done');
  expect(asked).toBe(1);
});

test('nothing more goes out between two tries once the yes is gone, nor for a window that is not heard any more', async () => {
  let asked = 0;
  const { recordings, said } = service(async () => { asked += 1; throw new LumenError('provider_error', 502); }, { cloudTries: [40, 40, 40] });
  const id = await said(talk(30));
  const yes = await agree(recordings, id);
  while (!asked) await Bun.sleep(1);
  recordings.hold(id, yes);
  await Bun.sleep(80);
  expect([asked, recordings.look(id, 0).error]).toEqual([1, undefined]);
  let sent = 0;
  const other = service(async () => { sent += 1; await Bun.sleep(60); return 'part'; }, { tickMs: 1 });
  const long = await other.said(talk(9 * 60));
  await agree(other.recordings, long);
  await Bun.sleep(200);
  expect([sent, other.recordings.leftovers().length]).toEqual([1, 1]);
});
