import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { LumenError } from '../errors';
import type { Fetch } from '../net/pinned-fetch';
import { openPack } from './catalog';
import type { PackDownload, SamplePack } from './types';

/** The only place packs come from. Every file there has its own address with its version and hash in it, and never changes. */
export const PACK_SOURCE = 'https://tuturuuu.com/lumen/packs/';
/** A connection that says nothing for so long is given up. What came so far stays, and the next try goes on from there. */
const SILENCE = 20_000;
/** Kept free beyond the pack itself. */
const ROOM = 16 * 1024 * 1024;
const code = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code ?? '';

/** Zips that were downloaded, in Lumen's own data. The name of each is its hash, so versions never take each other's place. */
export class PackFiles {
  constructor(private readonly folder: string) {}

  path = ({ sha256 }: SamplePack) => join(this.folder, `${sha256}.zip`);
  part = (pack: SamplePack) => `${this.path(pack)}.part`;
  private async size(path: string) {
    const found = await lstat(path).catch(() => undefined);
    return found?.isFile() ? found.size : 0;
  }

  /** Its bytes are compared with the hash each time it is opened. */
  here = async (pack: SamplePack) => await this.size(this.path(pack)) === pack.bytes;
  /** How much of one is there that is not finished. */
  begun = async (pack: SamplePack) => Math.min(await this.size(this.part(pack)), pack.bytes);

  async read(pack: SamplePack) {
    return await this.here(pack) ? readFile(this.path(pack)) : undefined;
  }

  async remove(pack: SamplePack) {
    await Promise.all([rm(this.path(pack), { force: true }), rm(this.part(pack), { force: true })]);
  }

  /** Gets the rest of a pack. Nothing has its real name before every byte was compared, and each opening compares again, so nothing waits for the disk. */
  async get(pack: SamplePack, { fetch, version, signal, silence = SILENCE, report }: {
    fetch: Fetch; /** Of this Lumen. */ version: string; signal: AbortSignal; silence?: number; report: (done: number) => void;
  }) {
    if (!pack.version) throw new LumenError('sample_missing', 404);
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    let have = await this.size(this.part(pack));
    if (have > pack.bytes) have = 0;
    const room = await statfs(this.folder).catch(() => undefined);
    if (room && room.bavail * room.bsize < pack.bytes - have + ROOM) throw new LumenError('sample_download_full', 507);

    if (have < pack.bytes) {
      const silent = new AbortController();
      let timer = setTimeout(() => silent.abort(), silence);
      const heard = () => { clearTimeout(timer); timer = setTimeout(() => silent.abort(), silence); };
      const over = AbortSignal.any([signal, silent.signal]);
      let body: ReadableStream<Uint8Array> | null = null;
      try {
        // It says which Lumen asks, and nothing about the person or the computer.
        const response = await fetch(new URL(`${pack.id}/${pack.version}/${pack.sha256}.zip`, PACK_SOURCE), {
          redirect: 'manual', credentials: 'omit', signal: over,
          headers: { 'user-agent': `Lumen/${version}`, accept: 'application/zip', 'accept-encoding': 'identity', ...(have && { range: `bytes=${have}-` }) },
        });
        body = response.body;
        heard();
        if (response.status === 200) have = 0;
        else if (response.status !== 206 || !have) throw new LumenError('sample_download_away', 502);
        const length = response.headers.get('content-length');
        const range = response.status === 206 && response.headers.get('content-range');
        if (!body || length !== null && Number(length) !== pack.bytes - have || range !== false && range !== `bytes ${have}-${pack.bytes - 1}/${pack.bytes}`) throw await this.damaged(pack);
        const file = await open(this.part(pack), constants.O_WRONLY | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (have ? 0 : constants.O_TRUNC), 0o600);
        const reader = body.getReader();
        // A stop ends the reading at once, whatever the connection does.
        const end = () => void reader.cancel().catch(() => undefined);
        over.addEventListener('abort', end, { once: true });
        try {
          report(have);
          for (let next = await reader.read(); !next.done && !over.aborted; next = await reader.read()) {
            const chunk = next.value;
            heard();
            if (have + chunk.length > pack.bytes) throw await this.damaged(pack);
            for (let at = 0; at < chunk.length;) {
              const { bytesWritten } = await file.write(chunk, at, chunk.length - at, have + at);
              if (!bytesWritten) throw Object.assign(new Error('Nothing was written'), { code: 'ENOSPC' });
              at += bytesWritten;
            }
            have += chunk.length;
            report(have);
          }
        } finally {
          over.removeEventListener('abort', end);
          end();
          await file.close();
        }
      } catch (error) {
        if (error instanceof LumenError) throw error;
        if (signal.aborted) throw new LumenError('sample_download_stopped', 409);
        if (['ENOSPC', 'EDQUOT'].includes(code(error))) throw new LumenError('sample_download_full', 507);
        if (['EACCES', 'EPERM', 'EROFS'].includes(code(error))) throw new LumenError('sample_download_denied', 403);
        throw new LumenError('sample_download_offline', 502);
      } finally {
        clearTimeout(timer);
        silent.abort();
        if (!body?.locked) await body?.cancel().catch(() => undefined);
      }
      if (signal.aborted) throw new LumenError('sample_download_stopped', 409);
      // The connection ended early. The next try goes on from here.
      if (have < pack.bytes) throw new LumenError('sample_download_offline', 502);
    }
    try { openPack(pack, await readFile(this.part(pack))); } catch { throw await this.damaged(pack); }
    if (signal.aborted) throw new LumenError('sample_download_stopped', 409);
    await rename(this.part(pack), this.path(pack));
  }

  /** Nothing of it is kept, so the next try starts anew. */
  private async damaged(pack: SamplePack) {
    await rm(this.part(pack), { force: true });
    return new LumenError('sample_download_damaged', 502);
  }
}

interface Job { pack: SamplePack; state: 'waiting' | 'loading' | 'failed'; done: number; error?: string; stop: AbortController; end: PromiseWithResolvers<void> }

/** Gets packs one after the other. Pages ask how far it is, so closing a window stops nothing. */
export class Downloads {
  private readonly jobs = new Map<string, Job>();
  private working = false;

  constructor(private readonly files: PackFiles, private readonly options: { fetch: Fetch; version: string; silence?: number }) {}

  async state(pack: SamplePack): Promise<PackDownload | undefined> {
    const job = this.jobs.get(pack.sha256);
    if (job) return { state: job.state, done: job.done, ...(job.error && { error: job.error }) };
    const done = await this.files.begun(pack);
    return done ? { state: 'stopped', done } : undefined;
  }

  /** Resolves once it is there. */
  async need(pack: SamplePack): Promise<void> {
    await (await this.begin(pack))?.end.promise;
  }

  /** Resolves once its state can be asked for. Asking again while it is under way changes nothing. */
  async begin(pack: SamplePack): Promise<Job | undefined> {
    if (await this.files.here(pack)) return;
    let job = this.jobs.get(pack.sha256);
    if (!job || job.state === 'failed') {
      job = { pack, state: 'waiting', done: await this.files.begun(pack), stop: new AbortController(), end: Promise.withResolvers<void>() };
      // Somebody can have asked in between.
      const other = this.jobs.get(pack.sha256);
      if (other && other.state !== 'failed') return other;
      this.jobs.set(pack.sha256, job);
      job.end.promise.catch(() => undefined);
      void this.work();
    }
    return job;
  }

  stop(pack: SamplePack) {
    const job = this.jobs.get(pack.sha256);
    if (!job) return;
    job.stop.abort();
    if (job.state === 'loading') return;
    this.jobs.delete(pack.sha256);
    job.end.reject(new LumenError('sample_download_stopped', 409));
  }

  async remove(pack: SamplePack) {
    const job = this.jobs.get(pack.sha256);
    this.stop(pack);
    await job?.end.promise.catch(() => undefined);
    this.jobs.delete(pack.sha256);
    await this.files.remove(pack);
  }

  close() {
    for (const { pack } of [...this.jobs.values()]) this.stop(pack);
  }

  private async work() {
    if (this.working) return;
    this.working = true;
    try {
      for (let job: Job | undefined; (job = [...this.jobs.values()].find(({ state }) => state === 'waiting'));) await this.one(job);
    } finally { this.working = false; }
  }

  private async one(job: Job) {
    job.state = 'loading';
    try {
      await this.files.get(job.pack, { ...this.options, signal: job.stop.signal, report: (done) => { job.done = done; } });
      this.jobs.delete(job.pack.sha256);
      job.end.resolve();
    } catch (error) {
      const known = error instanceof LumenError ? error : new LumenError('sample_download_failed', 500);
      if (known.code === 'sample_download_stopped') this.jobs.delete(job.pack.sha256);
      else { job.state = 'failed'; job.error = known.code; }
      job.end.reject(known);
    }
  }
}
