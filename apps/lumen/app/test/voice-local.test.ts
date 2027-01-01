import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditInput } from '../src/audit/store';
import { startServer, TOKEN_HEADER } from '../src/server/server';
import { newSessionToken } from '../src/server/token';
import { voiceRoutes } from '../src/server/voice-routes';
import { encodeWav } from '../src/ui/lib/voice-pcm';
import { writePreference } from '../src/ui/preferences';
import { voicePreferences } from '../src/ui/voice-preferences';
import { LOCAL_SPEECH, type SpeechModel } from '../src/voice/local-catalog';
import { LocalSpeech, type LocalSpeechOptions, OFFLINE, wavSamples } from '../src/voice/local-speech';
import { temporaryHome } from './helpers';

const cleanups: (() => unknown)[] = [];
const network = globalThis.fetch;
afterEach(async () => {
  globalThis.fetch = network;
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const MODEL = 'cohere-transcribe-2-nano';
const WAV = Buffer.from(encodeWav([new Int16Array(1600).fill(7)])).toString('base64');
const CLIP = { model: MODEL, audio: WAV, style: 'smart', language: 'vi' };

/** A home whose one model behaves as `mode` says. Nothing real is downloaded or run. */
async function setup(mode: string, options: LocalSpeechOptions = {}) {
  const { home, cleanup } = temporaryHome();
  cleanups.push(cleanup);
  const tar = join(home, 'engine.tar.gz');
  mkdirSync(join(home, 'pack', 'folder'), { recursive: true });
  writeFileSync(join(home, 'pack', 'folder', 'lib.dylib'), 'engine');
  await Bun.$`tar -czf ${tar} -C ${join(home, 'pack')} folder`.quiet();
  const archive = new Uint8Array(readFileSync(tar));
  const model = {
    id: MODEL, name: 'Test model', source: '', license: '',
    artifact: { url: 'https://huggingface.co/model', bytes: mode.length, digest: sha256(mode) },
  } as unknown as SpeechModel;
  const finished: string[] = [];
  const speech = new LocalSpeech(home, {
    supported: true, models: [model], onFinish: (outcome) => finished.push(outcome),
    engine: {
      artifact: { url: 'https://github.com/engine', bytes: archive.length, digest: sha256(archive) },
      folder: 'folder', library: 'lib.dylib', version: '1', files: { 'lib.dylib': { bytes: 6, digest: sha256('engine') } },
    },
    command: (directory, library, path) => [process.execPath, join(import.meta.dir, 'fixtures/speech-engine.ts'), directory, library, path],
    ...options,
  });
  cleanups.push(() => speech.close());
  const audit: AuditInput[] = [];
  const logs: unknown[][] = [];
  const voice = voiceRoutes({
    // Any of these would mean a local choice had reached for the cloud.
    secrets: { allowed: true, get: async () => { throw new Error('No key expected'); } },
    usage: { record: () => { throw new Error('No usage expected'); } },
    fetch: async () => { throw new Error('No request expected'); },
    connect: async () => { throw new Error('No connection expected'); },
    audit: (event) => { audit.push(event); }, logger: { log: (...given) => { logs.push(given); } }, speech,
  });
  const token = newSessionToken();
  const server = startServer({ port: 0, token, routes: voice.routes, assets: {} });
  cleanups.push(() => { voice.close(); server.stop(true); });
  const call = async (method: string, path = '', body?: unknown, signal?: AbortSignal) => {
    const response = await network(`http://127.0.0.1:${server.port}/api/voice/local${path}`, {
      method, signal, body: body === undefined ? undefined : JSON.stringify(body), headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' },
    });
    return { status: response.status, body: await response.json() };
  };
  const sources: Record<string, (signal?: AbortSignal | null) => Response | Promise<Response>> = {
    'https://github.com/engine': () => new Response(archive), 'https://huggingface.co/model': () => new Response(mode),
  };
  const asked: string[] = [];
  globalThis.fetch = (async (url: URL, init?: RequestInit) => {
    asked.push(String(url));
    return sources[String(url)]!(init?.signal);
  }) as unknown as typeof fetch;
  const settle = async () => {
    for (let wait = 0; wait < 6_000 && speech.jobs.status('speech').state === 'working'; wait += 1) await Bun.sleep(5);
    return speech.jobs.status('speech');
  };
  const install = async () => { await call('POST', '', { consent: true, model: MODEL }); return settle(); };
  const files = () => readdirSync(join(home, 'models', 'speech')).sort();
  return { home, speech, call, sources, asked, audit, logs, finished, settle, install, files };
}

/** Whether this folder holds part of the model. The engine is downloaded before it. */
const unfinished = (home: string, name: string) => name.startsWith('.work-') && readdirSync(join(home, 'models', 'speech', name)).some((file) => file.startsWith('model.gguf') && file.endsWith('.part'));

describe('getting a model', () => {
  test('nothing is downloaded without consent, and only listed models can be', async () => {
    const app = await setup('echo');
    expect((await app.call('POST', '', { model: MODEL })).body.error).toBe('local_consent_required');
    expect((await app.call('POST', '', { consent: true, model: '../other' })).body.error).toBe('voice_local_model');
    expect(app.asked).toEqual([]);
  });

  test('a new installation starts no engine and fetches nothing until someone chooses a model', async () => {
    const started: string[][] = [];
    const spawn = Bun.spawn;
    const app = await setup('echo', { command: (...given) => { started.push(given); throw new Error('No engine expected'); } });
    let processes = 0;
    Bun.spawn = ((...given: Parameters<typeof spawn>) => { processes += 1; return spawn(...given); }) as typeof spawn;
    try {
      for (let ask = 0; ask < 3; ask += 1) expect((await app.call('GET')).body).toMatchObject({ models: [{ downloaded: false }], job: { state: 'idle' } });
      expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe('voice_local_missing');
      expect((await app.call('POST', '', { model: MODEL })).body.error).toBe('local_consent_required');
      app.speech.close();
    } finally { Bun.spawn = spawn; }
    expect([started, processes, app.asked]).toEqual([[], 0, []]);
    expect(existsSync(join(app.home, 'models', 'speech'))).toBe(false);
  });

  test('downloads, checks and keeps the engine and the model, then removes both', async () => {
    const app = await setup('echo');
    expect((await app.call('GET')).body).toMatchObject({ supported: true, unchecked: false, models: [{ id: MODEL, downloaded: false }], job: { state: 'idle' } });
    expect(await app.install()).toEqual({ state: 'done', model: 'Test model' });
    expect((await app.call('GET')).body).toMatchObject({ models: [{ downloaded: true }], jobModel: MODEL });
    expect(app.files()).toHaveLength(2);
    // Files that are already here and intact are not fetched again.
    await app.install();
    expect(app.asked).toEqual(['https://github.com/engine', 'https://huggingface.co/model']);
    expect((await app.call('DELETE', `/models/${MODEL}`)).body.models[0].downloaded).toBe(false);
    expect(app.files()).toEqual([]);
    expect(app.finished).toEqual(['done', 'done']);
  });

  test('a wrong checksum, a short file and a broken connection leave nothing behind', async () => {
    const app = await setup('echo');
    const model = 'https://huggingface.co/model';
    const broken = () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new TextEncoder().encode('ec')); controller.error(new Error('gone')); },
    }));
    for (const [answer, error] of [
      [() => new Response('evil'), 'download_integrity'], [() => new Response('ech'), 'download_integrity'],
      [() => new Response(null, { status: 503 }), 'download_failed'], [broken, 'local_job_failed'],
      [() => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/model' } }), 'download_source'],
    ] as const) {
      app.sources[model] = answer;
      expect(await app.install()).toEqual({ state: 'failed', error });
      expect(app.files()).toEqual(['engine-1']);
    }
    expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe('voice_local_missing');
  });

  test('tells how much of the engine has arrived, and that it is checked before it is used', async () => {
    const app = await setup('echo'), told: { completed: number; total?: number; phase?: string }[] = [];
    await app.speech.download(MODEL, { signal: new AbortController().signal, report: (progress) => { told.push(progress); } });
    const checked = told.findIndex(({ phase }) => phase === 'verifying');
    const engine = told.slice(0, checked);
    expect(engine.every(({ phase, total }) => phase === 'preparing' && total === undefined)).toBe(true);
    expect(engine[0]!.completed).toBe(0);
    expect(engine.at(-1)!.completed).toBeGreaterThan(0);
  });

  test('an engine with the wrong checksum is never unpacked', async () => {
    const app = await setup('echo');
    const bytes = new Uint8Array(await (await app.sources['https://github.com/engine']!()).arrayBuffer());
    bytes[20]! ^= 1;
    app.sources['https://github.com/engine'] = () => new Response(bytes);
    expect(await app.install()).toEqual({ state: 'failed', error: 'download_integrity' });
    expect(app.files()).toEqual([]);
  });

  test('cancelling stops the download and leaves no part of it', async () => {
    const app = await setup('echo');
    // A real connection that sends one byte and then stalls.
    const stalled = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('e')); },
    })) });
    cleanups.push(() => stalled.stop(true));
    app.sources['https://huggingface.co/model'] = (signal) => network(stalled.url, { signal });
    await app.call('POST', '', { consent: true, model: MODEL });
    for (let wait = 0; wait < 500 && !app.files().some((name) => unfinished(app.home, name)); wait += 1) await Bun.sleep(5);
    expect((await app.call('POST', '', { consent: true, model: MODEL })).body.error).toBe('local_job_busy');
    expect((await app.call('DELETE', `/models/${MODEL}`)).body.error).toBe('local_job_busy');
    await app.call('DELETE', '/download');
    expect(await app.settle()).toEqual({ state: 'cancelled' });
    expect(app.files()).toEqual(['engine-1']);
  });
});

describe('a download that Lumen did not finish', () => {
  test('is gone after quitting, even when nothing gets time to clean up', async () => {
    const app = await setup('echo');
    app.sources['https://huggingface.co/model'] = (signal) => new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('e'));
      // A real download ends when it is cancelled.
      signal?.addEventListener('abort', () => controller.error(signal.reason));
    } }));
    await app.call('POST', '', { consent: true, model: MODEL });
    for (let wait = 0; wait < 500 && !app.files().some((name) => unfinished(app.home, name)); wait += 1) await Bun.sleep(5);
    expect(app.files().some((name) => unfinished(app.home, name))).toBe(true);
    app.speech.close();
    // Read at once: a process that ends here runs nothing more.
    expect(app.files()).toEqual(['engine-1']);
  });

  test('is removed at the next start after a crash, unless another Lumen is still at it', async () => {
    const app = await setup('echo');
    await app.install();
    const before = app.files();
    const ended = Bun.spawn(['/usr/bin/true']);
    await ended.exited;
    const root = join(app.home, 'models', 'speech');
    for (const pid of [ended.pid, process.pid]) {
      mkdirSync(join(root, `.work-${pid}-abc`));
      writeFileSync(join(root, `.work-${pid}-abc`, 'model.gguf.x.part'), 'half');
    }
    new LocalSpeech(app.home, { supported: true }).close();
    expect(app.files()).toEqual([`.work-${process.pid}-abc`, ...before]);
  });
});

describe('turning speech into text', () => {
  test('uses the model here, with no key, usage record, network call or trace of the audio', async () => {
    const app = await setup('echo');
    await app.install();
    globalThis.fetch = (async () => { throw new Error('No request expected'); }) as unknown as typeof fetch;
    const before = app.files();
    const { status, body } = await app.call('POST', '/transcribe', CLIP);
    expect(status).toBe(200);
    // The process sees the samples and the choices, and none of Lumen's environment.
    expect(body.text).toMatch(/^\d+ 3200 vi smart PATH,TMPDIR(,__CF_USER_TEXT_ENCODING)?$/);
    expect(app.files()).toEqual(before);
    expect(app.audit.at(-1)).toEqual({ actor: 'user', action: 'voice.transcribe_local', outcome: 'accepted' });
    const written = JSON.stringify([app.audit, app.logs]);
    expect(written).not.toContain(body.text);
    expect(written).not.toContain(WAV.slice(80, 120));
  });

  test('says how fast this Mac was once a recording is long enough, until the model is removed', async () => {
    const app = await setup('echo');
    await app.install();
    const pace = async () => (await app.call('GET')).body.models[0].pace;
    await app.call('POST', '/transcribe', CLIP);
    expect(await pace()).toBeUndefined();
    await app.call('POST', '/transcribe', { ...CLIP, audio: Buffer.from(encodeWav([new Int16Array(48_000).fill(7)])).toString('base64') });
    expect(await pace()).toBeGreaterThan(0);
    const kept = app.files().find((name) => name.endsWith('.pace'))!;
    // One number, nothing of what was said.
    expect(readFileSync(join(app.home, 'models', 'speech', kept), 'utf8')).toMatch(/^[\d.e+-]+$/);
    writeFileSync(join(app.home, 'models', 'speech', kept), 'not a number');
    expect(await pace()).toBeUndefined();
    await app.call('DELETE', `/models/${MODEL}`);
    expect(app.files()).toEqual([]);
  });

  test('the log names only models that Lumen knows', async () => {
    const app = await setup('echo');
    await app.install();
    await app.call('POST', '/transcribe', CLIP);
    expect(app.logs.at(-1)?.at(-1)).toMatchObject({ model: MODEL });
    expect((await app.call('POST', '/transcribe', { ...CLIP, model: 'private words' })).body.error).toBe('voice_local_model');
    expect(app.logs.at(-1)?.at(-1)).toMatchObject({ model: 'unknown', errorCode: 'voice_local_model' });
    expect(JSON.stringify([app.audit, app.logs])).not.toContain('private words');
  });

  test('a model that is missing, damaged or fails says so and never turns to Google', async () => {
    for (const [mode, error] of [['refuse', 'voice_local_failed'], ['crash', 'voice_local_failed'], ['silent', 'voice_no_speech']] as const) {
      const app = await setup(mode);
      expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe('voice_local_missing');
      await app.install();
      expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe(error);
      expect(app.audit.at(-1)?.outcome).toBe(error);
      const model = join(app.home, 'models', 'speech', app.files().find((name) => name.endsWith('.gguf'))!);
      writeFileSync(model, 'x'.repeat(mode.length));
      app.speech.close();
      expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe('voice_local_damaged');
      expect(app.asked).toHaveLength(2);
    }
  });

  test('leaving ends the engine, and the next request starts a new one', async () => {
    const app = await setup('hang');
    await app.install();
    const page = new AbortController();
    const first = app.call('POST', '/transcribe', CLIP, page.signal).catch(() => 'left');
    await Bun.sleep(300);
    // Another one waits for its turn, and leaves without having had it.
    const other = new AbortController();
    const second = app.call('POST', '/transcribe', CLIP, other.signal).catch(() => 'left');
    await Bun.sleep(50);
    expect(app.audit.filter(({ action }) => action === 'voice.transcribe_local')).toEqual([]);
    other.abort();
    page.abort();
    expect(await Promise.all([first, second])).toEqual(['left', 'left']);
    const outcomes = () => app.audit.filter(({ action }) => action === 'voice.transcribe_local').map(({ outcome }) => outcome);
    for (let wait = 0; wait < 200 && outcomes().length < 2; wait += 1) await Bun.sleep(10);
    expect(outcomes()).toEqual(['cancelled', 'cancelled']);
  });

  test('inside Tuturuuu the app looks at the process before it loads the model or hears anything', async () => {
    const asked: number[] = [];
    let answer = Promise.withResolvers<void>();
    const app = await setup('echo', { allow: (pid) => { asked.push(pid); return answer.promise; } });
    await app.install();
    let done = false;
    const first = app.call('POST', '/transcribe', CLIP).finally(() => { done = true; });
    for (let wait = 0; wait < 500 && !asked.length; wait += 1) await Bun.sleep(10);
    await Bun.sleep(100);
    expect([asked.length, done]).toEqual([1, false]);
    answer.resolve();
    expect((await first).body.text).toStartWith(`${asked[0]} 3200 vi smart `);
    // The same process isn't looked at again.
    await app.call('POST', '/transcribe', CLIP);
    expect(asked).toHaveLength(1);
    app.speech.close();
    answer = Promise.withResolvers();
    // The app says no only when it is asked, which is later.
    answer.promise.catch(() => {});
    answer.reject(new Error('Another program'));
    expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe('voice_local_failed');
    expect(() => process.kill(asked[1]!, 0)).toThrow();
  });

  test('the app is not asked about a process that was left, or that ended, before it said that it runs', async () => {
    const asked: number[] = [];
    const app = await setup('echo', { allow: async (pid) => { asked.push(pid); } });
    await app.install();
    const spawn = Bun.spawn;
    /** `first` runs when the first word of the process is here, before Lumen reads it. */
    const attempt = async (first: (child: Bun.Subprocess) => unknown, signal?: AbortSignal) => {
      Bun.spawn = ((...given: Parameters<typeof spawn>) => {
        const child = spawn(...given) as Bun.Subprocess<'pipe', 'pipe', 'ignore'>;
        const words = (async function* () {
          let isFirst = true;
          for await (const word of child.stdout) {
            if (isFirst) await first(child);
            isFirst = false;
            yield word;
          }
        })();
        return new Proxy(child, { get: (of, key) => {
          const value = key === 'stdout' ? words : Reflect.get(of, key, of);
          return typeof value === 'function' ? value.bind(of) : value;
        } });
      }) as typeof spawn;
      try {
        return await app.speech.transcribe(MODEL, new Uint8Array(3200), { language: 'vi', style: 'smart' }, signal).catch((error) => error.code);
      } finally { Bun.spawn = spawn; }
    };
    const page = new AbortController();
    expect(await attempt(() => page.abort(), page.signal)).toBe('cancelled');
    expect(await attempt((child) => { child.kill('SIGKILL'); return child.exited; })).toBe('voice_local_failed');
    expect(asked).toEqual([]);
    expect(await attempt(() => {})).toContain(' 3200 vi smart ');
    expect(asked).toHaveLength(1);
  });

  test('leaving while the app looks at the process ends it only afterwards', async () => {
    const asked: number[] = [];
    const answer = Promise.withResolvers<void>();
    const app = await setup('echo', { allow: (pid) => { asked.push(pid); return answer.promise; } });
    await app.install();
    const page = new AbortController();
    const first = app.call('POST', '/transcribe', CLIP, page.signal).catch(() => 'left');
    for (let wait = 0; wait < 500 && !asked.length; wait += 1) await Bun.sleep(10);
    page.abort();
    expect(await first).toBe('left');
    await Bun.sleep(200);
    expect(() => process.kill(asked[0]!, 0)).not.toThrow();
    answer.resolve();
    const gone = () => { try { process.kill(asked[0]!, 0); return false; } catch { return true; } };
    for (let wait = 0; wait < 500 && !gone(); wait += 1) await Bun.sleep(10);
    expect(gone()).toBe(true);
  });

  test('a library that came with Tuturuuu is compared with what was published', async () => {
    const { home, cleanup } = temporaryHome();
    cleanups.push(cleanup);
    writeFileSync(join(home, 'lib.dylib'), 'engine');
    const app = await setup('echo', { bundled: home, allow: async () => {} });
    await app.install();
    expect(app.asked).toEqual(['https://huggingface.co/model']);
    expect((await app.call('POST', '/transcribe', CLIP)).status).toBe(200);
    app.speech.close();
    writeFileSync(join(home, 'lib.dylib'), 'enginf');
    expect((await app.call('POST', '/transcribe', CLIP)).body.error).toBe('voice_local_damaged');
  });

  test('the model stays loaded for the next recording and leaves memory when idle', async () => {
    const app = await setup('echo', { idleMs: 80 });
    await app.install();
    const pid = async () => (await app.call('POST', '/transcribe', CLIP)).body.text.split(' ')[0];
    const first = await pid();
    expect(await pid()).toBe(first);
    await Bun.sleep(300);
    expect(() => process.kill(Number(first), 0)).toThrow();
    expect(await pid()).not.toBe(first);
  });

  test('takes only the plain WAV the page makes', async () => {
    const app = await setup('echo');
    const file = Buffer.from(WAV, 'base64');
    expect(wavSamples(file)).toHaveLength(3200);
    const change = (at: number, value: number) => { const copy = Buffer.from(file); copy[at] = value; return copy.toString('base64'); };
    for (const audio of [change(0, 0), change(20, 3), change(22, 2), change(25, 0), change(34, 8), change(40, 1), file.subarray(0, 40).toString('base64')]) {
      expect((await app.call('POST', '/transcribe', { ...CLIP, audio })).body.error).toBe('voice_audio_type');
    }
  });
});

test('dictation starts on this Mac where that is offered, and a stored local model stays the choice', () => {
  const store = new Map<string, string>();
  const original = globalThis.localStorage;
  const use = (value: unknown) => Object.defineProperty(globalThis, 'localStorage', { value, configurable: true, writable: true });
  cleanups.push(() => use(original));
  use({ getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) });
  // Without speech to text here Google is the only way, and it asks for consent each time.
  const first = LOCAL_SPEECH ? MODEL : 'cloud';
  expect(voicePreferences().dictation).toBe(first);
  for (const [choice, becomes] of [[MODEL, MODEL], ['a-model-from-another-version', first]] as const) {
    writePreference('lumen.voice.dictation', choice);
    expect(voicePreferences().dictation).toBe(becomes);
  }
  writePreference('lumen.voice.dictation', 'cloud');
  expect(voicePreferences().dictation).toBe('cloud');
});

test.if(process.platform === 'darwin')('macOS refuses the engine every connection', async () => {
  let reached = 0;
  const listener = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => { reached += 1; return new Response('ok'); } });
  cleanups.push(() => listener.stop(true));
  const connect = [process.execPath, '-e', `fetch('http://127.0.0.1:${listener.port}').then(() => process.exit(0), () => process.exit(7))`];
  expect(await Bun.spawn([...OFFLINE, ...connect]).exited).toBe(7);
  expect(reached).toBe(0);
  // The same program gets through without it, so the refusal above means something.
  expect(await Bun.spawn(connect).exited).toBe(0);
  expect(reached).toBe(1);
});

/** With the real engine and model: set LUMEN_SPEECH_HOME to a Lumen folder that has them, LUMEN_SPEECH_CLIP to a
 *  Vietnamese WAV and LUMEN_SPEECH_TEXT to words it contains. */
const { LUMEN_SPEECH_HOME: realHome, LUMEN_SPEECH_CLIP: realClip, LUMEN_SPEECH_TEXT: words } = process.env;
test.if(Boolean(realHome && realClip && words && existsSync(realHome)))('the real engine turns a clip into text, offline', async () => {
  const speech = new LocalSpeech(realHome!);
  cleanups.push(() => speech.close());
  const file = new Uint8Array(await Bun.file(realClip!).arrayBuffer());
  const data = Buffer.from(file).indexOf('data');
  const text = await speech.transcribe(MODEL, file.subarray(data + 8), { language: 'vi', style: 'smart' });
  expect(text.toLowerCase()).toContain(words!);
});
