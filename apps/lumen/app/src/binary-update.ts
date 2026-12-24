import { chmodSync, lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withUpgradeLock } from './cli-instance';
import { LumenError } from './errors';
import { verifyArtifact } from './local-ai/download';
import type { Fetch } from './net/pinned-fetch';
import { checksum, download, fromSources, MAX_BINARY, progress, type Source, SourceFault } from './update/source';

interface Runtime {
  executable: string;
  platform: string;
  arch: string;
  translated?: boolean;
  request: Fetch;
  /** Release key, only replaced in tests. */
  key?: string;
  /** Tells the person how the download goes. */
  say?: (text: string) => void;
  /** Only replaced in tests, for shorter waits. */
  sources?: readonly [Source, Source];
}

const changed = () => new LumenError('update_changed', 409,
  'The installed file differs from this Lumen release. It was left in place.');

function binaryNames({ platform, arch, translated }: Runtime) {
  if (platform === 'darwin' && arch === 'x64') {
    if (!translated) {
      throw new LumenError('update_platform', 400, 'Lumen requires Apple silicon on macOS. Intel Macs are unsupported.');
    }
    // Rosetta may be running a legacy Intel binary. Verify its original digest
    // before switching to the native Apple silicon release.
    return { installedName: 'lumen-darwin-x64', target: 'lumen-darwin-arm64' };
  }
  if ((platform === 'darwin' && arch === 'arm64') || (platform === 'linux' && (arch === 'arm64' || arch === 'x64'))) {
    const name = `lumen-${platform}-${arch}`;
    return { installedName: name, target: name };
  }
  throw new LumenError('update_platform', 400, 'No standalone Lumen release for this platform.');
}

async function stage(request: Fetch, source: Source, version: string, name: string, directory: string, key?: string, say?: (text: string) => void) {
  const digest = await checksum(request, source, version, name, { key });
  const candidate = join(directory, 'lumen');
  const file = await open(candidate, 'wx', 0o600);
  let bytes: number;
  try {
    const count = progress(say, source, version);
    bytes = await download(request, source, `${source.files(version)}${name}`, MAX_BINARY, async chunk => {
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
  if (!await verifyArtifact(candidate, { digest, bytes })) {
    throw new SourceFault(new LumenError('update_checksum', 502, 'Lumen download failed SHA-256 verification.'));
  }
  // Even a checksummed release may package the wrong version or architecture.
  chmodSync(candidate, 0o700);
  const probe = Bun.spawnSync([candidate, '--version'], {
    cwd: directory, env: { HOME: directory, PATH: '/usr/bin:/bin' },
    stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 15_000,
  });
  if (!probe.success || probe.stdout.toString().trim() !== version) {
    throw new SourceFault(new LumenError('update_probe', 502, 'The downloaded Lumen failed its version check.'));
  }
  return candidate;
}

export async function updateFromRelease(current: string, args: string[], runtime: Runtime): Promise<string> {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new LumenError('usage', 400, 'Usage: lumen update [--check]');
  }
  const { request, executable } = runtime;
  const { installedName, target } = binaryNames(runtime);
  return fromSources(request, current, async (source, next) => {
    if (args.length) return `Lumen ${next} is available. Run lumen update to install it.`;

    // Serialize the identity check and swap. A process launched before a second
    // updater finished must never replace a newer binary using its old VERSION.
    return withUpgradeLock(`${executable}.update.lock`, async () => {
      const installed = lstatSync(executable, { bigint: true });
      if (!installed.isFile() || installed.nlink !== 1n || installed.size > MAX_BINARY) throw changed();
      if (!await verifyArtifact(executable, { bytes: Number(installed.size), digest: await checksum(request, source, current, installedName) })) {
        throw new SourceFault(changed());
      }
      const directory = mkdtempSync(join(dirname(executable), '.lumen-update-'));
      try {
        const candidate = await stage(request, source, next, target, directory, runtime.key, runtime.say);
        const before = lstatSync(executable, { bigint: true });
        if (before.dev !== installed.dev || before.ino !== installed.ino ||
          before.size !== installed.size || before.ctimeNs !== installed.ctimeNs) throw changed();
        renameSync(candidate, executable);
        return `Updated Lumen from ${current} to ${next}. Restart Lumen to use the new version.`;
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }, true);
  }, runtime.sources);
}

export async function binaryUpdate(current: string, args: string[]): Promise<void> {
  try {
    const translated = process.platform === 'darwin' && process.arch === 'x64' &&
      Bun.spawnSync(['/usr/sbin/sysctl', '-in', 'sysctl.proc_translated'], {
        stdout: 'pipe', stderr: 'ignore', timeout: 3000,
      }).stdout.toString().trim() === '1';
    console.log(await updateFromRelease(current, args, {
      executable: process.execPath, platform: process.platform, arch: process.arch, translated, request: fetch, say: console.error,
    }));
  } catch (error) {
    if (error instanceof LumenError) throw error;
    throw new LumenError('update_failed', 500, 'Could not update Lumen. Check your network and installation permissions.');
  }
}
