import { afterEach, describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../src/errors';
import type { Keychain } from '../src/secrets/keychain-access';
import { processStartedAt } from '../src/cli-instance';
import { RECORDINGS_SERVICE, AudioKey } from '../src/voice/audio-key';
import { Cutter, type Stretch } from '../src/voice/cutter';
import { KeptSounds } from '../src/voice/kept-sounds';
import { oneAtATime } from '../src/voice/one-at-a-time';
import { Recordings, type RecordingOptions } from '../src/voice/recordings';
import { SealedReader, SealedWriter } from '../src/voice/sealed-file';
import { temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

const RATE = 16_000;
const cleanups: (() => unknown)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const place = () => { const { home, cleanup } = temporaryHome(); cleanups.push(cleanup); return home; };
const CHOSEN = { model: 'cohere-transcribe-2-nano', style: 'smart', language: 'vi' } as const;

function memoryKeychain() {
  const kept = new Map<string, string>();
  const id = ({ service, name }: { service: string; name: string }) => `${service} ${name}`;
  const keychain: Keychain = {
    get: async (query) => kept.get(id(query)) ?? null,
    set: async (entry) => { kept.set(id(entry), entry.value); },
    delete: async (query) => kept.delete(id(query)),
  };
  return { kept, keychain };
}

/** The name a file has while that process writes it. */
const running = (pid: number) => `${crypto.randomUUID()}.${pid}-${Date.parse(processStartedAt(pid)!) / 1000}.sound`;

/** Speech of `spoken` seconds, then a pause, over and over. Every word group has a loudness of its own, so it can be told from the next. */
function talk(seconds: number, spoken = 5, pause = 1) {
  const pcm = new Int16Array(seconds * RATE);
  for (let index = 0; index < pcm.length; index += 1) {
    const at = (index / RATE) % (spoken + pause);
    pcm[index] = Math.round((at < spoken ? 8_000 : 12) * Math.sin(index * 0.35));
  }
  return pcm;
}
/** All of its sound, as the model would get it. */
const all = (recordings: Recordings, id: string) => {
  const inside = recordings as unknown as { open: Map<string, object>; sound(recording: object, part: { from: number; to: number }): Buffer };
  return inside.sound(inside.open.get(id)!, { from: 0, to: Number.POSITIVE_INFINITY });
};
const bytes = (pcm: Int16Array) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);

describe('the encrypted file', () => {
  const key = randomBytes(32);
  const id = crypto.randomUUID();
  const parts = ['first words', 'second words', 'third words'].map((text) => Buffer.from(text));
  function written(last = true) {
    const path = join(place(), 'x.sound');
    const writer = new SealedWriter(path, key, id);
    for (const part of parts) writer.add(part);
    if (last) writer.add(new Uint8Array(), true);
    writer.close();
    return path;
  }
  const read = (path: string, given: Buffer | undefined = key, name = id) => {
    const reader = new SealedReader(path, given, name);
    try {
      const { found, whole } = reader.pieces();
      return { whole, text: found.map(({ at }, piece) => reader.read(piece, at).toString()).filter(Boolean) };
    } finally { reader.close(); }
  };
  const texts = parts.map(String);

  test('gives back what went in, for the owner only, and shows nothing of it', () => {
    const path = written();
    expect(read(path)).toEqual({ whole: true, text: texts });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const raw = readFileSync(path);
    for (const text of texts) expect(raw.includes(text)).toBe(false);
    expect(raw.includes(key)).toBe(false);
    expect(() => new SealedWriter(path, key, id)).toThrow();
  });

  test('the same words never look the same twice', () => {
    expect(readFileSync(written()).subarray(48).equals(readFileSync(written()).subarray(48))).toBe(false);
  });

  test('another key, no key, and the name of another file do not open it', () => {
    const path = written();
    expect(() => read(path, randomBytes(32))).toThrow('voice_key_gone');
    expect(() => new SealedReader(path, undefined, id)).toThrow('voice_key_gone');
    expect(read(path, key, crypto.randomUUID())).toEqual({ whole: false, text: [] });
  });

  const size = (index: number) => 4 + parts[index]!.length + 16;
  const at = (index: number) => 48 + parts.slice(0, index).reduce((sum, _, before) => sum + size(before), 0);
  const change = (how: (raw: Buffer) => Buffer) => { const path = written(); writeFileSync(path, how(readFileSync(path))); return read(path); };

  test('nothing behind a change is used', () => {
    const flip = (where: number) => change((raw) => { raw[where]! ^= 1; return raw; });
    // The words, the tag and the length of the second piece.
    expect(flip(at(1) + 6)).toEqual({ whole: false, text: texts.slice(0, 1) });
    expect(flip(at(2) - 1)).toEqual({ whole: false, text: texts.slice(0, 1) });
    expect(flip(at(1) + 3)).toEqual({ whole: false, text: texts.slice(0, 1) });
    expect(change((raw) => { raw.writeUInt32BE(0xffffffff, at(1)); return raw; })).toEqual({ whole: false, text: texts.slice(0, 1) });
    // The random bytes the key of the file comes from.
    expect(flip(20)).toEqual({ whole: false, text: [] });
  });

  test('pieces that are swapped, left out, repeated or added are refused', () => {
    const piece = (raw: Buffer, index: number) => raw.subarray(at(index), at(index) + size(index));
    const from = (raw: Buffer, ...order: number[]) => Buffer.concat([raw.subarray(0, 48), ...order.map((index) => piece(raw, index)), raw.subarray(at(3))]);
    expect(change((raw) => from(raw, 1, 0, 2))).toEqual({ whole: false, text: [] });
    expect(change((raw) => from(raw, 0, 2))).toEqual({ whole: false, text: texts.slice(0, 1) });
    expect(change((raw) => from(raw, 0, 1, 1, 2))).toEqual({ whole: false, text: texts.slice(0, 2) });
    expect(change((raw) => Buffer.concat([raw, piece(raw, 2)]))).toEqual({ whole: false, text: texts });
  });

  test('a file that was cut short is seen to be, and gives what is whole in it', () => {
    expect(read(written(false))).toEqual({ whole: false, text: texts });
    const path = written();
    truncateSync(path, at(2) + 7);
    expect(read(path)).toEqual({ whole: false, text: texts.slice(0, 2) });
  });

  test('after a write that failed the file takes nothing more, so no number is used twice', () => {
    const path = join(place(), 'x.sound');
    const writer = new SealedWriter(path, key, id);
    writer.add(parts[0]!);
    const inner = writer as unknown as { put: (...given: unknown[]) => void };
    const { put } = inner;
    inner.put = () => { throw new Error('ENOSPC'); };
    expect(() => writer.add(parts[1]!)).toThrow('ENOSPC');
    inner.put = put;
    expect(() => writer.add(parts[2]!)).toThrow('voice_recording_damaged');
    writer.close();
    expect(read(path)).toEqual({ whole: false, text: texts.slice(0, 1) });
  });
});

describe('the key', () => {
  test('is made once, apart from the keys of providers, and stays the same', async () => {
    const home = place();
    const { kept, keychain } = memoryKeychain();
    expect(await new AudioKey(home, keychain).find()).toBeUndefined();
    const made = await Promise.all([1, 2, 3].map(() => new AudioKey(home, keychain).make()));
    expect(new Set(made.map((key) => key.toString('hex'))).size).toBe(1);
    expect([...kept.keys()]).toEqual([expect.stringContaining(`${RECORDINGS_SERVICE} `)]);
    expect(made[0]).toHaveLength(32);
    // Never in a file.
    for (const name of readdirSync(home, { recursive: true }) as string[]) {
      const file = join(home, name);
      if (statSync(file).isFile()) expect(readFileSync(file).includes([...kept.values()][0]!)).toBe(false);
    }
  });

  test('leaves the Keychain with its project, also after the folder was renamed', async () => {
    const { kept, keychain } = memoryKeychain();
    const [home, other] = [place(), place()];
    await new AudioKey(home, keychain).make();
    await new AudioKey(other, keychain).make();
    const forget = new AudioKey(home, keychain).forget();
    expect(kept.size).toBe(2);
    renameSync(home, `${home}-erasing`);
    await forget();
    expect(kept.size).toBe(1);
    expect(await new AudioKey(other, keychain).find()).toHaveLength(32);
    // A Keychain that refuses does not keep the project from being erased.
    await new AudioKey(other, { ...keychain, delete: async () => Promise.reject(new Error('locked')) }).forget()();
  });

  test('a Lumen that ended while it made the key does not keep the next one from it, and one that still does is waited for', async () => {
    const { keychain } = memoryKeychain();
    const home = place();
    const guard = join(realpathSync(home), 'voice-key.guard');
    // Another process takes its turn and never finishes.
    const other = Bun.spawn([process.execPath, '-e', `import { oneAtATime } from ${JSON.stringify(join(import.meta.dir, '../src/voice/one-at-a-time'))};
      await oneAtATime(${JSON.stringify(guard)}, async () => { console.log('mine'); await new Promise((done) => setTimeout(done, 60_000)); });`], { stdout: 'pipe' });
    try {
      await other.stdout.getReader().read();
      await expect(oneAtATime(guard, async () => 'two at once', 60)).rejects.toThrow('voice_key_closed');
    } finally {
      other.kill('SIGKILL');
      await other.exited;
    }
    expect(await new AudioKey(home, keychain).make()).toHaveLength(32);
  }, 30_000);

  test('something else in its place is not written over', async () => {
    const { kept, keychain } = memoryKeychain();
    const home = place();
    await new AudioKey(home, keychain).make();
    kept.set([...kept.keys()][0]!, 'not a key');
    await expect(new AudioKey(home, keychain).make()).rejects.toThrow('voice_key_unusable');
    expect([...kept.values()]).toEqual(['not a key']);
  });
});

describe('cutting', () => {
  const cut = (pcm: Int16Array, step = 2_048) => {
    const cutter = new Cutter();
    const found: Stretch[] = [];
    for (let at = 0; at < pcm.length; at += step) found.push(...cutter.push(pcm.subarray(at, at + step)));
    const last = cutter.end();
    return last ? [...found, last] : found;
  };
  const whole = (found: Stretch[], length: number) => {
    expect(found[0]!.from).toBe(0);
    expect(found.at(-1)!.to).toBe(length);
    for (const [index, { from }] of found.entries()) if (index) expect(from).toBe(found[index - 1]!.to);
  };

  test('every sample is in one stretch, and each ends inside a pause', () => {
    const pcm = talk(125);
    for (const step of [2_048, 32_000, 7]) {
      const found = cut(pcm.subarray(0, step === 7 ? 20 * RATE : pcm.length), step);
      whole(found, step === 7 ? 20 * RATE : pcm.length);
      for (const { to } of found.slice(0, -1)) expect((to / RATE) % 6).toBeGreaterThan(5);
    }
  });

  test('without any pause no stretch is longer than 28 seconds', () => {
    const pcm = talk(100, 200, 0);
    const found = cut(pcm);
    whole(found, pcm.length);
    for (const { from, to } of found) expect(to - from).toBeLessThanOrEqual(28 * RATE);
  });

  test('silence is told from speech, also above the noise of a room', () => {
    expect(cut(new Int16Array(30 * RATE)).every(({ quiet }) => quiet)).toBe(true);
    const noisy = talk(60).map((value, index) => value + Math.round(150 * Math.sin(index * 1.7)));
    const found = cut(noisy);
    expect(found.length).toBeGreaterThan(5);
    expect(found.slice(0, -1).every(({ quiet }) => !quiet)).toBe(true);
  });
});

/** A model that says how long its stretch was. `answer` can fail or wait. */
function service(home = place(), options: RecordingOptions & { keychain?: Keychain; answer?: (seconds: number, signal?: AbortSignal) => Promise<string> } = {}) {
  const heard: number[] = [];
  const ended: string[] = [];
  const { keychain = memoryKeychain().keychain, answer = async (seconds) => `${seconds.toFixed(1)}s`, ...rest } = options;
  const recordings = new Recordings(home, {
    status: () => ({ supported: true, unchecked: false, models: [{ id: CHOSEN.model, name: '', source: '', license: '', bytes: 1, downloaded: true }] }),
    transcribe: async (_model, audio, _options, signal) => { heard.push(audio.length); return answer(audio.length / 2 / RATE, signal); },
  }, new AudioKey(home, keychain), { onFinish: (outcome) => { ended.push(outcome); }, ...rest });
  cleanups.push(() => recordings.close());
  const files = () => existsSync(join(home, 'voice')) ? readdirSync(join(home, 'voice')) : [];
  const until = async (id: string, ready: (view: ReturnType<typeof recordings.look>) => boolean, window = '') => {
    for (let tries = 0; tries < 800; tries += 1) { const view = recordings.look(id, 0, window); if (ready(view)) return view; await Bun.sleep(2); }
    throw new Error(`Never ready: ${JSON.stringify(recordings.look(id, 0, window))}`);
  };
  /** Speaks in pieces of two seconds. */
  const speak = (id: string, pcm: Int16Array, first = 0) => {
    for (let at = 0; at < pcm.length; at += 2 * RATE) recordings.add(id, first + at, Buffer.from(bytes(pcm.subarray(at, at + 2 * RATE))), 0);
    return first + pcm.length;
  };
  return { home, recordings, heard, ended, files, until, speak };
}
const settled = ({ state }: { state: string }) => state === 'done' || state === 'failed';

describe('a recording', () => {
  test('becomes words while it goes on, and leaves no file once they are placed', async () => {
    const { recordings, until, speak, files, heard, ended } = service();
    const { id } = recordings.start(CHOSEN);
    await until(id, ({ place: at }) => at === 'disk');
    const next = speak(id, talk(20));
    expect((await until(id, ({ have }) => have >= 2)).state).toBe('open');
    // Sent twice, because the answer to the first got lost.
    recordings.add(id, next - 2 * RATE, bytes(talk(2)), 0);
    expect(recordings.look(id, 0).seconds).toBe(20);
    // With a gap before it, it is refused.
    expect(() => recordings.add(id, next + 1, bytes(talk(1)), 0)).toThrow('invalid_request');
    recordings.end(id, 0);
    const view = await until(id, settled);
    expect(view.text).toBe(view.words.filter(Boolean).join(' '));
    expect(heard.reduce((sum, length) => sum + length, 0)).toBe(20 * RATE * 2);
    expect(files()).toHaveLength(1);
    recordings.remove(id);
    expect([files(), ended]).toEqual([[], ['accepted']]);
    expect(() => recordings.look(id, 0)).toThrow('voice_recording_gone');
  });

  test('what the model gets from the encrypted file is exactly what was said', async () => {
    const pcm = talk(40);
    const got: Buffer[] = [];
    const home = place();
    const recordings = new Recordings(home, {
      status: () => ({ supported: true, unchecked: false, models: [{ id: CHOSEN.model, name: '', source: '', license: '', bytes: 1, downloaded: true }] }),
      transcribe: async (_model, audio) => { got.push(Buffer.from(audio)); return 'x'; },
    }, new AudioKey(home, memoryKeychain().keychain));
    cleanups.push(() => recordings.close());
    const { id } = recordings.start(CHOSEN);
    while (recordings.look(id, 0).place !== 'disk') await Bun.sleep(1);
    for (let at = 0; at < pcm.length; at += 33_001) recordings.add(id, at, Buffer.from(bytes(pcm.subarray(at, at + 33_001))), 0);
    recordings.end(id, 0);
    while (recordings.look(id, 0).state !== 'done') await Bun.sleep(1);
    expect(Buffer.concat(got).equals(bytes(pcm))).toBe(true);
    expect(all(recordings, id).equals(bytes(pcm))).toBe(true);
  });

  test('after a crash it is offered without asking the Keychain, and its words come back', async () => {
    const { kept, keychain } = memoryKeychain();
    let asked = 0;
    const counting: Keychain = { ...keychain, get: (query) => { asked += 1; return keychain.get(query); } };
    const before = service(undefined, { keychain });
    const { id } = before.recordings.start(CHOSEN);
    await before.until(id, ({ place: at }) => at === 'disk');
    before.speak(id, talk(20));
    // As if the process were gone: its file stays without an end, half a piece behind it, under the number of a process that ended.
    const folder = join(before.home, 'voice');
    const gone = join(folder, `${id}.999999-1000.sound`);
    copyFileSync(join(folder, before.files()[0]!), `${gone}.keep`);
    before.recordings.remove(id);
    renameSync(`${gone}.keep`, gone);
    appendFileSync(gone, randomBytes(50));

    const after = service(before.home, { keychain: counting });
    expect(after.recordings.leftovers()).toEqual([{ id, at: expect.any(Number), seconds: expect.closeTo(20, 0), open: false, bytes: expect.any(Number) }]);
    expect(asked).toBe(0);
    await after.recordings.again(id, CHOSEN, 0);
    const view = await after.until(id, settled);
    expect([view.state, view.seconds]).toEqual(['done', 20]);
    after.recordings.remove(id);
    expect(after.files()).toEqual([]);

    // The key is gone: it says so, keeps the file, and makes no key in its place.
    const next = service(before.home, { keychain });
    const { id: other } = next.recordings.start(CHOSEN);
    await next.until(other, ({ place: at }) => at === 'disk');
    next.speak(other, talk(8));
    const file = next.files()[0]!;
    copyFileSync(join(folder, file), join(folder, `${other}.999999.keep`));
    next.recordings.remove(other);
    renameSync(join(folder, `${other}.999999.keep`), join(folder, `${other}.999999-1000.sound`));
    kept.clear();
    const last = service(before.home, { keychain });
    await expect(last.recordings.again(other, CHOSEN, 0)).rejects.toThrow('voice_key_gone');
    expect([kept.size, last.files().length]).toEqual([0, 1]);
    last.recordings.remove(other);
    expect(last.files()).toEqual([]);
  });

  test('one that was offered goes when Lumen ends, one that was not stays', async () => {
    const home = place();
    mkdirSync(join(home, 'voice'));
    const [one, two] = [crypto.randomUUID(), crypto.randomUUID()];
    for (const id of [one, two]) writeFileSync(join(home, 'voice', `${id}.999999-1000.sound`), Buffer.alloc(40_000));
    // The file of a Lumen that still runs.
    writeFileSync(join(home, 'voice', running(process.ppid)), Buffer.alloc(40_000));
    const { recordings, files } = service(home);
    expect(recordings.leftovers().map(({ id }) => id).sort()).toEqual([one, two].sort());
    recordings.offer(one);
    recordings.close();
    expect(files().some((name) => name.startsWith(one))).toBe(false);
    expect(files()).toHaveLength(2);
  });

  test('one that this Lumen still has, offered and not answered, is kept when Lumen ends', async () => {
    const { home, recordings, files } = service();
    const kept = new KeptSounds(home, new AudioKey(home, memoryKeychain().keychain));
    cleanups.push(() => kept.close());
    const second = service(home, { kept });
    const { id } = second.recordings.start(CHOSEN, 'first');
    await second.until(id, ({ place: at }) => at === 'disk', 'first');
    second.recordings.add(id, 0, bytes(talk(5)), 0, 'first');
    // The window was loaded again.
    second.recordings.letGo(id, 'first');
    expect(second.recordings.leftovers()).toMatchObject([{ id, open: true }]);
    second.recordings.offer(id);
    second.recordings.close();
    expect(files()).toEqual(expect.arrayContaining([`${id}.kept`]));
    // One that cannot be moved to the others stays for the next start.
    const third = service(home, { kept: { add: () => { throw new Error('no'); } } });
    const { id: other } = third.recordings.start(CHOSEN);
    await third.until(other, ({ place: at }) => at === 'disk');
    third.recordings.add(other, 0, bytes(talk(5)), 0);
    third.recordings.letGo(other);
    third.recordings.offer(other);
    third.recordings.close();
    expect(recordings.leftovers().map((item) => item.id)).toEqual([other]);
  });

  test('the last sound of a window that let go is kept, and does not hold the recording back', async () => {
    const { recordings, until } = service();
    const { id } = recordings.start(CHOSEN, 'app');
    await until(id, ({ place: at }) => at === 'disk', 'app');
    recordings.add(id, 0, bytes(talk(2)), 0, 'app');
    recordings.letGo(id, 'app');
    recordings.add(id, 2 * RATE, bytes(talk(1)), 0, 'app');
    expect(recordings.leftovers()).toMatchObject([{ id, open: true, seconds: 3 }]);
    // Another window has it now, so nothing more comes from the first.
    recordings.look(id, 0, 'browser');
    expect(() => recordings.add(id, 3 * RATE, bytes(talk(1)), 0, 'app')).toThrow('voice_recording_elsewhere');
  });

  test('while a window has it, no other one can offer, hear, end or delete it, until that window lets go or is gone', async () => {
    const { recordings, until, files } = service(undefined, { tickMs: 5 });
    const { id } = recordings.start(CHOSEN, 'app');
    await until(id, ({ place: at }) => at === 'disk', 'app');
    recordings.add(id, 0, bytes(talk(2)), 0, 'app');
    expect(recordings.leftovers()).toEqual([]);
    expect([recordings.later('browser')! > 0, recordings.later('app')]).toEqual([true, undefined]);
    for (const ask of [() => recordings.look(id, 0, 'browser'), () => recordings.add(id, 2 * RATE, bytes(talk(1)), 0, 'browser'), () => recordings.end(id, 0, 'browser'),
      () => recordings.offer(id), () => recordings.keep(id, 'browser'), () => recordings.remove(id, 'browser')]) expect(ask).toThrow('voice_recording_elsewhere');
    await expect(recordings.again(id, CHOSEN, 0, 'browser')).rejects.toThrow('voice_recording_elsewhere');
    recordings.letGo(id, 'browser');
    expect(recordings.leftovers()).toEqual([]);
    expect([files().length, recordings.look(id, 0, 'app').seconds]).toEqual([1, 2]);
    // Not heard for a long time: that window is gone.
    for (let tries = 0; !recordings.leftovers().length && tries < 400; tries += 1) await Bun.sleep(5);
    expect(recordings.leftovers()).toMatchObject([{ id, open: true }]);
    recordings.remove(id, 'browser');
    expect(files()).toEqual([]);
  });

  test('one that was offered and then resumed is not taken for an unanswered one when Lumen ends', async () => {
    const kept: string[] = [];
    const { recordings, until, files } = service(undefined, { tickMs: 1, kept: { add: (_path, { id }) => { kept.push(id); return false; } } });
    const { id } = recordings.start(CHOSEN, 'app');
    await until(id, ({ place: at }) => at === 'disk', 'app');
    recordings.add(id, 0, bytes(talk(2)), 0, 'app');
    while (!recordings.leftovers().length) await Bun.sleep(1);
    recordings.offer(id);
    recordings.look(id, 0, 'app');
    recordings.close();
    expect([kept, files().length]).toEqual([[], 1]);
  });

  test('one too short for a word, whose window is gone, holds nothing up and goes', async () => {
    const { recordings, until, files } = service(undefined, { tickMs: 1 });
    const { id } = recordings.start(CHOSEN, 'app');
    await until(id, ({ place: at }) => at === 'disk', 'app');
    recordings.add(id, 0, bytes(talk(1).subarray(0, 4_000)), 0, 'app');
    expect(recordings.waiting).toBe(true);
    recordings.letGo(id, 'app');
    expect(recordings.waiting).toBe(false);
    expect([recordings.leftovers(), files()]).toEqual([[], []]);
  });

  for (const [what, opened] of [['before it is opened', false], ['after it is opened', true]] as const) {
    test(`a crash left a recording twice: it is offered once, and deleting it ${what} leaves neither`, async () => {
      const { keychain } = memoryKeychain();
      const before = service(undefined, { keychain });
      const { id } = before.recordings.start(CHOSEN);
      await before.until(id, ({ place: at }) => at === 'disk');
      before.speak(id, talk(6));
      before.recordings.close();
      const folder = join(before.home, 'voice');
      copyFileSync(join(folder, before.files()[0]!), join(folder, `${id}.999999-1.sound`));
      const after = service(before.home, { keychain });
      expect(after.recordings.leftovers()).toHaveLength(1);
      if (opened) await after.recordings.again(id, CHOSEN, 0);
      after.recordings.remove(id);
      expect(after.files()).toEqual([]);
    });
  }

  test('Lumen starts again while somebody speaks: the same recording goes on, whole, in a new file', async () => {
    const { keychain } = memoryKeychain();
    // It ends while somebody speaks. A pause at the end would not go to the model.
    const pcm = talk(23);
    const before = service(undefined, { keychain });
    const { id } = before.recordings.start(CHOSEN);
    await before.until(id, ({ place: at }) => at === 'disk');
    before.speak(id, pcm.subarray(0, 10 * RATE));
    const first = readFileSync(join(before.home, 'voice', before.files()[0]!));
    before.recordings.close();
    const after = service(before.home, { keychain });
    expect((await after.recordings.again(id, CHOSEN, 0, '', true))).toMatchObject({ state: 'open', place: 'disk', seconds: 10 });
    after.speak(id, pcm.subarray(10 * RATE), 10 * RATE);
    after.recordings.end(id, 0);
    expect(await after.until(id, settled)).toMatchObject({ state: 'done', seconds: 23 });
    expect(all(after.recordings, id).equals(bytes(pcm))).toBe(true);
    // One file, with random bytes and so a key of its own: no number is used twice under the same key.
    expect(after.files()).toHaveLength(1);
    expect(readFileSync(join(before.home, 'voice', after.files()[0]!)).subarray(16, 48).equals(first.subarray(16, 48))).toBe(false);

    // Without room for a second file it goes on in memory, says so, and the first file stays until the words are placed.
    const { id: other } = after.recordings.start(CHOSEN);
    await after.until(other, ({ place: at }) => at === 'disk');
    after.speak(other, pcm.subarray(0, 10 * RATE));
    after.recordings.close();
    const full = service(before.home, { keychain, free: () => 1_000 });
    expect(await full.recordings.again(other, CHOSEN, 0, '', true)).toMatchObject({ state: 'open', place: 'memory', why: 'space', seconds: 10 });
    full.speak(other, pcm.subarray(10 * RATE), 10 * RATE);
    full.recordings.end(other, 0);
    expect(await full.until(other, settled)).toMatchObject({ state: 'done', seconds: 23 });
    expect(full.heard.reduce((sum, length) => sum + length, 0)).toBe(23 * RATE * 2);
  });

  test('a file whose number belongs to another program now is offered, and can be deleted', () => {
    const home = place();
    mkdirSync(join(home, 'voice'));
    const write = (name: string) => { const path = join(home, 'voice', name); writeFileSync(path, Buffer.alloc(40_000)); return path; };
    write(running(process.ppid));
    // Its Lumen could not say when it began, so only the start of the Mac settles it.
    const unsure = write(`${crypto.randomUUID()}.${process.ppid}-0.sound`);
    const { recordings, files } = service(home);
    expect(recordings.leftovers()).toEqual([]);
    utimesSync(unsure, new Date(0), new Date(0));
    expect(recordings.leftovers()).toHaveLength(1);
    write(`${crypto.randomUUID()}.1-1000.sound`);
    write(`${crypto.randomUUID()}.${process.ppid}-1000.sound`);
    const part = write(`${crypto.randomUUID()}.1-1000.part`);
    expect(recordings.leftovers()).toHaveLength(3);
    expect(existsSync(part)).toBe(false);
    expect([recordings.removeLeft(), files().length]).toEqual([3, 1]);
  });

  test('one from before that is damaged in the middle says how much of it is lost, and one a crash cut short does not', async () => {
    const { keychain } = memoryKeychain();
    const before = service(undefined, { keychain });
    const { id } = before.recordings.start(CHOSEN);
    await before.until(id, ({ place: at }) => at === 'disk');
    before.speak(id, talk(20));
    before.recordings.close();
    const path = join(before.home, 'voice', before.files()[0]!);
    const whole = readFileSync(path);
    const open = async (raw: Buffer) => {
      writeFileSync(path, raw);
      const after = service(before.home, { keychain });
      const [offered] = after.recordings.leftovers();
      expect(offered!.bytes).toBe(raw.length);
      await after.recordings.again(id, CHOSEN, 0);
      const view = await after.until(id, settled);
      after.recordings.close();
      return { offered: offered!.seconds, view };
    };
    const changed = Buffer.from(whole);
    changed[changed.length >> 1]! ^= 1;
    const { offered, view } = await open(changed);
    expect(view.seconds).toBeLessThan(11);
    expect(view.seconds + view.lost!).toBeCloseTo(offered, 0);
    expect((await open(whole.subarray(0, -40_000))).view.seconds).toBe(18);
    const { view: fine } = await open(whole);
    expect([fine.seconds, fine.lost]).toEqual([20, undefined]);
  });

  test('one a crash cut short, taken back and kept, is not called damaged', async () => {
    const { keychain } = memoryKeychain();
    const before = service(undefined, { keychain });
    const { id } = before.recordings.start(CHOSEN);
    await before.until(id, ({ place: at }) => at === 'disk');
    before.speak(id, talk(10));
    before.recordings.close();
    const kept = new KeptSounds(before.home, new AudioKey(before.home, keychain));
    cleanups.push(() => kept.close());
    const after = service(before.home, { keychain, kept });
    await after.recordings.again(id, CHOSEN, 0);
    await after.until(id, settled);
    expect(after.recordings.keep(id)).toBe(true);
    expect(await kept.sound(id, 0)).toMatchObject({ seconds: 10, damaged: false });
  });

  test('an update waits for one that is spoken or offered, and not for one nobody was asked about', async () => {
    const { home, recordings, until, speak } = service();
    expect(recordings.waiting).toBe(false);
    const { id } = recordings.start(CHOSEN);
    await until(id, ({ place: at }) => at === 'disk');
    speak(id, talk(4));
    expect(recordings.waiting).toBe(true);
    recordings.close();
    const next = service(home);
    expect([next.recordings.leftovers().length, next.recordings.waiting]).toEqual([1, false]);
    next.recordings.offer(id);
    expect(next.recordings.waiting).toBe(true);
    next.recordings.remove(id);
    expect(next.recordings.waiting).toBe(false);
  });

  const refuse: Keychain = { get: async () => { throw new LumenError('keychain_off'); }, set: async () => { throw new LumenError('keychain_off'); }, delete: async () => false };
  const silent: Keychain = { ...refuse, get: () => new Promise(() => {}) };
  for (const [what, options, why] of [
    ['a Keychain that refuses', { keychain: refuse }, 'key'], ['a Keychain that never answers', { keychain: silent, keyMs: 20 }, 'key'],
    ['a full disk', { free: () => 1_000 }, 'space'],
  ] as const) {
    test(`with ${what} it goes on in memory, says so, and nothing is on the disk`, async () => {
      const { recordings, until, speak, files } = service(undefined, options);
      const { id } = recordings.start(CHOSEN);
      const next = speak(id, talk(20));
      expect(await until(id, ({ place: at }) => at === 'memory')).toMatchObject({ why });
      speak(id, talk(20), next);
      await until(id, ({ have }) => have >= 5);
      // What is written down is no longer held.
      const held = (recordings as unknown as { open: Map<string, { chunks: { data?: Buffer }[] }> }).open.get(id)!.chunks.filter(({ data }) => data).length;
      expect(held).toBeLessThan(6);
      recordings.end(id, 0);
      const view = await until(id, settled);
      expect([view.state, view.seconds]).toEqual(['done', 40]);
      expect(files()).toEqual([]);
    });
  }

  test('a disk that fills up on the way loses nothing', async () => {
    let free = 1e12;
    const { recordings, until, speak, heard } = service(undefined, { free: () => free });
    const { id } = recordings.start(CHOSEN);
    await until(id, ({ place: at }) => at === 'disk');
    const next = speak(id, talk(20));
    free = 0;
    speak(id, talk(40), next);
    expect(await until(id, ({ place: at }) => at === 'memory')).toMatchObject({ why: 'space' });
    recordings.end(id, 0);
    await until(id, settled);
    expect(heard.reduce((sum, length) => sum + length, 0)).toBe(60 * RATE * 2);
  });

  test('a model that fails is tried twice, then says so and keeps the sound', async () => {
    let works = false;
    let tries = 0;
    const { recordings, until, speak, ended } = service(undefined, { answer: async () => { tries += 1; if (!works) throw new LumenError('voice_local_failed', 502); return 'words'; } });
    const { id } = recordings.start(CHOSEN);
    await until(id, ({ place: at }) => at === 'disk');
    speak(id, talk(14));
    expect(await until(id, settled)).toMatchObject({ state: 'failed', error: 'voice_local_failed', words: [] });
    expect(tries).toBe(2);
    recordings.end(id, 0);
    works = true;
    await recordings.again(id, CHOSEN, 0);
    expect((await until(id, settled)).text).toMatch(/^words( words)*$/);
    expect(ended).toEqual(['voice_local_failed']);
  });

  test('dropping it stops the model and removes the file at once', async () => {
    let stopped = false;
    const { recordings, until, speak, files, ended } = service(undefined, {
      answer: (_seconds, signal) => new Promise((_, reject) => { signal!.addEventListener('abort', () => { stopped = true; reject(new LumenError('cancelled', 499)); }); }),
    });
    const { id } = recordings.start(CHOSEN);
    await until(id, ({ place: at }) => at === 'disk');
    speak(id, talk(14));
    recordings.remove(id);
    await Bun.sleep(5);
    expect([stopped, files(), ended]).toEqual([true, [], ['cancelled']]);
  });
});
