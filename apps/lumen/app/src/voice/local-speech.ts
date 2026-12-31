import { allowWorker, workerEnvironment } from '../desktop/verified';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LumenError } from '../errors';
import { type Artifact, downloadVerified, verifyArtifact } from '../local-ai/download';
import { type JobContext, LocalJobs } from '../local-ai/jobs';
import { ensurePrivateDir } from '../paths';
import { standalone } from '../standalone';
import { LOCAL_SPEECH, type LocalSpeechStatus, SPEECH_ENGINE, SPEECH_MODELS, type SpeechModel } from './local-catalog';
import { ASKS, OPEN, type SpeechReply, type SpeechRequest } from './speech-worker';

const HOSTS = new Set(['huggingface.co', 'cas-bridge.xethub.hf.co', 'cdn-lfs.hf.co', 'cdn-lfs-us-1.hf.co', 'cdn-lfs-eu-1.hf.co', 'us.aws.cdn.hf.co', 'eu.aws.cdn.hf.co',
  'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const LOAD_MS = 90_000;
/**
 * macOS refuses direct network connections of a process started this way, and of what it starts.
 * That is all it blocks. The process can still read and write the person's files, start programs
 * and talk to programs outside the sandbox, which do have the network. What keeps the audio here
 * against a hostile engine is therefore the pinned checksum, not this.
 */
export const OFFLINE = ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny network*)'];
// For one stretch of speech, not for a whole recording. Together less than the 180 seconds after which the server drops a quiet request.
const RUN_MS = 80_000;
/** A shorter recording says little about the speed. Two seconds of 16-bit samples. */
const PACE_BYTES = 2 * 2 * 16_000;

interface Worker {
  model: string;
  child: Bun.Subprocess<'pipe', 'pipe', 'ignore'>;
  next: (timeout: number) => Promise<SpeechReply>;
}

export interface LocalSpeechOptions {
  paused?: boolean;
  supported?: boolean;
  /** Hears how a download ended: `done`, `cancelled` or an error code. */
  onFinish?: (outcome: string) => void;
  /** The folder of the engine that came with the app. */
  bundled?: string;
  /** How long a model stays in memory after its last use. */
  idleMs?: number;
  download?: typeof downloadVerified;
  models?: readonly SpeechModel[];
  engine?: { artifact: Artifact; folder: string; library: string; version: string; files: Record<string, Pick<Artifact, 'bytes' | 'digest'>> };
  /** Replaces the process that runs the engine. */
  command?: (directory: string, library: string, model: string) => string[];
  /** Asks the app to look at the process before it loads anything. */
  allow?: (pid: number) => Promise<void>;
}

const workerCommand = (directory: string, library: string, model: string) => [
  ...OFFLINE, process.execPath, ...(standalone ? ['speech-worker'] : ['--no-env-file', join(import.meta.dir, 'speech-worker.ts')]), directory, library, model,
];

/** Unfinished downloads. The name holds the process that makes them, so another Lumen leaves them alone. */
const WORK = /^\.work-(\d+)-/;
export function running(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Speech to text on this computer: its files, and the one process that uses them. */
export class LocalSpeech {
  private readonly root: string;
  private readonly models: readonly SpeechModel[];
  private readonly engine: NonNullable<LocalSpeechOptions['engine']>;
  private readonly bundled?: string;
  private readonly supported: boolean;
  private readonly allow?: (pid: number) => Promise<void>;
  readonly jobs: LocalJobs;
  private worker?: Worker;
  private idle?: ReturnType<typeof setTimeout>;
  private busy = false;
  private line: Promise<void> = Promise.resolve();
  private work?: string;
  /** The app looks at the new process. If it ended now, the app would take that for an attack. */
  private look?: Promise<void>;

  constructor(home: string, private readonly options: LocalSpeechOptions = {}) {
    this.root = join(home, 'models', 'speech');
    this.jobs = new LocalJobs((_key, state) => options.onFinish?.(state.state === 'failed' ? state.error : state.state));
    this.models = options.models ?? SPEECH_MODELS;
    this.engine = options.engine ?? SPEECH_ENGINE;
    const beside = join(dirname(process.execPath), 'speech');
    this.bundled = options.bundled ?? (standalone && existsSync(join(beside, this.engine.library)) ? beside : undefined);
    // macOS refuses a downloaded library inside a signed app, so there the engine must come with it.
    // Inside Tuturuuu the app looks at each process, so it is on there wherever the engine came along.
    this.allow = options.allow ?? (workerEnvironment() ? (pid) => allowWorker('speech', pid) : undefined);
    this.supported = options.supported ?? ((LOCAL_SPEECH || (this.allow !== undefined && this.bundled !== undefined)) && process.platform === 'darwin' && process.arch === 'arm64' && (!standalone || this.bundled !== undefined));
    if (!options.paused) this.sweep();
  }

  /** Removes what a download left when Lumen ended in the middle of it. */
  private sweep() {
    try {
      for (const name of readdirSync(this.root)) {
        const pid = WORK.exec(name)?.[1];
        if (pid && !running(Number(pid))) rmSync(join(this.root, name), { recursive: true, force: true });
      }
    } catch {
      // No folder yet, or one that cannot be read. Neither may stop Lumen from starting.
    }
  }

  private modelPath(model: SpeechModel) {
    return join(this.root, `${model.id}-${model.artifact.digest.slice(0, 12)}.gguf`);
  }

  /** Beside the model, because it is only true on this computer. It holds one number and goes with the model. */
  private pacePath(model: SpeechModel) {
    return `${this.modelPath(model)}.pace`;
  }

  private pace(model: SpeechModel) {
    try {
      const pace = Number(readFileSync(this.pacePath(model), 'utf8'));
      return pace > 0 && Number.isFinite(pace) ? pace : undefined;
    } catch {
      return undefined;
    }
  }

  private keepPace(model: SpeechModel, bytes: number, ms: number) {
    if (bytes < PACE_BYTES) return;
    try {
      writeFileSync(this.pacePath(model), (ms * 60 * 32 / bytes).toPrecision(3), { mode: 0o600 });
    } catch {
      // Only a number to show. The words matter more.
    }
  }

  private get engineFolder() {
    return this.bundled ?? join(this.root, `engine-${this.engine.version}`);
  }

  private find(id: unknown) {
    const model = this.models.find((item) => item.id === id);
    if (!model) throw new LumenError('voice_local_model', 404);
    return model;
  }

  private downloaded(model: SpeechModel) {
    const size = (path: string) => statSync(path, { throwIfNoEntry: false })?.size;
    return size(this.modelPath(model)) === model.artifact.bytes
      && (this.bundled !== undefined || Object.entries(this.engine.files).every(([name, file]) => size(join(this.engineFolder, name)) === file.bytes));
  }

  status(): LocalSpeechStatus {
    return {
      supported: this.supported,
      unchecked: this.bundled !== undefined,
      models: this.models.map((model) => ({
        id: model.id, name: model.name, source: model.source, license: model.license,
        bytes: model.artifact.bytes, downloaded: this.supported && this.downloaded(model), pace: this.pace(model),
      })),
    };
  }

  /** The model's name once it and the engine are here and match their checksums. */
  async download(id: unknown, job: JobContext) {
    if (!this.supported) throw new LumenError('voice_local_unsupported', 409);
    const model = this.find(id);
    ensurePrivateDir(dirname(this.root));
    ensurePrivateDir(this.root);
    const work = await mkdtemp(join(this.root, `.work-${process.pid}-`));
    this.work = work;
    try {
      if (!this.bundled && !(await this.engineIntact())) await this.installEngine(job, work);
      const path = this.modelPath(model);
      job.report({ completed: 0, phase: 'verifying' });
      if (!(await verifyArtifact(path, model.artifact))) {
        const ready = join(work, 'model.gguf');
        await (this.options.download ?? downloadVerified)(model.artifact, ready, HOSTS, job);
        await rename(ready, path);
      }
      job.signal.throwIfAborted();
      return model.name;
    } finally {
      this.work = undefined;
      await rm(work, { recursive: true, force: true });
    }
  }

  async remove(id: unknown) {
    const model = this.find(id);
    if (this.busy) throw new LumenError('voice_busy', 409);
    await this.unload();
    await rm(this.modelPath(model), { force: true });
    await rm(this.pacePath(model), { force: true });
    // The engine is only useful with a model, so it goes with the last one.
    if (!this.bundled && !this.models.some((item) => existsSync(this.modelPath(item)))) await rm(this.engineFolder, { recursive: true, force: true });
  }

  private async engineIntact() {
    // In Lumen's own app its signature covers a bundled engine, and signing it changed its bytes.
    // Tuturuuu carries the files as they were published, so there they are compared as well.
    if (this.bundled && !this.allow) return true;
    for (const [name, file] of Object.entries(this.engine.files)) {
      if (!(await verifyArtifact(join(this.engineFolder, name), file))) return false;
    }
    return true;
  }

  private async installEngine(job: JobContext, work: string) {
    const archive = join(work, 'engine.tar.gz');
    const quiet: JobContext = { signal: job.signal, report: ({ completed }) => job.report({ completed, phase: 'preparing' }) };
    await (this.options.download ?? downloadVerified)(this.engine.artifact, archive, HOSTS, quiet);
    job.report({ completed: 0, phase: 'verifying' });
    const files = join(work, 'files');
    await mkdir(files);
    const names = Object.keys(this.engine.files);
    const tar = Bun.spawn(['/usr/bin/tar', '-xzf', archive, '-C', files, '--strip-components', '1', ...names.map((name) => `${this.engine.folder}/${name}`)],
      { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', signal: job.signal });
    const code = await tar.exited;
    job.signal.throwIfAborted();
    if (code !== 0) throw new LumenError('download_integrity', 502);
    for (const name of names) {
      if (!(await verifyArtifact(join(files, name), this.engine.files[name]!))) throw new LumenError('download_integrity', 502);
      await chmod(join(files, name), 0o500);
    }
    await this.unload();
    await rm(this.engineFolder, { recursive: true, force: true });
    await rename(files, this.engineFolder);
  }

  /**
   * Audio is 16 kHz mono 16-bit samples. It goes to the worker through a pipe, never a
   * file. Whatever fails here fails here: nothing in this class can reach a cloud model.
   * One at a time: the others wait for their turn.
   */
  async transcribe(id: unknown, audio: Uint8Array, options: Omit<SpeechRequest, 'bytes'>, signal?: AbortSignal) {
    if (!this.supported) throw new LumenError('voice_local_unsupported', 409);
    const model = this.find(id);
    const before = this.line;
    let done!: () => void;
    this.line = new Promise((resolve) => { done = resolve; });
    await before;
    if (signal?.aborted) { done(); throw new LumenError('cancelled', 499); }
    this.busy = true;
    clearTimeout(this.idle);
    // The engine cannot be interrupted, so leaving ends its process.
    const cancel = () => void this.unload();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const worker = await this.load(model, signal);
      const { child } = worker;
      if (signal?.aborted) throw new LumenError('cancelled', 499);
      const started = performance.now();
      child.stdin.write(`${JSON.stringify({ bytes: audio.length, ...options } satisfies SpeechRequest)}\n`);
      child.stdin.write(audio);
      await child.stdin.flush();
      const reply = await worker.next(RUN_MS);
      if (!('text' in reply)) throw new LumenError('voice_local_failed', 502);
      if (!reply.text) throw new LumenError('voice_no_speech', 422);
      this.keepPace(model, audio.length, performance.now() - started);
      return reply.text;
    } catch (error) {
      if (!(error instanceof LumenError && error.code === 'voice_no_speech')) await this.unload();
      if (signal?.aborted) throw new LumenError('cancelled', 499);
      throw error instanceof LumenError ? error : new LumenError('voice_local_failed', 502);
    } finally {
      signal?.removeEventListener('abort', cancel);
      this.busy = false;
      done();
      if (this.worker) {
        this.idle = setTimeout(() => void this.unload(), this.options.idleMs ?? 2 * 60_000);
        this.idle.unref?.();
      }
    }
  }

  private async load(model: SpeechModel, signal?: AbortSignal) {
    if (this.worker?.model === model.id && this.worker.child.exitCode === null) return this.worker;
    await this.unload();
    if (!this.downloaded(model)) throw new LumenError('voice_local_missing', 409);
    const [engine, weights] = await Promise.all([this.engineIntact(), verifyArtifact(this.modelPath(model), model.artifact)]);
    if (!engine || !weights) throw new LumenError('voice_local_damaged', 409);
    if (signal?.aborted) throw new LumenError('cancelled', 499);
    const command = (this.options.command ?? workerCommand)(this.engineFolder, this.engine.library, this.modelPath(model));
    // No keys, no settings: only what a process needs to start.
    const child = Bun.spawn(this.allow ? [...command, ASKS] : command, {
      cwd: this.root, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: { PATH: '/usr/bin:/bin', TMPDIR: process.env.TMPDIR ?? '/tmp' },
    });
    const lines = replies(child.stdout);
    const next = async (timeout: number) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new LumenError('voice_local_failed', 504)), timeout); });
        const { value } = await Promise.race([lines.next(), late]);
        if (!value) throw new LumenError('voice_local_failed', 502);
        return value;
      } finally {
        clearTimeout(timer);
      }
    };
    this.worker = { model: model.id, child, next };
    if (this.allow) {
      // It says so itself: before that it can still be the program that shuts it off from the network.
      if (!('started' in await next(LOAD_MS))) throw new LumenError('voice_local_failed', 502);
      // Asked about a program that is gone, the app would take it for an attack.
      if (signal?.aborted || this.worker?.child !== child) throw new LumenError('cancelled', 499);
      if (child.exitCode !== null || child.signalCode !== null) throw new LumenError('voice_local_failed', 502);
      this.look = this.allow(child.pid);
      try {
        await this.look;
      } finally {
        this.look = undefined;
      }
      if (signal?.aborted) throw new LumenError('cancelled', 499);
      child.stdin.write(`${OPEN}\n`);
      await child.stdin.flush();
    }
    if (!('ready' in await next(LOAD_MS))) throw new LumenError('voice_local_failed', 502);
    return this.worker;
  }

  private async unload() {
    clearTimeout(this.idle);
    const child = this.worker?.child;
    this.worker = undefined;
    await this.look?.catch(() => {});
    if (!child || child.exitCode !== null) return;
    child.kill('SIGKILL');
    await child.exited;
  }

  close() {
    this.jobs.close();
    void this.unload();
    // Lumen may end before the stopped download could clean up after itself.
    if (this.work) {
      try {
        rmSync(this.work, { recursive: true, force: true });
      } catch {
        // The next start removes it.
      }
    }
  }
}

async function* replies(stream: ReadableStream<Uint8Array>): AsyncGenerator<SpeechReply, undefined> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of stream) {
    text += decoder.decode(chunk, { stream: true });
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      yield JSON.parse(text.slice(0, end)) as SpeechReply;
      text = text.slice(end + 1);
    }
  }
  return undefined;
}

/** The samples of a 16 kHz mono 16-bit WAV, the only kind the page sends. */
export function wavSamples(file: Uint8Array): Uint8Array {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const tag = (at: number) => String.fromCharCode(...file.subarray(at, at + 4));
  const refused = () => new LumenError('voice_audio_type', 400);
  if (file.length < 46 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data' || view.getUint32(16, true) !== 16) throw refused();
  const plain = view.getUint16(20, true) === 1 && view.getUint16(22, true) === 1 && view.getUint32(24, true) === 16_000 && view.getUint16(34, true) === 16;
  const bytes = view.getUint32(40, true);
  if (!plain || bytes % 2 || bytes !== file.length - 44) throw refused();
  return file.subarray(44);
}
