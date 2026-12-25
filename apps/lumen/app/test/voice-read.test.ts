import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readAloudRoutes } from '../src/server/read-aloud-routes';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { enReading } from '../src/ui/i18n/en-reading';
import { viReading } from '../src/ui/i18n/vi-reading';
import { Reader } from '../src/ui/reader';
import { matchWords } from '../src/ui/reading-words';
import { READ_MAX, readingLanguage, speakable, voiceLabel } from '../src/voice/read-aloud';
import { appleVoices, plainForSay, removeLeftSounds, Speaker } from '../src/voice/speaker';
import { isSilent, wavSound, wordTimes } from '../src/voice/word-times';
import { temporaryHome } from './helpers';

// These tests start programs and delete folders, which can take long on a busy Mac. The limit is the one of `bun run test`, also for the clean-up.
const LIMIT_MS = 60_000;
setDefaultTimeout(LIMIT_MS);

const cleanups: (() => unknown)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); }, LIMIT_MS);

const LINH = ['com.apple.voice.compact.vi-VN.Linh', 'Linh', 'vi_VN'];
const SAMANTHA = ['com.apple.voice.compact.en-US.Samantha', 'Samantha', 'en_US'];
const FRED = ['com.apple.speech.synthesis.voice.Fred', 'Fred', 'en_US'];
/** Voices another maker added: one with a name of its own, one with the name of Apple's. */
const OTHERS = [['com.example.cloud.Ava', 'Ava', 'en_US'], ['com.example.cloud.Samantha', 'Samantha', 'en_US'], ['com.example.cloud.Linh', 'Linh', 'vi_VN']];
const VOICES = [...OTHERS, ['com.apple.speech.synthesis.voice.Bells', 'Bells', 'en_US'], FRED, LINH, LINH, SAMANTHA, ['com.apple.voice.compact.fr-FR.Thomas', 'Thomas', 'fr_FR']];

describe('what is read', () => {
  test('voices: English and Vietnamese, once each, the usual one first, no sound effects', () => {
    expect(appleVoices(JSON.stringify(VOICES)).map(({ name, language }) => [name, language])).toEqual([['Linh', 'vi'], ['Samantha', 'en'], ['Fred', 'en']]);
    expect(appleVoices(JSON.stringify([[null, 'x', 'en_US'], ['com.apple.x', 'x', null], []]))).toEqual([]);
  });

  test('voices of other makers are never listed or used, whatever their name', () => {
    expect(appleVoices(JSON.stringify(OTHERS))).toEqual([]);
    expect(appleVoices(JSON.stringify(VOICES)).map((voice) => voice.id)).toEqual([LINH[0]!, SAMANTHA[0]!, FRED[0]!]);
  });

  test('voices with the same name in two regions can be told apart', () => {
    expect(['Eddy (English (UK))', 'Eddy (Tiếng Anh (Mỹ))', 'Ava (Premium)', 'Linh'].map(voiceLabel)).toEqual(['Eddy, UK', 'Eddy, Mỹ', 'Ava (Premium)', 'Linh']);
  });

  test('the language follows the text, and one name does not change it', () => {
    expect(readingLanguage('Chiều mai gọi cho chị Hạnh lúc ba giờ.')).toBe('vi');
    expect(readingLanguage('Call Hạnh tomorrow at three about the delivery, then write to the design team.')).toBe('en');
    expect(readingLanguage('2026')).toBe('en');
  });

  test('marks, code, addresses, citations and commands are left out', () => {
    expect(speakable('## Plan\n\n- **Call** [Hạnh](https://example.com/a) [1]\n- Send `notes` [2, 3]\n\n```ts\nsecret()\n```\n\nSee https://example.com/x now. [[volm 1]]'))
      .toEqual(['Plan.', 'Call Hạnh. Send notes.', 'See now. volm 1.']);
    expect(speakable('| A | B |\n| --- | --- |\n| 1 | 2 |').join(' ')).not.toContain('-');
    expect(speakable('```\nnever closed')).toEqual([]);
    expect(speakable(' \n\n---\n')).toEqual([]);
  });

  test('no text keeps the page waiting', () => {
    const long = 100_000;
    for (const text of [`${' '.repeat(long)}---x`, `${' '.repeat(long / 2)}${'-'.repeat(long / 2)}x`, `|${'-|'.repeat(long / 2)}x`, '['.repeat(long), '[a]('.repeat(long / 4), 'data:a/'.repeat(long / 7), `data:${'a'.repeat(long)}`, `[${'1 , '.repeat(long / 4)}`, '\n '.repeat(long / 2), '`'.repeat(long), '```\n'.repeat(long / 4)]) {
      const from = performance.now();
      speakable(text);
      expect(performance.now() - from).toBeLessThan(1_000);
    }
    // A picture written into the answer, longer than any link.
    expect(speakable(`See ![a chart](data:image/png;base64,${'iVBORw0K'.repeat(1_000)}) here`).join(' ')).toBe('See a chart here.');
    expect(speakable('The data: all good')).toEqual(['The data: all good.']);
    expect(speakable('One\n  | :-- | --- |  \nTwo\n - - \nThree').join(' ')).toBe('One. Two. Three.');
  });

  test('tags and commands are plain words for the voice, and other signs stay', () => {
    expect(plainForSay('a <break time="9s"/> b </prosody> <!-- c --> <?xml?> [[volm 0]]', 'en')).toBe('a  break time="9s"/> b  /prosody>  !-- c -->  ?xml?>   volm 0  ');
    for (const tag of ['< break time="9s"/>', '<\tbreak/>', '<\u00a0break/>', '<_a:break/>', '<<break/>']) for (const language of ['en', 'vi'] as const) expect(plainForSay(tag, language)).not.toContain('<');
    expect(plainForSay('cost < budget', 'en')).toBe('cost less than budget');
    expect(plainForSay('chi < thu', 'vi')).toBe('chi nhỏ hơn thu');
    expect(plainForSay('a < < b', 'en')).not.toContain('<');
    expect(plainForSay('3 < 5 and x<3, <- there, a <= b', 'en')).toBe('3 < 5 and x<3, <- there, a <= b');
  });

  test('long text is split at sentences and nothing is lost', () => {
    const text = 'This is a sentence about nothing. '.repeat(100).trim();
    const parts = speakable(text);
    expect(Math.max(...parts.map((part) => part.length))).toBeLessThanOrEqual(READ_MAX);
    expect(parts.join(' ')).toBe(text);
    expect(speakable('x'.repeat(READ_MAX * 2 + 1)).join('')).toBe(`${'x'.repeat(READ_MAX * 2 + 1)}.`);
  });
});

/** A whole WAV file of a tenth of a second whose loudest moment is `peak`, of 32,767. */
function wav(peak: number) {
  const file = Buffer.alloc(44 + 4_410);
  file.write('RIFF', 0); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(22_050, 24); file.writeUInt32LE(44_100, 28); file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34);
  file.write('data', 36); file.writeUInt32LE(4_410, 40);
  for (let at = 44; at < file.length; at += 2) file.writeInt16LE(at % 4 ? peak : -peak, at);
  return file;
}

/** What macOS writes when it makes no sound: a whole file with filler before a sound part that is empty. */
function noSamples() {
  const file = Buffer.alloc(4_096);
  wav(0).copy(file, 0, 0, 36);
  file.writeUInt32LE(file.length - 8, 4); file.write('FLLR', 36); file.writeUInt32LE(4_044, 40); file.write('data', 4_088);
  return file;
}

/** Writes what it was given, with its text, into the file after `-o`: the page gets it back as the sound. */
const ECHO = 'v="$2"; f="$6"; { echo "$v"; cat; } > "$f"';

async function setup(voices: string[][], body: string, supported = true) {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  const folder = join(home, 'sounds');
  mkdirSync(folder);
  const pids = join(home, 'pids');
  // Stands in for `say`, so no test makes a sound.
  const speaker = new Speaker({ supported, folder, list: ['/bin/echo', JSON.stringify(voices)], command: (args) => ['/usr/bin/env', `PIDS=${pids}`, '/bin/sh', '-c', body, 'say', ...args] });
  const token = newSessionToken();
  const server = startServer({ port: 0, token, routes: readAloudRoutes(speaker), assets: {} });
  cleanups.push(() => { speaker.close(); server.stop(true); });
  const call = async (body?: unknown, signal?: AbortSignal, path = '') => {
    const response = await fetch(`http://127.0.0.1:${server.port}/api/voice/read${path}`, { method: body ? 'POST' : 'GET', signal, body: body ? JSON.stringify(body) : undefined, headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' } });
    return { status: response.status, body: await response.json() };
  };
  const heard = async (body: unknown) => Buffer.from((await call(body)).body.audio, 'base64').toString();
  return { folder, pids, speaker, call, heard };
}
const ask = { text: 'Xin chào chị Hạnh', language: 'vi', voice: '' };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (done: () => boolean) => { for (let wait = 0; wait < 400 && !done(); wait += 1) await Bun.sleep(10); expect(done()).toBe(true); };

describe('making the sound', () => {
  test('the text goes through a pipe to a voice of its language, and no file stays', async () => {
    const app = await setup(VOICES, ECHO);
    expect((await app.call()).body).toEqual({ supported: true });
    expect((await app.call(undefined, undefined, '/voices')).body.voices).toHaveLength(3);
    expect(await app.heard(ask)).toBe(`${LINH[0]}\nXin chào chị Hạnh`);
    expect(await app.heard({ text: 'Hello', language: 'en', voice: 'Fred' })).toStartWith(`${FRED[0]}\n`);
    // A name that is not listed, of the other language or of another maker, falls back to the usual voice.
    for (const voice of ['--output-file=/tmp/x', 'Linh', 'Ava', 'com.example.cloud.Samantha']) expect(await app.heard({ text: 'Hello', language: 'en', voice })).toStartWith(`${SAMANTHA[0]}\n`);
    // Commands in the text reach the voice as words.
    expect(await app.heard({ text: 'One [[volm 0]] two', language: 'en', voice: '' })).not.toContain('[[');
    expect(readdirSync(app.folder)).toEqual([]);
  });

  test('a missing voice, a failing one, no sound and text that is too long say so', async () => {
    const app = await setup(VOICES.filter((voice) => voice !== LINH), 'exit 3');
    expect((await app.call(ask)).body.error).toBe('voice_read_vi');
    expect((await app.call({ ...ask, language: 'en' })).body.error).toBe('voice_read_failed');
    expect((await app.call({ ...ask, text: 'x'.repeat(READ_MAX + 1) })).status).toBe(400);
    expect((await (await setup(VOICES, 'exit 0')).call(ask)).body.error).toBe('voice_read_failed');
    const other = await setup(VOICES, ECHO, false);
    expect((await other.call()).body).toEqual({ supported: false });
    expect((await other.call(ask)).body.error).toBe('voice_read_unsupported');
    expect(readdirSync(app.folder)).toEqual([]);
  });

  test('a file without any sound says so; a quiet voice and words that a voice cannot say do not', async () => {
    const { home, cleanup } = temporaryHome();
    cleanups.push(cleanup);
    const file = (name: string, sound: Buffer) => { const path = join(home, name); writeFileSync(path, sound); return path; };
    const [empty, silent, quiet] = [file('empty.wav', noSamples()), file('silent.wav', wav(3)), file('quiet.wav', wav(100))];
    /** One file for the text, and one for the words that every voice knows. */
    const says = (text: string, known: string) => setup(VOICES, `t="$(cat)"; echo "$t" >> "$PIDS"; case "$t" in "One two three"|"Một hai ba") cp '${known}' "$6";; *) cp '${text}' "$6";; esac`);
    const asked = (app: { pids: string }) => readFileSync(app.pids, 'utf8').trim().split('\n');

    for (const sound of [empty, silent]) {
      const broken = await says(sound, sound);
      for (const language of ['en', 'vi']) expect(await broken.call({ ...ask, language })).toMatchObject({ status: 502, body: { error: 'voice_read_silent' } });
      expect(asked(broken)).toEqual([ask.text, 'One two three', ask.text, 'Một hai ba']);
      expect(readdirSync(broken.folder)).toEqual([]);
    }

    const whisper = await says(quiet, silent);
    expect((await whisper.call(ask)).status).toBe(200);
    // What has a sound is asked for once.
    expect(asked(whisper)).toEqual([ask.text]);

    for (const sound of [empty, silent]) {
      const unknown = await says(sound, quiet);
      expect((await unknown.call({ ...ask, text: '你好', language: 'en' })).status).toBe(200);
    }
  });

  test('an empty sound part is silence; a file that is cut off or no sound file is not', () => {
    const empty = noSamples();
    expect(wavSound(empty)).toEqual({ samples: new Int16Array(), rate: 22_050, whole: true });
    expect([empty, wav(0), wav(31)].map(isSilent)).toEqual([true, true, true]);
    // Without its sound part, in the middle of it, and no WAV at all.
    expect([empty.subarray(0, 4_088), wav(0).subarray(0, 1_000), Buffer.from('part'), wav(32), wav(100)].map(isSilent)).toEqual([false, false, false, false, false]);
    // A sound part of odd length, at an odd place inside other memory: only its own whole samples count.
    const odd = Buffer.concat([Buffer.alloc(1), wav(100), Buffer.alloc(1)]).subarray(1);
    odd.writeUInt32LE(4_411, 40);
    const { samples, whole } = wavSound(odd);
    expect([odd.length, samples.length, samples[0], samples[1], whole]).toEqual([4_455, 2_205, -100, 100, true]);
  });

  test('leaving the page and quitting each end the voice and remove its file', async () => {
    const app = await setup(VOICES, 'echo part > "$6"; echo $$ >> "$PIDS"; exec sleep 30');
    const started = async (count: number) => { await until(() => existsSync(app.pids) && readFileSync(app.pids, 'utf8').split('\n').length > count); return Number(readFileSync(app.pids, 'utf8').split('\n')[count - 1]); };
    const page = new AbortController();
    const left = app.call(ask, page.signal).catch(() => 'left');
    const first = await started(1);
    expect(statSync(join(app.folder, readdirSync(app.folder)[0]!)).mode & 0o077).toBe(0);
    page.abort();
    expect(await left).toBe('left');
    await until(() => !alive(first) && !readdirSync(app.folder).length);
    const last = app.call(ask);
    const second = await started(2);
    app.speaker.close();
    expect((await last).body.error).toBe('cancelled');
    expect(alive(second)).toBe(false);
    expect(readdirSync(app.folder)).toEqual([]);
  });

  test('a sound that a crash left is removed at the next start, and nothing else', async () => {
    const { home, cleanup } = temporaryHome();
    cleanups.push(cleanup);
    const gone = Bun.spawn(['/usr/bin/true']);
    await gone.exited;
    const make = (name: string, files = ['speech.wav'], hours = 0) => {
      mkdirSync(join(home, name), { mode: 0o700 });
      for (const file of files) writeFileSync(join(home, name, file), 'sound');
      const at = new Date(Date.now() - hours * 3_600_000);
      utimesSync(join(home, name), at, at);
    };
    const left = [`lumen-read-${gone.pid}-aB3dE6`, `lumen-read-${gone.pid}-empty1`, 'lumen-read-OldOne'];
    make(left[0]!); make(left[1]!, []); make(left[2]!, ['speech.wav'], 2);
    // Still used, too new to tell, with something else in it, and names that are only like it.
    const kept = [`lumen-read-${process.pid}-aB3dE6`, 'lumen-read-NewOne', `lumen-read-${gone.pid}-other1`, 'lumen-read-', `lumen-read-${gone.pid}-aB3dE67`, `my-lumen-read-${gone.pid}-aB3dE6`, 'precious'];
    make(kept[0]!); make(kept[1]!); make(kept[2]!, ['speech.wav', 'notes.txt']); for (const name of kept.slice(3)) make(name, ['speech.wav'], 2);
    const link = `lumen-read-${gone.pid}-linked`;
    symlinkSync(join(home, 'precious'), join(home, link));
    const inside = `lumen-read-${gone.pid}-inside`;
    mkdirSync(join(home, inside));
    symlinkSync(join(home, 'precious', 'speech.wav'), join(home, inside, 'speech.wav'));
    removeLeftSounds(home);
    expect(readdirSync(home).filter((name) => name.includes('lumen-read-') || name === 'precious').sort()).toEqual([...kept, link].sort());
    for (const name of [kept[2]!, 'precious']) expect(readFileSync(join(home, name, 'speech.wav'), 'utf8')).toBe('sound');
    removeLeftSounds(join(home, 'nowhere'));
  });

  // The real command and the real voice, which writes to a file: nothing is heard.
  test.if(process.platform === 'darwin')('a real Lumen that is ended while it makes a sound leaves none, and the next start clears up after a crash', async () => {
    const { home, cleanup } = temporaryHome();
    cleanups.push(cleanup);
    const sounds = join(home, 'tmp');
    mkdirSync(sounds);
    const made = () => readdirSync(sounds).filter((name) => name.startsWith('lumen-read-'));
    // Shown only when the end is not reached: when each step was done, and what each Lumen said.
    const begun = performance.now(), steps: string[] = [], errors: string[] = [];
    const step = (name: string) => steps.push(`${Math.round(performance.now() - begun)} ms: ${name}`);
    let finished = false;
    cleanups.push(() => { if (!finished) console.log([...steps, ...errors.map((file, at) => `Lumen ${at + 1} said: ${existsSync(file) ? readFileSync(file, 'utf8') : 'nothing'}`)].join('\n')); });
    const start = async () => {
      errors.push(join(home, `errors-${errors.length + 1}`));
      step(`Lumen ${errors.length} starts`);
      const child = Bun.spawn([process.execPath, 'src/cli.ts', 'start', '--no-open', '--port', '0'], {
        cwd: join(import.meta.dir, '..'), env: { PATH: '/usr/bin:/bin', HOME: home, LUMEN_HOME: join(home, 'data'), TMPDIR: sounds }, stdin: 'ignore', stdout: 'pipe', stderr: Bun.file(errors.at(-1)!),
      });
      cleanups.push(async () => { if (child.exitCode === null) child.kill('SIGKILL'); await child.exited; });
      let out = '';
      for await (const chunk of child.stdout) { out += new TextDecoder().decode(chunk); if (/#token=\S+\s/.test(out)) break; }
      step('its link is there, or it ended');
      const [, base, token] = /(http:\/\/127\.0\.0\.1:\d+)\/#token=(\S+)/.exec(out)!;
      return { child, read: () => fetch(`${base}/api/voice/read`, { method: 'POST', headers: { [TOKEN_HEADER]: token!, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'The garden plan is still open. '.repeat(29), language: 'en', voice: '' }) }).then(() => 'answered', () => 'cut') };
    };
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      const lumen = await start();
      // What the crash before left is gone by now.
      expect(made()).toEqual([]);
      const reading = lumen.read();
      for (let wait = 0; wait < 4_000 && !made().some((name) => existsSync(join(sounds, name, 'speech.wav'))); wait += 1) await Bun.sleep(5);
      step('its sound is being made');
      expect(made()).toHaveLength(1);
      lumen.child.kill(signal);
      await lumen.child.exited;
      step(`it ended after ${signal}`);
      expect(await reading).toBe('cut');
      expect(made()).toHaveLength(signal === 'SIGTERM' ? 0 : 1);
    }
    const last = await start();
    expect(made()).toEqual([]);
    last.child.kill('SIGTERM');
    await last.child.exited;
    finished = true;
  }, 120_000);
});

/** A player without sound. `end()` is the end of the paragraph. */
function quiet() {
  const calls: string[] = [];
  const audio = { src: '', defaultPlaybackRate: 1, playbackRate: 1, currentTime: 0, onended: null as (() => void) | null, onerror: null, play: async () => { calls.push(`play ${audio.src}`); }, pause: () => { calls.push('pause'); }, removeAttribute: () => { audio.src = ''; } };
  return { audio, calls, end: () => audio.onended!() };
}
const message = { key: 'page:1', compact: false, text: 'First paragraph.\n\nSecond paragraph.\n\nThird.' };

describe('playing it', () => {
  const player = (make?: (text: string, language: string, voice: string, signal: AbortSignal) => Promise<{ url: string; starts: number[] }>) => {
    const sound = quiet();
    const asked: string[] = [];
    const reader = new Reader(() => sound.audio as never, make ?? (async (text) => { asked.push(text); return { url: `blob:${text}`, starts: text.split(' ').map((_, index) => index) }; }));
    return { ...sound, reader, asked, state: () => reader.current()?.state };
  };

  test('paragraph by paragraph, one ahead, and nothing after the last', async () => {
    const app = player();
    expect(app.reader.start(message)).toBe(true);
    await until(() => app.state() === 'reading');
    expect(app.asked).toEqual(['First paragraph.', 'Second paragraph.']);
    app.end();
    await until(() => app.reader.current()?.part === 1 && app.state() === 'reading');
    app.end();
    await until(() => app.reader.current()?.part === 2 && app.state() === 'reading');
    expect(app.asked).toHaveLength(3);
    app.end();
    expect(app.reader.current()).toBeUndefined();
    expect(app.reader.start({ ...message, text: '```\ncode\n```' })).toBe(false);
  });

  test('pausing goes on where it was, also when pressed before the sound is there', async () => {
    const app = player();
    app.reader.start(message);
    app.reader.pause();
    await Bun.sleep(20);
    expect(app.calls.filter((call) => call.startsWith('play'))).toEqual([]);
    app.reader.resume();
    await until(() => app.state() === 'reading');
    app.reader.pause();
    expect(app.state()).toBe('paused');
    app.reader.resume();
    await until(() => app.state() === 'reading');
    // The same sound plays on; it is not made or loaded again.
    expect(app.calls.filter((call) => call.startsWith('play'))).toEqual(['play blob:First paragraph.', 'play blob:First paragraph.']);
    expect(app.asked).toHaveLength(2);
  });

  test('speed changes at once and stays, and another message takes over', async () => {
    const app = player();
    app.reader.start(message);
    await until(() => app.state() === 'reading');
    app.reader.speed(1.5);
    expect(app.audio.playbackRate).toBe(1.5);
    app.reader.start({ key: 'window:2', compact: true, text: 'Chiều mai gọi cho chị Hạnh lúc ba giờ.' });
    expect(app.reader.current()).toMatchObject({ key: 'window:2', compact: true, language: 'vi', parts: 1 });
    await until(() => app.state() === 'reading');
    expect(app.audio.src).toContain('Chiều mai');
    app.reader.voice('vi', 'Linh');
    expect(app.state()).toBe('preparing');
    await until(() => app.state() === 'reading');
    expect(app.asked.filter((text) => text.startsWith('Chiều'))).toHaveLength(2);
  });

  test('stopping ends the request, and a late sound does not play', async () => {
    let give!: (sound: { url: string; starts: number[] }) => void;
    let signal!: AbortSignal;
    const app = player((_text, _language, _voice, given) => { signal = given; return new Promise((resolve) => { give = resolve; }); });
    app.reader.start(message);
    app.reader.stop();
    expect(signal.aborted).toBe(true);
    give({ url: 'blob:late', starts: [0] });
    await Bun.sleep(20);
    expect(app.reader.current()).toBeUndefined();
    expect(app.calls).not.toContain('play blob:late');
  });

  test('a failure stays in sight and can be tried again; it never goes anywhere else', async () => {
    const { ApiError } = await import('../src/ui/api');
    let fail = true;
    const app = player(async (text) => { if (fail) throw new ApiError('voice_read_vi'); return { url: `blob:${text}`, starts: [0] }; });
    app.reader.start(message);
    await until(() => app.state() === 'paused');
    expect(app.reader.current()).toMatchObject({ noVoice: true, error: 'voice_read_vi', part: 0 });
    fail = false;
    app.reader.resume();
    await until(() => app.state() === 'reading');
    expect(app.reader.current()!.error).toBeUndefined();
  });

  test('when the browser wants a press first, it waits paused', async () => {
    const app = player();
    const play = app.audio.play;
    app.audio.play = async () => { throw Object.assign(new Error('press'), { name: 'NotAllowedError' }); };
    app.reader.start(message);
    await until(() => app.state() === 'paused');
    expect(app.reader.current()!.error).toBeUndefined();
    app.audio.play = play;
    app.reader.resume();
    await until(() => app.state() === 'reading');
  });
});

describe('the word being read', () => {
  test('is known at every moment, and pressing one goes there, also in another paragraph', async () => {
    const sound = quiet();
    const reader = new Reader(() => sound.audio as never, async (text) => ({ url: `blob:${text}`, starts: text.split(' ').map((_, index) => index) }));
    reader.start(message);
    expect(reader.word()).toBe(0);
    await until(() => reader.current()?.state === 'reading');
    expect(reader.words().map((word) => word.text)).toEqual(['First', 'paragraph.', 'Second', 'paragraph.', 'Third.']);
    sound.audio.currentTime = 1.4;
    expect(reader.word()).toBe(1);
    reader.seek(0);
    expect(sound.audio.currentTime).toBe(0);
    reader.pause();
    reader.seek(3);
    expect(reader.word()).toBe(3);
    await until(() => reader.current()?.part === 1 && reader.current()?.state === 'reading');
    expect(sound.audio.currentTime).toBe(1);
    expect(reader.word()).toBe(3);
  });

  test('is found among the words on screen, past what is not read', () => {
    const shown = 'see plan code code the garden plan starts on friday'.split(' ').map((text) => ({ text }));
    expect(matchWords(['The', 'garden', 'plan', 'starts', 'elsewhere', 'Friday.'], shown)).toEqual([4, 5, 6, 7, undefined, 9]);
  });

  test('the times follow the pauses in the sound', () => {
    // Two phrases of one second and of half a second, with a pause of 0.4 s between them.
    const rate = 1000;
    const samples = Int16Array.from({ length: 1900 }, (_, at) => at < 1000 || at >= 1400 ? (at % 2 ? 9000 : -9000) : 0);
    const times = wordTimes('One two three four, five six.', samples, rate);
    expect(times).toHaveLength(6);
    expect(times[0]).toBe(0);
    expect(times[4]).toBeCloseTo(1.4, 1);
    expect(times.every((time, index) => !index || time > times[index - 1]!)).toBe(true);
    expect(wordTimes('Silence only', new Int16Array(500), rate)).toEqual([0, 0]);
  });
});

test('every text exists in both languages with the same places to fill', () => {
  const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(enReading) as (keyof typeof enReading)[]) {
    expect(viReading[key]).toBeTruthy();
    expect(slots(viReading[key])).toEqual(slots(enReading[key]));
  }
});

test.if(process.platform === 'darwin')('macOS names its voices and turns text into a sound file, without a sound', async () => {
  const speaker = new Speaker();
  cleanups.push(() => speaker.close());
  expect((await speaker.voices()).some((voice) => voice.language === 'en')).toBe(true);
  const sound = await speaker.sound('Hello there', 'en', '');
  expect(sound.toString('latin1', 0, 4)).toBe('RIFF');
  expect(sound.length).toBeGreaterThan(10_000);
  const { samples, rate } = wavSound(sound);
  expect(rate).toBe(22_050);
  expect(samples.length).toBeGreaterThan(5_000);
  expect(isSilent(sound)).toBe(false);
}, 30_000);
