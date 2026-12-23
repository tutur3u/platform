import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withUpgradeLock } from '../cli-instance';
import { LumenError } from '../errors';
import { type Fetch, secureInit } from '../net/pinned-fetch';
import { signedRelease } from '../release-key';

const RELEASES = 'https://github.com/tutur3u/platform/releases/';
const CDN = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const ASSET_NAME = 'lumen-windows-x64.exe';
const MAX_METADATA = 64 * 1024;
const MAX_BINARY = 512 * 1024 * 1024;
const VERSION = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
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
  probe?: (candidate: string, directory: string) => ProbeResult;
  rename?: (from: string, to: string) => void;
  remove?: (path: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

const invalidRelease = () => new LumenError('update_release', 502, 'Invalid Lumen release metadata.');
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

// GitHub redirects to short-lived signed asset URLs. Never log these URLs or
// forward credentials, and check every redirect before making the next request.
async function download(request: Fetch, path: string, limit: number, write: (chunk: Uint8Array) => Promise<void>) {
  const signal = AbortSignal.timeout(limit === MAX_BINARY ? 300_000 : 30_000);
  let url = new URL(RELEASES + path);
  for (let hop = 0; hop <= 5; hop++) {
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !(url.href.startsWith(RELEASES) || CDN.has(url.hostname))
    ) {
      break;
    }
    const response = await request(url, { ...secureInit({ signal }), redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) break;
      url = new URL(location, url);
      continue;
    }
    if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      break;
    }
    let bytes = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > limit) throw invalidRelease();
        await write(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (bytes > 0) return bytes;
    break;
  }
  throw new LumenError('update_download', 502, 'Could not download the Lumen release.');
}

async function metadata(request: Fetch, path: string) {
  const chunks: Uint8Array[] = [];
  await download(request, path, MAX_METADATA, async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

/** The digest of one release file. A version about to be installed must also carry the release signature. */
async function checksum(request: Fetch, version: string, name: string, install?: { key?: string }) {
  const sums = await metadata(request, `download/lumen-v${version}/SHA256SUMS`);
  if (install) {
    const signature = await metadata(request, `download/lumen-v${version}/SHA256SUMS.sig`);
    if (!signedRelease(version, `${sums}\n`, signature, install.key)) {
      throw new LumenError('update_signature', 502, 'This Lumen release is not signed by its publisher. Nothing was changed.');
    }
  }
  const matches = sums.split(/\r?\n/).filter((line) => line.split(/\s+/)[1] === name);
  const first = matches[0];
  const digest = first?.split('  ')[0];
  if (matches.length !== 1 || !first || !digest || !/^[0-9a-f]{64}$/.test(digest) || first !== `${digest}  ${name}`) {
    throw invalidRelease();
  }
  return digest;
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
  version: string,
  name: string,
  directory: string,
  probe: (candidate: string, directory: string) => ProbeResult,
  key?: string
) {
  const digest = await checksum(request, version, name, { key });
  const candidate = join(directory, 'lumen.exe');
  const file = await open(candidate, 'wx', 0o600);
  let bytes: number;
  try {
    bytes = await download(request, `download/lumen-v${version}/${name}`, MAX_BINARY, async (chunk) => {
      let written = 0;
      while (written < chunk.length) {
        const { bytesWritten } = await file.write(chunk, written, chunk.length - written);
        if (!bytesWritten) throw new LumenError('update_write', 500, 'Could not write the new executable.');
        written += bytesWritten;
      }
    });
    await file.sync();
  } finally {
    await file.close();
  }
  if (!(await verifyFileSha256(candidate, bytes, digest))) {
    throw new LumenError('update_checksum', 502, 'Lumen download failed SHA-256 verification.');
  }
  // Even a checksummed release may package the wrong version or architecture.
  const probed = probe(candidate, directory);
  if (!probed.success || probed.stdout.trim() !== version) {
    throw new LumenError('update_probe', 502, 'The downloaded Lumen failed its version check.');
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

  const next = await metadata(request, 'download/lumen-latest/VERSION');
  if (!VERSION.test(current) || !VERSION.test(next)) throw invalidRelease();
  if (next === current) return `Lumen ${current} is up to date.`;

  const previousParts = current.split('.').map(Number);
  const nextParts = next.split('.').map(Number);
  let delta = 0;
  for (let i = 0; i < 3; i++) {
    const diff = (nextParts[i] ?? 0) - (previousParts[i] ?? 0);
    if (diff !== 0) {
      delta = diff;
      break;
    }
  }
  if (delta < 0) {
    throw new LumenError('update_downgrade', 409, `Refusing to downgrade Lumen from ${current} to ${next}.`);
  }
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
      installed.size > BigInt(MAX_BINARY) ||
      !(await verifyFileSha256(executable, Number(installed.size), await checksum(request, current, name)))
    ) {
      throw changed();
    }

    const directory = mkdtempSync(join(binDir, '.lumen-update-'));
    try {
      const candidate = await stage(request, next, name, directory, probe, runtime.key);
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
}

export async function windowsUpdate(current: string, args: string[]): Promise<void> {
  try {
    console.log(
      await updateWindowsFromRelease(current, args, {
        executable: process.execPath,
        platform: process.platform,
        arch: process.arch,
        request: fetch,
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
