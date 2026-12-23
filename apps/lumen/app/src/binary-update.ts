import { chmodSync, lstatSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withUpgradeLock } from './cli-instance';
import { LumenError } from './errors';
import { verifyArtifact } from './local-ai/download';
import { type Fetch, secureInit } from './net/pinned-fetch';
import { signedRelease } from './release-key';

const RELEASES = 'https://github.com/tutur3u/platform/releases/';
const CDN = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const MAX_BINARY = 512 * 1024 * 1024;
const VERSION = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;

interface Runtime {
  executable: string;
  platform: string;
  arch: string;
  translated?: boolean;
  request: Fetch;
  /** Release key, only replaced in tests. */
  key?: string;
}

const invalidRelease = () => new LumenError('update_release', 502, 'Invalid Lumen release metadata.');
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

// GitHub redirects to short-lived signed asset URLs. Never log these URLs or
// forward credentials, and check every redirect before making the next request.
async function download(request: Fetch, path: string, limit: number, write: (chunk: Uint8Array) => Promise<void>) {
  const signal = AbortSignal.timeout(limit === MAX_BINARY ? 300_000 : 30_000);
  let url = new URL(RELEASES + path);
  for (let hop = 0; hop <= 5; hop++) {
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(url.href.startsWith(RELEASES) || CDN.has(url.hostname))) break;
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
  await download(request, path, 64 * 1024, async chunk => { chunks.push(chunk); });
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
  const matches = sums.split(/\r?\n/).filter(line => line.split(/\s+/)[1] === name);
  const digest = matches[0]?.split('  ')[0];
  if (matches.length !== 1 || !digest || !/^[0-9a-f]{64}$/.test(digest) ||
    matches[0] !== `${digest}  ${name}`) throw invalidRelease();
  return digest;
}

async function stage(request: Fetch, version: string, name: string, directory: string, key?: string) {
  const digest = await checksum(request, version, name, { key });
  const candidate = join(directory, 'lumen');
  const file = await open(candidate, 'wx', 0o600);
  let bytes: number;
  try {
    bytes = await download(request, `download/lumen-v${version}/${name}`, MAX_BINARY, async chunk => {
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
  if (!await verifyArtifact(candidate, { digest, bytes })) {
    throw new LumenError('update_checksum', 502, 'Lumen download failed SHA-256 verification.');
  }
  // Even a checksummed release may package the wrong version or architecture.
  chmodSync(candidate, 0o700);
  const probe = Bun.spawnSync([candidate, '--version'], {
    cwd: directory, env: { HOME: directory, PATH: '/usr/bin:/bin' },
    stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 15_000,
  });
  if (!probe.success || probe.stdout.toString().trim() !== version) {
    throw new LumenError('update_probe', 502, 'The downloaded Lumen failed its version check.');
  }
  return candidate;
}

export async function updateFromRelease(current: string, args: string[], runtime: Runtime): Promise<string> {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new LumenError('usage', 400, 'Usage: lumen update [--check]');
  }
  const { request, executable } = runtime;
  const { installedName, target } = binaryNames(runtime);
  const next = await metadata(request, 'download/lumen-latest/VERSION');
  if (!VERSION.test(current) || !VERSION.test(next)) throw invalidRelease();
  if (next === current) return `Lumen ${current} is up to date.`;
  const previous = current.split('.').map(Number);
  const delta = next.split('.').map((part, i) => Number(part) - previous[i]!).find(value => value !== 0);
  if (!delta || delta < 0) {
    throw new LumenError('update_downgrade', 409, `Refusing to downgrade Lumen from ${current} to ${next}.`);
  }
  if (args.length) return `Lumen ${next} is available. Run lumen update to install it.`;

  // Serialize the identity check and swap. A process launched before a second
  // updater finished must never replace a newer binary using its old VERSION.
  return withUpgradeLock(`${executable}.update.lock`, async () => {
    const installed = lstatSync(executable, { bigint: true });
    if (!installed.isFile() || installed.nlink !== 1n || installed.size > MAX_BINARY ||
      !await verifyArtifact(executable, { bytes: Number(installed.size), digest: await checksum(request, current, installedName) })) {
      throw changed();
    }
    const directory = mkdtempSync(join(dirname(executable), '.lumen-update-'));
    try {
      const candidate = await stage(request, next, target, directory, runtime.key);
      const before = lstatSync(executable, { bigint: true });
      if (before.dev !== installed.dev || before.ino !== installed.ino ||
        before.size !== installed.size || before.ctimeNs !== installed.ctimeNs) throw changed();
      renameSync(candidate, executable);
      return `Updated Lumen from ${current} to ${next}. Restart Lumen to use the new version.`;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, true);
}

export async function binaryUpdate(current: string, args: string[]): Promise<void> {
  try {
    const translated = process.platform === 'darwin' && process.arch === 'x64' &&
      Bun.spawnSync(['/usr/sbin/sysctl', '-in', 'sysctl.proc_translated'], {
        stdout: 'pipe', stderr: 'ignore', timeout: 3000,
      }).stdout.toString().trim() === '1';
    console.log(await updateFromRelease(current, args, {
      executable: process.execPath, platform: process.platform, arch: process.arch, translated, request: fetch,
    }));
  } catch (error) {
    if (error instanceof LumenError) throw error;
    throw new LumenError('update_failed', 500, 'Could not update Lumen. Check your network and installation permissions.');
  }
}
