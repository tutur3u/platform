import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { isOffline, refuseOffline } from '../net/offline';
import { ensurePrivateDir } from '../paths';
import { MacLMStudio, type Run } from './mac-lm-studio';
import { downloadVerified } from './download';
import type { JobContext } from './jobs';
import { commandOutput, LmsCommand } from './lms-command';
import { runtimeArtifact, type RuntimeId } from './runtime-artifacts';

const HOSTS = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'installers.lmstudio.ai']);
const APP_NAMES = { ollama: 'Ollama.app', lmstudio: 'LM Studio.app' };

interface MacOptions {
  home: string;
  applications: string;
  run: Run;
  download: typeof downloadVerified;
}

/** Another app looks for its own updates once it is open, and Lumen cannot keep it from that. */
export function refuseApp() { if (isOffline()) throw new LumenError('offline_app', 409); }

export class RuntimeSetup {
  private readonly directory: string;
  private readonly macStudio?: MacLMStudio;
  private ollama?: ReturnType<typeof Bun.spawn>;

  constructor(home: string, private readonly mac?: MacOptions) {
    this.directory = join(home, 'runtimes');
    if (process.platform === 'darwin') {
      this.macStudio = new MacLMStudio(this.directory, mac?.home ?? homedir(), mac?.run ?? run, mac?.applications);
    }
  }

  private target(id: RuntimeId) {
    const artifact = runtimeArtifact(id);
    return artifact && join(this.directory, `${id}-${artifact.version}`);
  }

  private executable(id: RuntimeId) {
    const target = this.target(id);
    // On macOS the download is an app, which the system opens as itself. No program from the data folder is started there.
    if (id === 'ollama') return Bun.which('ollama') ?? (process.platform !== 'darwin' && target ? join(target, 'bin', 'ollama') : undefined);
    return Bun.which('lms') ?? join(homedir(), '.lmstudio', 'bin', process.platform === 'win32' ? 'lms.exe' : 'lms');
  }

  private launchPath(id: RuntimeId) {
    const target = this.target(id);
    const executable = this.executable(id);
    if (process.platform === 'darwin') {
      const places = [target, join(this.mac?.home ?? homedir(), 'Applications'), this.mac?.applications ?? '/Applications'];
      const app = places.flatMap((root) => root ? [join(root, APP_NAMES[id])] : []).find(existsSync);
      if (app) return app;
    }
    if (process.platform === 'linux' && id === 'lmstudio' && target) {
      const image = join(target, 'LM Studio.AppImage');
      if (existsSync(image)) return image;
    }
    if (process.platform === 'win32') {
      const root = process.env.LOCALAPPDATA;
      if (root) {
        const app = id === 'ollama' ? join(root, 'Programs', 'Ollama', 'ollama app.exe') : join(root, 'Programs', 'LM Studio', 'LM Studio.exe');
        if (existsSync(app)) return app;
      }
    }
    return executable && existsSync(executable) ? executable : undefined;
  }

  describe(id: RuntimeId) {
    const artifact = runtimeArtifact(id);
    const installer = { installerBytes: artifact?.bytes, installerVersion: artifact?.version };
    if (id === 'lmstudio' && this.macStudio) {
      const macLocation = this.macStudio.location();
      return { installed: macLocation === 'system', macLocation, ...installer };
    }
    return { installed: Boolean(this.launchPath(id)), ...installer };
  }

  async install(id: RuntimeId, job: JobContext, port?: string) {
    refuseOffline();
    const artifact = runtimeArtifact(id);
    const target = this.target(id);
    if (!artifact || !target) throw new LumenError('local_install_unsupported', 409);
    if (id === 'lmstudio' && this.macStudio) {
      await this.macStudio.install(async (destination) => {
        const scratch = await mkdtemp(join(tmpdir(), 'lumen-lmstudio-'));
        try {
          const installer = join(scratch, 'installer.dmg');
          await (this.mac?.download ?? downloadVerified)(artifact, installer, HOSTS, job);
          job.signal.throwIfAborted();
          await installMac(installer, scratch, destination, id, job.signal, this.mac?.run);
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }, job.signal);
      await this.macStudio.start(job.signal, port);
      return;
    }
    ensurePrivateDir(this.directory);
    const scratch = await mkdtemp(join(this.directory, '.install-'));
    const installer = join(scratch, `installer.${artifact.kind}`);
    try {
      await downloadVerified(artifact, installer, HOSTS, job);
      job.signal.throwIfAborted();
      if (artifact.kind === 'exe') {
        const code = await run([installer, ...(id === 'lmstudio' ? ['/currentuser'] : [])], job.signal);
        if (code === 1223 || code === 2) throw new LumenError('local_install_cancelled', 409);
        if (code !== 0) throw new LumenError('local_install_failed', 502);
        return;
      }
      if (!existsSync(target)) {
        const staged = join(scratch, 'application');
        await mkdir(staged);
        if (artifact.kind === 'dmg') {
          await installMac(installer, scratch, join(staged, APP_NAMES[id]), id, job.signal);
        } else if (artifact.kind === 'tar.zst') {
          await checked(['tar', '--zstd', '-xf', installer, '-C', staged], job.signal);
        } else {
          const app = join(staged, 'LM Studio.AppImage');
          await rename(installer, app);
          await chmod(app, 0o700);
        }
        job.signal.throwIfAborted();
        await rename(staged, target);
      }
      await this.start(id, job.signal, port);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async start(id: RuntimeId, signal: AbortSignal, port?: string) {
    if (id === 'lmstudio') refuseApp();
    if (id === 'lmstudio' && this.macStudio) return this.macStudio.start(signal, port);
    const launch = this.launchPath(id);
    if (!launch) throw new LumenError('local_runtime_missing', 409);
    const executable = this.executable(id);
    if (id === 'ollama' && executable && existsSync(executable)) {
      if (this.ollama?.exitCode === null) return;
      const child = Bun.spawn([executable, 'serve'], {
        stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',
        env: { ...process.env, OLLAMA_HOST: `127.0.0.1:${port || '11434'}`, OLLAMA_NO_CLOUD: '1' },
      });
      this.ollama = child;
      const exit = await Promise.race([child.exited, Bun.sleep(700).then(() => null)]);
      if (signal.aborted && child.exitCode === null) child.kill();
      signal.throwIfAborted();
      if (exit !== null) throw new LumenError('local_start_failed', 502);
      return;
    }
    refuseApp();
    if (launch.endsWith('.app')) {
      await checked(['/usr/bin/open', '-g', launch], signal, 'local_start_failed', this.mac?.run);
    } else if (executable !== launch) {
      const command = launch.endsWith('.AppImage') && !existsSync('/dev/fuse') ? [launch, '--appimage-extract-and-run'] : [launch];
      const child = Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
      child.unref();
      const exit = await Promise.race([child.exited, Bun.sleep(700).then(() => null)]);
      if (exit !== null && exit !== 0) throw new LumenError('local_start_failed', 502);
    }
    if (id === 'lmstudio') {
      const waitUntil = Date.now() + 4_000;
      do {
        signal.throwIfAborted();
        const cli = executable && existsSync(executable) ? executable : undefined;
        if (cli && await run([cli, 'server', 'start', '--bind', '127.0.0.1', '--port', port || '1234'],
          AbortSignal.any([signal, AbortSignal.timeout(10_000)])).catch(() => -1) === 0) return;
        await Bun.sleep(350);
      } while (Date.now() < waitUntil);
      signal.throwIfAborted();
    }
  }

  /** Whether there is an app to open, not only a program without a window. */
  canOpen(id: RuntimeId) {
    if (id === 'lmstudio' && this.macStudio) return this.macStudio.location() === 'system';
    const launch = this.launchPath(id);
    return launch !== undefined && launch !== this.executable(id);
  }

  /** Brings the engine's own app to the front. */
  async open(id: RuntimeId, signal: AbortSignal) {
    refuseApp();
    if (id === 'lmstudio' && this.macStudio) return this.macStudio.open(signal, true);
    const launch = this.canOpen(id) ? this.launchPath(id) : undefined;
    if (!launch) throw new LumenError('local_runtime_missing', 409);
    if (launch.endsWith('.app')) return checked(['/usr/bin/open', launch], signal, 'local_start_failed');
    const command = launch.endsWith('.AppImage') && !existsSync('/dev/fuse') ? [launch, '--appimage-extract-and-run'] : [launch];
    Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).unref();
  }

  /** The app's version, where the system can tell. */
  async appVersion(id: RuntimeId, signal: AbortSignal) {
    const plist = id === 'lmstudio' ? this.macStudio?.plist() : undefined;
    if (!plist) return;
    const { code, text } = await commandOutput(['/usr/bin/plutil', '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist], signal);
    return code === 0 ? /^\d[\w.+-]{0,39}$/.exec(text.trim())?.[0] : undefined;
  }

  /** LM Studio's command line, for load settings its server does not take. */
  lmStudioCommand(): LmsCommand {
    const studio = this.macStudio;
    return new LmsCommand(() => {
      if (studio) return studio.command();
      const path = this.executable('lmstudio');
      return path && existsSync(path) ? path : undefined;
    }, async (path, signal) => studio ? studio.signed(path, signal) : true);
  }

  close() {
    if (this.ollama?.exitCode === null) this.ollama.kill();
  }
}

async function run(args: string[], signal: AbortSignal) {
  signal.throwIfAborted();
  const child = Bun.spawn(args, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
  const cancel = () => { if (child.exitCode === null) child.kill(); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const code = await child.exited;
    signal.throwIfAborted();
    return code;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function checked(args: string[], signal: AbortSignal, error = 'local_install_failed', execute: Run = run) {
  if ((await execute(args, signal)) !== 0) throw new LumenError(error, 502);
}

async function installMac(installer: string, scratch: string, staged: string, id: RuntimeId, signal: AbortSignal, execute: Run = run) {
  const command = async (args: string[], error = 'local_install_failed') => {
    signal.throwIfAborted();
    if (await execute(args, signal)) throw new LumenError(error, 502);
  };
  const mount = join(scratch, 'disk');
  await mkdir(mount);
  try {
    await command(['/usr/bin/hdiutil', 'attach', installer, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount]);
    const app = join(mount, APP_NAMES[id]);
    await command(['/usr/sbin/spctl', '--assess', '--type', 'execute', app], 'download_integrity');
    await command(['/usr/bin/ditto', app, staged]);
  } finally {
    await execute(['/usr/bin/hdiutil', 'detach', mount], AbortSignal.timeout(20_000)).catch(() => {});
  }
}
