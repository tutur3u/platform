import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { downloadVerified } from '../src/local-ai/download';
import { type LocalJob, LocalJobs, type Progress } from '../src/local-ai/jobs';
import { pullModel } from '../src/local-ai/model-pull';
import { everyTick, Patience, SILENT_MS, STEP_MS, TICK_MS } from '../src/local-ai/patience';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';

const MINUTE = 60_000, TOTAL = 37_000_000_000, model = 'qwen4:35b';
const cleanup: (() => void)[] = [];
afterEach(() => { setSystemTime(); while (cleanup.length) cleanup.pop()?.(); });

/** A download from a stand-in Ollama, with a made-up clock. */
function download() {
  const ended = Promise.withResolvers<LocalJob>();
  const ticks = new Set<(ms: number) => void>();
  const jobs = new LocalJobs((_, state) => ended.resolve(state), (tick) => { ticks.add(tick); return () => ticks.delete(tick); });
  cleanup.push(() => jobs.close());
  let lines!: ReadableStreamDefaultController<Uint8Array>;
  let wire: RequestInit | undefined;
  jobs.start('ollama', (job) => pullModel('ollama', 'http://localhost:11434/v1', model, 'ask', job, async (_, init) => {
    wire = init;
    return new Response(new ReadableStream<Uint8Array>({ start(controller) {
      lines = controller;
      init!.signal!.addEventListener('abort', () => controller.error(init!.signal!.reason), { once: true });
    } }));
  }, false), { model });
  const say = async (line: object) => { lines.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`)); await Bun.sleep(1); };
  return {
    jobs, ticks, say, ended: ended.promise, wire: () => wire,
    begin: async () => { await Bun.sleep(1); await say({ status: 'pulling manifest' }); },
    bytes: (completed: number) => say({ status: 'pulling 1234', digest: 'sha256:1234', total: TOTAL, completed }),
    pass: async (ms: number) => { for (let gone = 0; gone < ms; gone += TICK_MS) for (const tick of [...ticks]) tick(TICK_MS); await Bun.sleep(1); },
    state: () => jobs.status('ollama').state,
  };
}

describe('a download ends only when nothing arrives any more', () => {
  test('slow but moving, it goes on for hours', async () => {
    const f = download();
    await f.begin();
    // A little every four minutes, for four hours.
    for (let n = 1; n <= 60; n += 1) { await f.bytes(n); await f.pass(4 * MINUTE); }
    expect(f.state()).toBe('working');
    await f.bytes(TOTAL);
    await f.say({ status: 'success' });
    expect(await f.ended).toEqual({ state: 'done', model });
    expect(f.ticks.size).toBe(0);
  });

  test('it ends after five minutes without a new byte, also when the same number is told again', async () => {
    const f = download();
    await f.begin();
    await f.bytes(500);
    for (let n = 0; n < 4; n += 1) { await f.pass(MINUTE); await f.bytes(500); }
    await f.pass(MINUTE - TICK_MS);
    expect(f.state()).toBe('working');
    await f.pass(TICK_MS);
    expect(await f.ended).toEqual({ state: 'failed', error: 'local_job_stalled', model });
    // It can be started again at once.
    expect(() => f.jobs.start('ollama', async () => undefined, { model })).not.toThrow();
    for (const texts of [en, vi]) expect(texts['error.local_job_stalled']).toContain(String(SILENT_MS / MINUTE));
  });

  test('it ends the same way when not even the first byte arrives', async () => {
    const f = download();
    await f.begin();
    await f.bytes(0);
    await f.pass(SILENT_MS);
    expect(await f.ended).toMatchObject({ state: 'failed', error: 'local_job_stalled' });
  });

  test('it ends the same way when the source never answers', async () => {
    const f = download();
    await f.begin();
    await f.pass(SILENT_MS - TICK_MS);
    expect(f.state()).toBe('working');
    await f.pass(TICK_MS);
    expect(await f.ended).toMatchObject({ state: 'failed', error: 'local_job_stalled' });

    // Lumen's own download, from a server that takes the request and says nothing.
    const real = globalThis.fetch, ended = Promise.withResolvers<LocalJob>();
    cleanup.push(() => { globalThis.fetch = real; });
    globalThis.fetch = ((_: unknown, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }))) as unknown as typeof fetch;
    let tick!: (ms: number) => void;
    const jobs = new LocalJobs((_, state) => ended.resolve(state), (count) => { tick = count; return () => {}; });
    cleanup.push(() => jobs.close());
    jobs.start('builtin', async (job) => { await downloadVerified({ url: 'https://files.example/model', bytes: 1_000, digest: 'none' }, '/nowhere/model', new Set(['files.example']), job); return undefined; });
    tick(SILENT_MS);
    expect(await ended.promise).toEqual({ state: 'failed', error: 'local_job_stalled' });
  });

  test('a pause in the middle is fine, and the time starts over after it', async () => {
    const f = download();
    await f.begin();
    for (const completed of [500, 900, 1_300]) { await f.bytes(completed); await f.pass(SILENT_MS - TICK_MS); }
    expect(f.state()).toBe('working');
    await f.pass(TICK_MS);
    expect(await f.ended).toMatchObject({ error: 'local_job_stalled' });
  });

  test('checking at the end tells no bytes and has its own, longer time', async () => {
    const f = download();
    await f.begin();
    await f.bytes(TOTAL);
    // Everything is here, but the check has not been named yet.
    await f.pass(6 * MINUTE);
    await f.say({ status: 'verifying sha256 digest' });
    await f.pass(STEP_MS - TICK_MS);
    expect(f.state()).toBe('working');
    await f.pass(TICK_MS);
    expect(await f.ended).toMatchObject({ state: 'failed', error: 'local_job_timeout' });
  });

  test('cancelling works while it moves, while nothing arrives and while it checks', async () => {
    for (const at of ['moving', 'silent', 'checking']) {
      const f = download();
      await f.begin();
      await f.bytes(at === 'checking' ? TOTAL : 500);
      if (at === 'checking') await f.say({ status: 'verifying sha256 digest' });
      if (at !== 'moving') await f.pass(4 * MINUTE);
      f.jobs.cancel('ollama');
      expect(await f.ended).toEqual({ state: 'cancelled' });
      expect(f.ticks.size).toBe(0);
    }
  });

  test('the connection itself has no limit of its own that would end a long check', async () => {
    const f = download();
    await f.begin();
    expect(f.wire()).toMatchObject({ timeout: false });
  });
});

describe('the time without a sign of life', () => {
  const wait = (first: Progress, ...then: Progress[]) => {
    const patience = new Patience(first);
    for (const progress of then) patience.note(progress);
    return patience;
  };
  test('a number that goes down is no new byte, and what arrives after it is', () => {
    const patience = wait({ completed: 0 }, { completed: 900, total: 1_000 });
    expect(patience.pass(4 * MINUTE)).toBeUndefined();
    patience.note({ completed: 400, total: 1_000 });
    expect(patience.pass(MINUTE - 1)).toBeUndefined();
    patience.note({ completed: 401, total: 1_000 });
    expect(patience.pass(SILENT_MS - 1)).toBeUndefined();
    expect(patience.pass(1)).toBe('local_job_stalled');
  });
  test('unpacking after an installer, and a source that counts nothing, are not a stopped download', () => {
    expect(wait({ completed: 0 }, { completed: 1_000, total: 1_000 }).pass(STEP_MS - 1)).toBeUndefined();
    expect(wait({ completed: 0 }, { completed: 0, phase: 'downloading' }).pass(STEP_MS - 1)).toBeUndefined();
    for (const phase of ['verifying', 'loading', 'timing', 'updating'] as const) {
      expect(wait({ completed: 0, phase }).pass(STEP_MS - 1)).toBeUndefined();
      expect(wait({ completed: 0, phase }).pass(STEP_MS)).toBe('local_job_timeout');
    }
  });
  test('while preparing it waits for an answer, and what arrives counts there too', () => {
    const patience = wait({ completed: 0, phase: 'preparing' });
    for (const completed of [1, 2, 3]) {
      expect(patience.pass(SILENT_MS - 1)).toBeUndefined();
      patience.note({ completed, phase: 'preparing' });
    }
    expect(patience.pass(SILENT_MS)).toBe('local_job_stalled');
  });
  test('a night of sleep does not count', async () => {
    const seen: number[] = [];
    const stop = everyTick((ms) => seen.push(ms), 5);
    cleanup.push(stop);
    setSystemTime(new Date(Date.now() + 8 * 60 * MINUTE));
    while (seen.length < 3) await Bun.sleep(1);
    expect(Math.max(...seen)).toBe(10);
  });
});
