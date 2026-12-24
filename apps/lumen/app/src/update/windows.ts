import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withUpgradeLock } from '../cli-instance';
import { LumenError } from '../errors';
import type { Fetch } from '../net/pinned-fetch';
import { checksum, download, fromSources, MAX_BINARY, progress, type Source, SourceFault } from './source';

const ASSET_NAME = 'lumen-windows-x64.exe';
const STALE_BACKUP = /^\.lumen-old-\d+-[0-9a-f]{8}\.exe\.old$/;
const RETRYABLE_LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
const SWAP_RETRY_DELAYS_MS = [100, 200, 400, 800];

export interface ProbeResult {
  success: boolean;
  stdout: string;
}

export interface WindowsUpdateRuntime {
  executable: string;
  platform: string;
  arch: string;
  request: Fetch;
  /** Release key, only replaced in tests. */
  key?: string;
  /** Tells the person how the download goes. */
  say?: (text: string) => void;
  /** Only replaced in tests, for shorter waits. */
  sources?: readonly [Source, Source];
  probe?: (candidate: string, directory: string) => ProbeResult;
  rename?: (from: string, to: string) => void;
  remove?: (path: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

const changed = () => new LumenError(
  'update_changed',
  409,
  'The installed file differs from this Lumen release. It was left in place.'
);

function assertWindowsPlatform({ platform, arch }: Pick<WindowsUpdateRuntime, 'platform' | 'arch'>) {
  if (platform === 'win32' && arch === 'x64') return ASSET_NAME;
  throw new LumenError('update_platform', 400, 'No standalone Lumen release for this platform.');
}

function errorCodeOf(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return undefined;
}

async function verifyFileSha256(path: string, expectedBytes: number, expectedDigest: string): Promise<boolean> {
  const file = Bun.file(path);
  if (!(await file.exists()) || file.size !== expectedBytes) return false;
  const hash = createHash('sha256');
  for await (const chunk of file.stream()) hash.update(chunk);
  return hash.digest('hex') === expectedDigest;
}

function defaultProbe(candidate: string, directory: string): ProbeResult {
  const env: Record<string, string> = {
    USERPROFILE: directory,
    LOCALAPPDATA: directory,
    TEMP: directory,
    TMP: directory,
    LUMEN_HOME: join(directory, '.lumen'),
  };
  if (process.platform === 'win32') {
    env.SystemRoot = process.env.SystemRoot || 'C:\\Windows';
    env.WINDIR = process.env.WINDIR || env.SystemRoot;
  } else {
    env.HOME = directory;
    env.PATH = '/usr/bin:/bin';
  }
  const result = Bun.spawnSync([candidate, '--version'], {
    cwd: directory,
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'ignore',
    timeout: 15_000,
    windowsHide: true,
  });
  return { success: result.success, stdout: result.stdout.toString() };
}

async function stage(
  request: Fetch,
  source: Source,
  version: string,
  name: string,
  directory: string,
  probe: (candidate: string, directory: string) => ProbeResult,
  key?: string,
  say?: (text: string) => void
) {
  const digest = await checksum(request, source, version, name, { key });
  const candidate = join(directory, 'lumen.exe');
  const file = await open(candidate, 'wx', 0o600);
  let bytes: number;
  try {
    const count = progress(say, source, version);
    bytes = await download(request, source, `${source.files(version)}${name}`, MAX_BINARY, async (chunk) => {
      let written = 0;
      while (written < chunk.length) {
        const { bytesWritten } = await file.write(chunk, written, chunk.length - written);
        if (!bytesWritten) throw new LumenError('update_write', 500, 'Could not write the new executable.');
        written += bytesWritten;
      }
      count(chunk);
    });
    await file.sync();
  } finally {
    await file.close();
  }
  if (!(await verifyFileSha256(candidate, bytes, digest))) {
    throw new SourceFault(new LumenError('update_checksum', 502, 'Lumen download failed SHA-256 verification.'));
  }
  // Even a checksummed release may package the wrong version or architecture.
  const probed = probe(candidate, directory);
  if (!probed.success || probed.stdout.trim() !== version) {
    throw new SourceFault(new LumenError('update_probe', 502, 'The downloaded Lumen failed its version check.'));
  }
  return candidate;
}

function cleanupStaleBackups(directory: string, remove: (path: string) => void) {
  let entries: string[];
  try {
    entries = readdirSync(directory);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!STALE_BACKUP.test(entry)) continue;
    const fullPath = join(directory, entry);
    try {
      if (!lstatSync(fullPath).isFile()) continue;
      remove(fullPath);
    } catch {
      // A previous Lumen process may still hold its image open; leave it for the next update.
    }
  }
}

async function renameWithRetry(
  from: string,
  to: string,
  rename: (from: string, to: string) => void,
  sleep: (ms: number) => Promise<void>
) {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      const code = errorCodeOf(error);
      const delay = SWAP_RETRY_DELAYS_MS[attempt];
      if (!code || !RETRYABLE_LOCK_CODES.has(code) || delay === undefined) {
        throw error;
      }
      await sleep(delay);
    }
  }
}

export async function updateWindowsFromRelease(
  current: string,
  args: string[],
  runtime: WindowsUpdateRuntime
): Promise<string> {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new LumenError('usage', 400, 'Usage: lumen update [--check]');
  }
  const name = assertWindowsPlatform(runtime);
  const { request, executable } = runtime;
  const probe = runtime.probe ?? defaultProbe;
  const rename = runtime.rename ?? renameSync;
  const remove = runtime.remove ?? ((path: string) => rmSync(path, { force: true }));
  const sleep = runtime.sleep ?? Bun.sleep;

  return fromSources(request, current, async (source, next) => {
    if (args.length) return `Lumen ${next} is available. Run lumen update to install it.`;

    // Serialize the identity check and rename-aside swap. A process launched before
    // another updater finished must never replace a newer binary using its old VERSION.
    return withUpgradeLock(`${executable}.update.lock`, async () => {
      const binDir = dirname(executable);
      cleanupStaleBackups(binDir, remove);

      const installed = lstatSync(executable, { bigint: true });
      if (
        !installed.isFile() ||
        installed.nlink !== 1n ||
        installed.size > BigInt(MAX_BINARY)
      ) {
        throw changed();
      }
      if (!(await verifyFileSha256(executable, Number(installed.size), await checksum(request, source, current, name)))) {
        throw new SourceFault(changed());
      }

      const directory = mkdtempSync(join(binDir, '.lumen-update-'));
      try {
        const candidate = await stage(request, source, next, name, directory, probe, runtime.key, runtime.say);
        const before = lstatSync(executable, { bigint: true });
        if (
          !before.isFile() ||
          before.dev !== installed.dev ||
          before.ino !== installed.ino ||
          before.size !== installed.size ||
          before.ctimeNs !== installed.ctimeNs ||
          before.mtimeNs !== installed.mtimeNs
        ) {
          throw changed();
        }

        // On Windows, a running .exe cannot be overwritten or deleted, but NTFS allows
        // renaming it aside on the same volume so the verified candidate can take its place.
        const backup = join(binDir, `.lumen-old-${process.pid}-${randomBytes(4).toString('hex')}.exe.old`);
        try {
          await renameWithRetry(executable, backup, rename, sleep);
        } catch {
          throw new LumenError(
            'update_locked',
            409,
            'Could not replace lumen.exe because another program is holding it exclusively. Close Lumen and try lumen update again.'
          );
        }

        try {
          await renameWithRetry(candidate, executable, rename, sleep);
        } catch {
          let restored = false;
          try {
            await renameWithRetry(backup, executable, rename, sleep);
            restored = true;
          } catch {
            restored = false;
          }
          throw new LumenError(
            'update_swap',
            500,
            restored
              ? 'Could not place the new Lumen executable. The previous version was restored.'
              : `Could not place the new Lumen executable and rollback failed. Previous executable is at ${backup}.`
          );
        }

        try {
          remove(backup);
        } catch {
          // Expected on Windows while the running process still maps the old image.
          // The next update removes stale .lumen-old-*.exe.old files automatically.
        }

        return `Updated Lumen from ${current} to ${next}. Restart Lumen to use the new version.`;
      } finally {
        try {
          rmSync(directory, { recursive: true, force: true });
        } catch {
          // Ignore transient Windows antivirus handles on the empty staging folder.
        }
      }
    }, true);
  }, runtime.sources);
}

export async function windowsUpdate(current: string, args: string[]): Promise<void> {
  try {
    console.log(
      await updateWindowsFromRelease(current, args, {
        executable: process.execPath,
        platform: process.platform,
        arch: process.arch,
        request: fetch,
        say: console.error,
      })
    );
  } catch (error) {
    if (error instanceof LumenError) throw error;
    throw new LumenError(
      'update_failed',
      500,
      'Could not update Lumen. Check your network and installation permissions.'
    );
  }
}
