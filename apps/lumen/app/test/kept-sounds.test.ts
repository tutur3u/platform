import { afterEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dispatch } from '../src/server/router';
import { keptSoundRoutes } from '../src/server/recording-routes';
import { KeptPlayer } from '../src/ui/lib/kept-player';
import { forgetSounds, moveSounds, placeSound, sendSounds } from '../src/ui/lib/placed-sounds';
import { encodeWav } from '../src/ui/lib/voice-pcm';
import { keptFile } from '../src/ui/voice-kept-api';
import { watchKeepDays } from '../src/voice/keep-days';
import { KeptSounds, PART_SECONDS } from '../src/voice/kept-sounds';
import { Recordings } from '../src/voice/recordings';
import { SealedWriter } from '../src/voice/sealed-file';
import type { KeptSounds as Listed } from '../src/voice/types';
import { eventually } from './browser-page';
import { temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const RATE = 16_000;
const DAY = 86_400_000;
const KEY = randomBytes(32);
const cleanups: (() => unknown)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const place = () => { const { home, cleanup } = temporaryHome(); cleanups.push(cleanup); return home; };
const tone = (seconds: number) => { const pcm = Buffer.alloc(seconds * RATE * 2); for (let at = 0; at < pcm.length; at += 2) pcm.writeInt16LE((at / 2) % 30_000, at); return pcm; };

function store(home = place(), key: Buffer | undefined = KEY, now = () => Date.now()) {
  const kept = new KeptSounds(home, { find: async () => key }, now);
  cleanups.push(() => kept.close());
  const folder = join(home, 'voice');
  /** As a finished recording leaves it: a first piece about it, then its sound in pieces of a second or two. */
  const record = (pcm: Buffer, at = Date.now()) => {
    const id = crypto.randomUUID();
    mkdirSync(folder, { recursive: true });
    const path = join(folder, `${id}.${process.pid}.sound`);
    const writer = new SealedWriter(path, KEY, id);
    writer.add(Buffer.from('{}'));
    for (let from = 0; from < pcm.length; from += 50_000) writer.add(pcm.subarray(from, from + 50_000));
    writer.add(new Uint8Array(), true);
    writer.close();
    return { id, path, added: kept.add(path, { id, at, seconds: pcm.length / 2 / RATE }) };
  };
  return { home, kept, folder, record, files: () => existsSync(folder) ? readdirSync(folder).filter((name) => name !== 'kept.json') : [] };
}

describe('recordings that stay', () => {
  test('are listed, played in parts that are exactly what was said, and only their owner can open the files', async () => {
    const { kept, folder, record } = store();
    const pcm = tone(70);
    const { id, path } = record(pcm);
    expect(existsSync(path)).toBe(false);
    expect(kept.list()).toMatchObject({ days: null, recordings: [{ id, seconds: 70 }] });
    expect(kept.list().bytes).toBe(statSync(join(folder, `${id}.kept`)).size);
    const parts: Buffer[] = [];
    for (let from = 0; from < 70; from += PART_SECONDS) parts.push((await kept.sound(id, from)).pcm);
    expect(Buffer.concat(parts).equals(pcm)).toBe(true);
    expect((await kept.sound(id, 12.5)).pcm.subarray(0, 8)).toEqual(pcm.subarray(12.5 * RATE * 2, 12.5 * RATE * 2 + 8));
    expect((await kept.sound(id, 99)).pcm).toHaveLength(0);
    // Neither the sound nor words are readable on the disk.
    expect(readFileSync(join(folder, `${id}.kept`)).includes(pcm.subarray(4_000, 4_032))).toBe(false);
    if (process.platform !== 'win32') for (const name of readdirSync(folder)) expect(statSync(join(folder, name)).mode & 0o077).toBe(0);
  });

  test('know their message, and go with their chat, one by one or all together', () => {
    const { kept, record, files } = store();
    const [one, two, three] = [record(tone(1)), record(tone(2)), record(tone(3))];
    kept.link([one!.id, two!.id, 'unknown', '../../lumen.db'], 'chat-1', 'turn-1');
    expect(kept.list().recordings.filter(({ chat, turn }) => chat === 'chat-1' && turn === 'turn-1')).toHaveLength(2);
    expect(kept.removeChat('chat-2')).toBe(0);
    expect(kept.removeChat('chat-1')).toBe(2);
    expect(kept.list().recordings.map(({ id }) => id)).toEqual([three!.id]);
    expect(kept.remove('../kept')).toBe(0);
    record(tone(1));
    expect(kept.removeAll()).toBe(2);
    expect(files()).toEqual([]);
  });

  test('stay until deleted, or as long as chosen, also when that is made shorter', () => {
    const home = place();
    let now = Date.now();
    const { kept, record, files } = store(home, KEY, () => now);
    record(tone(1), now - 40 * DAY);
    const fresh = record(tone(1), now);
    expect(kept.list().recordings).toHaveLength(2);
    kept.keep(30);
    expect(kept.list().recordings.map(({ id }) => id)).toEqual([fresh.id]);
    now += 31 * DAY;
    // At the next start, with nobody looking.
    store(home, KEY, () => now);
    expect(files()).toEqual([]);
    kept.keep(0);
    expect(record(tone(1)).added).toBe(false);
    expect(kept.list()).toMatchObject({ days: 0, recordings: [] });
  });

  test('without the list they can still be played and deleted, and without the key only deleted', async () => {
    const { home, kept, folder, record } = store();
    const { id } = record(tone(3));
    writeFileSync(join(folder, 'kept.json'), '{"days":');
    expect(kept.list().recordings).toMatchObject([{ id, seconds: expect.closeTo(3, 1) }]);
    expect((await kept.sound(id, 0)).seconds).toBe(3);
    const other = store(home, randomBytes(32));
    await expect(other.kept.sound(id, 0)).rejects.toThrow('voice_key_gone');
    const none = new KeptSounds(home, { find: async () => { throw new Error('locked'); } });
    cleanups.push(() => none.close());
    await expect(none.sound(id, 0)).rejects.toThrow('voice_key_closed');
    expect(other.kept.remove(id)).toBe(1);
  });

  test('a list that cannot be read is never taken for a choice, and only a new choice replaces it', () => {
    const { home, kept, folder, record, files } = store();
    record(tone(1));
    const list = join(folder, 'kept.json');
    writeFileSync(list, '{"days":0,');
    record(tone(1), Date.now() - 400 * DAY);
    // Another start looks for old ones too.
    store(home);
    expect(kept.list()).toMatchObject({ days: null, unread: true, recordings: [{}, {}] });
    // Which are of a chat stands only there, so deleting those says that it cannot.
    expect(() => kept.removeChat('any')).toThrow('voice_list_unread');
    expect(kept.list().recordings).toHaveLength(2);
    expect([readFileSync(list, 'utf8'), files().length]).toEqual(['{"days":0,', 2]);
    kept.keep(null);
    expect(kept.list().unread).toBeUndefined();
  });

  test('those of a project nobody opens go on their day too, and other projects keep theirs', () => {
    const [old, other] = [store(), store()];
    old.kept.keep(7);
    old.record(tone(1), Date.now() - 8 * DAY);
    const fresh = old.record(tone(1));
    other.record(tone(1), Date.now() - 8 * DAY);
    old.kept.close();
    const folders = [join(old.home, 'not-there'), old.home, other.home];
    watchKeepDays(() => folders)();
    expect(old.files()).toEqual([`${fresh.id}.kept`]);
    expect(other.files()).toHaveLength(1);
  });

  test('a changed file is not played', async () => {
    const { kept, folder, record } = store();
    const { id } = record(tone(4));
    const file = join(folder, `${id}.kept`);
    const bytes = readFileSync(file);
    bytes[200]! ^= 1;
    writeFileSync(file, bytes);
    await expect(kept.sound(id, 0)).rejects.toThrow('voice_recording_damaged');
  });

  test('a file that is damaged further on, or cut short, plays up to there and says so', async () => {
    const { kept, folder, record } = store();
    const [whole, changed, cut] = [record(tone(20)), record(tone(20)), record(tone(20))];
    expect(await kept.sound(whole!.id, 0)).toMatchObject({ seconds: 20, damaged: false });
    // Played before it was damaged: what was looked up then does not hold any more.
    expect(await kept.sound(changed!.id, 0)).toMatchObject({ seconds: 20, damaged: false });
    const file = (id: string) => join(folder, `${id}.kept`);
    const bytes = readFileSync(file(changed!.id));
    bytes[bytes.length >> 1]! ^= 1;
    writeFileSync(file(changed!.id), bytes);
    writeFileSync(file(cut!.id), readFileSync(file(cut!.id)).subarray(0, 300_000));
    for (const { id } of [changed!, cut!]) {
      const { seconds, damaged } = await kept.sound(id, 0);
      expect(damaged).toBe(true);
      expect(seconds).toBeGreaterThan(5);
      expect(seconds).toBeLessThan(11);
    }
  });

  test('a file cut short is damaged also without the list, and one that a crash cut short is not', async () => {
    const { home, kept, folder, record } = store();
    const { id } = record(tone(20));
    writeFileSync(join(folder, `${id}.kept`), readFileSync(join(folder, `${id}.kept`)).subarray(0, 500_000));
    rmSync(join(folder, 'kept.json'));
    expect(await kept.sound(id, 0)).toMatchObject({ damaged: true });
    const crashed = crypto.randomUUID();
    const path = join(folder, `${crashed}.${process.pid}.sound`);
    const writer = new SealedWriter(path, KEY, crashed);
    writer.add(Buffer.from('{}'));
    for (let time = 0; time < 5; time += 1) writer.add(tone(1));
    writer.close();
    expect(kept.add(path, { id: crashed, at: 1, seconds: 5, cut: true })).toBe(true);
    kept.link([crashed], 'chat', 'turn');
    expect(await store(home).kept.sound(crashed, 0)).toMatchObject({ seconds: 5, damaged: false });
  });

  test('a finished dictation goes there, a dropped one and one in memory do not, and an offered one does when Lumen ends', async () => {
    const { home, kept, files } = store();
    const make = (key = { find: async () => KEY as Buffer | undefined, make: async () => KEY }) => {
      const recordings = new Recordings(home, {
        status: () => ({ supported: true, unchecked: false, models: [{ id: 'cohere-transcribe-2-nano', name: '', source: '', license: '', bytes: 1, downloaded: true }] }), transcribe: async () => 'word',
      }, key, { kept });
      cleanups.push(() => recordings.close());
      const say = async () => {
        const { id } = recordings.start({ model: 'cohere-transcribe-2-nano', style: 'smart', language: 'en' });
        while (recordings.look(id, 0).place === 'waiting') await Bun.sleep(1);
        recordings.add(id, 0, tone(2), 0);
        recordings.end(id, 0);
        while (recordings.look(id, 0).state !== 'done') await Bun.sleep(1);
        return id;
      };
      return { recordings, say };
    };
    const { recordings, say } = make();
    const [first, second] = [await say(), await say()];
    expect(recordings.keep(first)).toBe(true);
    recordings.remove(second);
    expect(files()).toEqual([`${first}.kept`]);
    expect((await kept.sound(first, 0)).pcm.equals(tone(2))).toBe(true);
    const locked = make({ find: async () => undefined, make: async () => { throw new Error('locked'); } });
    expect(locked.recordings.keep(await locked.say())).toBe(false);
    expect(files()).toHaveLength(1);
    const left = crypto.randomUUID();
    writeFileSync(join(home, 'voice', `${left}.999999-1000.sound`), Buffer.alloc(40_000));
    recordings.offer(left);
    recordings.close();
    expect(files().sort()).toEqual([`${first}.kept`, `${left}.kept`].sort());
  });

  test('those that never reached a message are listed too, and go with all the others, but not one somebody speaks into', async () => {
    const { home, kept, folder, record, files } = store();
    const recordings = new Recordings(home, {
      status: () => ({ supported: true, unchecked: false, models: [{ id: 'cohere-transcribe-2-nano', name: '', source: '', license: '', bytes: 1, downloaded: true }] }), transcribe: async () => 'word',
    }, { find: async () => KEY, make: async () => KEY }, { kept });
    cleanups.push(() => recordings.close());
    const routes = keptSoundRoutes(kept, () => {}, recordings);
    const call = (method: string, path: string, body?: unknown) => dispatch(routes, new Request(`http://localhost/api/voice/kept${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })) as Promise<Listed>;
    const { id: speaking } = recordings.start({ model: 'cohere-transcribe-2-nano', style: 'smart', language: 'en' }, 'app');
    while (recordings.look(speaking, 0, 'app').place !== 'disk') await Bun.sleep(1);
    recordings.add(speaking, 0, tone(2), 0, 'app');
    const [own] = files();
    const leave = () => writeFileSync(join(folder, `${crypto.randomUUID()}.1-1000.sound`), Buffer.alloc(40_000));
    for (const [path, body] of [['/delete', { all: true }], ['/days', { days: 0 }]] as const) {
      if (path === '/delete') record(tone(1));
      leave();
      const before = await call('GET', '');
      expect([before.waiting!.length, before.bytes >= 40_000 + before.recordings.length * 32_000]).toEqual([1, true]);
      expect(await call('POST', path, body)).toMatchObject({ recordings: [], waiting: [], bytes: 0 });
      expect(files()).toEqual([own!]);
    }
  });

  test('deleting is recorded without saying what was in it, and a request without a target deletes nothing', async () => {
    const { kept, record } = store();
    const events: { action: string; outcome: string }[] = [];
    const routes = keptSoundRoutes(kept, (event) => { events.push(event); });
    const call = (method: string, path: string, body?: unknown) => dispatch(routes, new Request(`http://localhost/api/voice/kept${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }))
      .then(() => 'done', (error: Error) => error.message);
    const { id } = record(tone(1));
    record(tone(1));
    for (const body of [{}, { all: false }, { chat: '' }, { everything: true }]) expect(await call('POST', '/delete', body)).toBe('invalid_request');
    for (const days of [1, '7', undefined]) expect(await call('POST', '/days', { days })).toBe('invalid_request');
    expect(kept.list().recordings).toHaveLength(2);
    expect(await call('DELETE', `/${id}`)).toBe('done');
    expect(await call('POST', '/delete', { all: true })).toBe('done');
    expect(await call('POST', '/days', { days: 7 })).toBe('done');
    expect(events.map(({ action, outcome }) => `${action} ${outcome}`)).toEqual(['voice.recordings_deleted accepted', 'voice.recordings_deleted accepted', 'voice.recordings_keep days_7']);
  });
});

describe('on the page', () => {
  test('a recording is linked with the message it was sent in, and waits again when that fails', async () => {
    const linked: unknown[][] = [];
    let asked = 0;
    const link = async (...values: unknown[]) => { linked.push(values); };
    const client = { invalidateQueries: async () => { asked += 1; } };
    placeSound('', 'a');
    moveSounds('', 'chat');
    const failed = sendSounds('chat', link as never);
    // Said while the first message was on its way.
    placeSound('chat', 'b');
    failed(undefined, client);
    const sent = sendSounds('chat', link as never);
    placeSound('chat', 'c');
    sent('turn-1', client);
    await Bun.sleep(1);
    expect([linked, asked]).toEqual([[[['a', 'b'], 'chat', 'turn-1']], 1]);
    forgetSounds('chat');
    sendSounds('chat', link as never)('turn-2', client);
    expect(linked).toHaveLength(1);
  });

  test('a saved file is the whole recording', async () => {
    const pcm = tone(65);
    const original = globalThis.fetch;
    cleanups.push(() => { globalThis.fetch = original; });
    globalThis.fetch = (async (url: string) => {
      const from = Number(new URL(url, 'http://x').searchParams.get('from')) * RATE * 2;
      return Response.json({ audio: pcm.subarray(from, from + PART_SECONDS * RATE * 2).toString('base64'), seconds: 65 });
    }) as typeof fetch;
    const file = Buffer.from(await (await keptFile({ id: 'x' })).file.arrayBuffer());
    expect(file.equals(Buffer.from(encodeWav([new Int16Array(new Uint8Array(pcm).buffer)])))).toBe(true);
  });

  test('it plays part after part, stands still when paused, and jumps', async () => {
    const asked: number[] = [];
    const started: number[] = [];
    const context = {
      currentTime: 0, destination: {}, createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
      createBufferSource: () => ({ buffer: null, connect() {}, start: (when: number) => { started.push(when); }, stop() {} }),
      suspend: async () => {}, resume: async () => {}, close: async () => {},
    };
    const player = new KeptPlayer(async (_id, from) => { asked.push(from); return { pcm: new Uint8Array(tone(Math.min(30, 65 - from))), seconds: 65, damaged: false }; }, () => context as never);
    cleanups.push(() => player.stop());
    player.play('one', 65);
    await eventually(() => player.current()?.state === 'playing');
    expect([asked, started, player.at]).toEqual([[0], [0], 0]);
    context.currentTime = 25;
    await eventually(() => asked.length === 2);
    expect([asked, player.at]).toEqual([[0, 30], 25]);
    await eventually(() => started.length === 2);
    expect(started).toEqual([0, 30]);
    player.pause();
    expect(player.current()?.state).toBe('paused');
    player.resume();
    context.currentTime = 0;
    player.seek(60);
    await eventually(() => player.current()?.state === 'playing');
    expect([asked.at(-1), player.at]).toEqual([60, 60]);
    context.currentTime = 5;
    await eventually(() => !player.current());
  });
});
