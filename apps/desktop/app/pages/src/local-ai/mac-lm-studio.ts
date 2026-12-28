import { lstatSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { LumenError } from '../errors';

const APP = 'LM Studio.app';
const manual = () => new LumenError('local_lmstudio_applications', 409);
export type Run = (args: string[], signal: AbortSignal) => Promise<number>;

// codesign interprets a requirement without the leading '=' as a file path.
function signedByVendor(identifier: 'lms' | 'ai.elementlabs.lmstudio', path: string) {
  return ['/usr/bin/codesign', '--verify', '--strict', '-R',
    `=anchor apple generic and identifier "${identifier}" and certificate leaf[subject.OU] = "D65G88RHWN"`, path];
}

function cliPath(root: string, directories: readonly string[]) {
  try {
    if (!directory(root)) return;
    let path = root;
    for (const part of directories) {
      path = join(path, part);
      if (!directory(path)) return;
    }
    const cli = join(path, 'lms');
    const file = lstatSync(cli, { throwIfNoEntry: false });
    if (file?.isFile() && (file.mode & 0o111) !== 0) return { path: cli, dev: file.dev, ino: file.ino };
  } catch {
    // A missing or unreadable optional CLI still allows the server probe.
  }
}

function directory(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function bundle(path: string) {
  const contents = join(path, 'Contents');
  const binaries = join(contents, 'MacOS');
  return directory(path) && directory(contents) && directory(binaries)
    && readdirSync(binaries).some(name => {
      const file = lstatSync(join(binaries, name));
      return file.isFile() && (file.mode & 0o111) !== 0;
    })
    && lstatSync(join(contents, 'Info.plist'), { throwIfNoEntry: false })?.isFile() === true;
}

// Darwin's exclusive rename fails even if another process just created an empty
// directory or dangling symlink. A check followed by fs.rename would replace it.
export async function placeExclusive(from: string, to: string, signal: AbortSignal) {
  const { dlopen, FFIType } = await import('bun:ffi');
  const lib = dlopen('/usr/lib/libSystem.B.dylib', {
    renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  });
  try {
    signal.throwIfAborted();
    const RENAME_EXCL = 4;
    if (lib.symbols.renamex_np(Buffer.from(from + '\0'), Buffer.from(to + '\0'), RENAME_EXCL) !== 0) throw manual();
  } finally {
    lib.close();
  }
}

export class MacLMStudio {
  private readonly app: string;

  constructor(
    private readonly runtimes: string,
    private readonly home: string,
    private readonly run: Run,
    private readonly applications = '/Applications',
    private readonly place = placeExclusive,
  ) {
    this.app = join(applications, APP);
  }

  location(): 'system' | 'legacy' | 'missing' | 'conflict' {
    try {
      if (!directory(this.applications)) return 'conflict';
      if (lstatSync(this.app, { throwIfNoEntry: false })) return bundle(this.app) ? 'system' : 'conflict';
      if (directory(join(this.home, 'Applications', APP))) return 'legacy';
      if (directory(this.runtimes) && readdirSync(this.runtimes).some((name) =>
        name.startsWith('lmstudio-') && directory(join(this.runtimes, name, APP)))) return 'legacy';
      return 'missing';
    } catch {
      return 'conflict';
    }
  }

  private async verify(path: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!bundle(path)
      || await this.run(signedByVendor('ai.elementlabs.lmstudio', path), signal)
      || await this.run(['/usr/sbin/spctl', '--assess', '--type', 'execute', path], signal)) throw manual();
  }

  async install(copyVerified: (destination: string) => Promise<void>, signal: AbortSignal) {
    signal.throwIfAborted();
    const state = this.location();
    if (state === 'system') return;
    if (state === 'conflict') throw manual();
    let stage: string | undefined;
    try {
      stage = await mkdtemp(join(this.applications, '.lumen-lmstudio-'));
      const staged = join(stage, APP);
      await copyVerified(staged);
      await this.verify(staged, signal);
      signal.throwIfAborted();
      if (!directory(this.applications)) throw manual();
      await this.place(staged, this.app, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof LumenError) throw error;
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'EEXIST') throw manual();
      throw new LumenError('local_install_failed', 502);
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true });
    }
  }

  /** The command line of the installed app, or of LM Studio's own folder. */
  command() {
    if (this.location() !== 'system') return;
    return (cliPath(this.app, ['Contents', 'Resources', 'app', '.webpack']) ?? cliPath(this.home, ['.lmstudio', 'bin']))?.path;
  }

  /** The version in the app's own description. Read only. */
  plist() {
    return this.location() === 'system' ? join(this.app, 'Contents', 'Info.plist') : undefined;
  }

  async signed(path: string, signal: AbortSignal) {
    return await this.run(signedByVendor('lms', path), signal) === 0;
  }

  // A PATH entry or symlink can point into an obsolete private installation.
  // Only launch an executable from one of the two signed distribution locations.
  private async startServer(signal: AbortSignal, port: string) {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    for (const [root, parts] of [
      [this.app, ['Contents', 'Resources', 'app', '.webpack']],
      [this.home, ['.lmstudio', 'bin']],
    ] as const) {
      deadline.throwIfAborted();
      const cli = cliPath(root, parts);
      if (!cli || await this.run(signedByVendor('lms', cli.path), deadline)) continue;
      deadline.throwIfAborted();
      const args = [cli.path, 'server', 'start', '--bind', '127.0.0.1', '--port', port];
      for (let attempt = 0; attempt < 3; attempt++) {
        deadline.throwIfAborted();
        const current = cliPath(root, parts);
        if (!current || current.dev !== cli.dev || current.ino !== cli.ino) return;
        if (await this.run(args, deadline) === 0) return;
        if (attempt < 2) await Bun.sleep(350);
      }
      return;
    }
  }

  /** Opens the checked app, in front when the person asked to see it. */
  async open(signal: AbortSignal, front: boolean) {
    signal.throwIfAborted();
    if (this.location() !== 'system') throw manual();
    await this.verify(this.app, signal);
    signal.throwIfAborted();
    if (this.location() !== 'system') throw manual();
    // Its engine otherwise keeps old prompts in up to 8 GiB more memory, which its own estimate leaves out and it has
    // no setting for. An app that is already open keeps what it was started with.
    if (await this.run(['/usr/bin/open', ...(front ? [] : ['-g']), '--env', 'LLAMA_ARG_CACHE_RAM=0', this.app], signal)) throw new LumenError('local_start_failed', 502);
  }

  async start(signal: AbortSignal, port?: string) {
    await this.open(signal, false);
    // The route probes the configured server even if the optional CLI is
    // unavailable, times out, or reports an already running server.
    await this.startServer(signal, port || '1234').catch(() => signal.throwIfAborted());
    signal.throwIfAborted();
  }
}
