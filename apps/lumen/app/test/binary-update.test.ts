import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { standaloneStart } from '../src/cli-instance';
import { updateFromRelease } from '../src/binary-update';
import type { Fetch } from '../src/net/pinned-fetch';
import { releaseFile, testKey } from './release-signature';

const roots: string[] = [];
const temporary = () => {
  const root = mkdtempSync(join(tmpdir(), 'lumen test-'));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const unix = test.skipIf(process.platform === 'win32');
const base = 'https://github.com/tutur3u/platform/releases/';
/** Here our own address never answers, so these tests are about GitHub. Its own are in update-sources. */
const ours = 'https://tuturuuu.com/lumen/download/';
const missing = () => new Response(null, { status: 404 });
const binary = (version: string) => `#!/bin/sh\n[ "$1" = --version ] || exit 1\necho ${version}\n`;
const old = binary('0.4.9');
const fresh = binary('0.4.10');
const sum = (body: string, name: string) => `${createHash('sha256').update(body).digest('hex')}  ${name}\n`;

function fixture() {
  const home = temporary();
  const executable = join(home, 'lumen');
  writeFileSync(executable, old, { mode: 0o700 });
  const name = 'lumen-linux-x64';
  const latest = 'download/lumen-latest/VERSION';
  const asset = `download/lumen-v0.4.10/${name}`;
  const manifest = 'download/lumen-v0.4.10/SHA256SUMS';
  const files = new Map([
    [latest, '0.4.10\n'],
    ['download/lumen-v0.4.9/SHA256SUMS', sum(old, name)],
    [manifest, sum(old, 'lumen-darwin-arm64') + sum(fresh, name)],
    [asset, fresh],
  ]);
  const calls: string[] = [];
  const request: Fetch = async (url, init) => {
    expect(init?.redirect).toBe('manual');
    if (String(url).startsWith(ours)) return missing();
    expect(String(url).startsWith(base)).toBe(true);
    const key = String(url).slice(base.length);
    calls.push(key);
    const text = releaseFile(files, key);
    if (!text) return new Response(null, { status: 404 });
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(text.slice(0, 5)));
        controller.enqueue(Buffer.from(text.slice(5)));
        controller.close();
      },
    }));
  };
  const runtime: Parameters<typeof updateFromRelease>[2] = { executable, request, platform: 'linux', arch: 'x64', key: testKey };
  const run = (args: string[] = []) => updateFromRelease('0.4.9', args, runtime);
  return { home, executable, name, files, calls, latest, asset, manifest, runtime, run };
}

/** The text, identity and mode of one file, read through a single descriptor. */
function held(path: string) {
  const file = openSync(path, 'r');
  try {
    const { ino, mode } = fstatSync(file);
    return { ino, mode: mode & 0o777, text: readFileSync(file, 'utf8') };
  } finally {
    closeSync(file);
  }
}

unix('resolves latest once, pins both checksums and swaps only a verified executable', async () => {
  const f = fixture();
  const before = held(f.executable);
  expect(await f.run()).toContain('0.4.10');
  expect(f.calls).toEqual([f.latest, 'download/lumen-v0.4.9/SHA256SUMS', f.manifest, `${f.manifest}.sig`, f.asset]);
  const after = held(f.executable);
  expect(after).toMatchObject({ mode: 0o700, text: fresh });
  expect(after.ino).not.toBe(before.ino);
  expect(readdirSync(f.home)).toEqual(['lumen']);
  // A process started before another updater finished still has the old VERSION.
  await expect(f.run()).rejects.toThrow('update_changed');
  expect(held(f.executable).text).toBe(fresh);
});

unix('refuses a release that its publisher did not sign for this version', async () => {
  const f = fixture();
  const signature = `${f.manifest}.sig`;
  const older = releaseFile(f.files, 'download/lumen-v0.4.9/SHA256SUMS.sig')!;
  for (const value of ['bm90IGEgc2lnbmF0dXJl\n', older]) {
    f.files.set(signature, value);
    await expect(f.run()).rejects.toThrow('update_signature');
  }
  // The key inside Lumen did not make the signatures of this test.
  f.files.delete(signature);
  f.runtime.key = undefined;
  await expect(f.run()).rejects.toThrow('update_signature');
  expect(f.calls).not.toContain(f.asset);
  expect(readFileSync(f.executable, 'utf8')).toBe(old);
});

unix('check-only, equal versions, invalid arguments and downgrades never take a write lock', async () => {
  const f = fixture();
  await expect(f.run(['--force'])).rejects.toThrow('usage');
  expect(await f.run(['--check'])).toContain('0.4.10 is available');
  f.files.set(f.latest, '0.4.9');
  expect(await f.run()).toContain('up to date');
  f.files.set(f.latest, '0.3.90');
  await expect(f.run()).rejects.toThrow('update_downgrade');
  expect(f.calls).toEqual([f.latest, f.latest, f.latest]);
  expect(readFileSync(f.executable, 'utf8')).toBe(old);
  expect(readdirSync(f.home)).toEqual(['lumen']);
});

unix('rejects malformed versions and versions containing URL components', async () => {
  const f = fixture();
  for (const value of ['0.4.10/../../1', '0.4.010', '0.4.10\n0.4.11', 'v0.4.10', '0.4.10-beta']) {
    f.files.set(f.latest, value);
    await expect(f.run()).rejects.toThrow('update_release');
  }
  expect(f.calls.every(key => key === f.latest)).toBe(true);
});

unix('rejects HTTP, untrusted redirects and oversized metadata before any write', async () => {
  const f = fixture();
  for (const location of ['http://github.com/', 'https://example.org/', 'https://github.com/other/releases']) {
    let count = 0;
    f.runtime.request = async (url) => {
      if (String(url).startsWith(ours)) return missing();
      count++;
      return new Response(null, { status: 302, headers: { location } });
    };
    await expect(f.run()).rejects.toThrow('update_download');
    expect(count).toBe(1);
  }
  f.runtime.request = async () => new Response('0'.repeat(65537));
  await expect(f.run()).rejects.toThrow('update_release');
  expect(readdirSync(f.home)).toEqual(['lumen']);
});

unix('follows GitHub redirects through the release CDN', async () => {
  const f = fixture();
  const location = 'https://release-assets.githubusercontent.com/asset';
  f.runtime.request = async url => String(url) === location
    ? new Response('0.4.10\n') : new Response(null, { status: 302, headers: { location } });
  expect(await f.run(['--check'])).toContain('0.4.10 is available');
});

unix('aborts on duplicate sums, missing assets, corruption or a mismatched version probe', async () => {
  const f = fixture();
  const checksum = sum(fresh, f.name);
  f.files.set(f.manifest, checksum + checksum);
  await expect(f.run()).rejects.toThrow('update_release');
  f.files.set(f.manifest, checksum);
  f.files.delete(f.asset);
  await expect(f.run()).rejects.toThrow('update_download');
  const marker = join(f.home, 'must-not-execute');
  f.files.set(f.asset, `#!/bin/sh\ntouch "${marker}"\n`);
  await expect(f.run()).rejects.toThrow('update_checksum');
  expect(existsSync(marker)).toBe(false);
  f.files.set(f.asset, old);
  f.files.set(f.manifest, sum(old, f.name));
  await expect(f.run()).rejects.toThrow('update_probe');
  expect(readFileSync(f.executable, 'utf8')).toBe(old);
  expect(readdirSync(f.home)).toEqual(['lumen']);
});

unix('leaves a concurrent writer and its lock alone', async () => {
  const f = fixture();
  const lock = f.executable + '.update.lock';
  writeFileSync(lock, 'occupied');
  await expect(f.run()).rejects.toThrow('upgrade_busy');
  expect(readFileSync(lock, 'utf8')).toBe('occupied');
  rmSync(lock);
  const original = f.runtime.request;
  f.runtime.request = async (url, init) => {
    if (String(url) === base + f.asset) {
      writeFileSync(f.executable + '.other', 'another version');
      renameSync(f.executable + '.other', f.executable);
    }
    return original(url, init);
  };
  await expect(f.run()).rejects.toThrow('update_changed');
  expect(readFileSync(f.executable, 'utf8')).toBe('another version');
  expect(readdirSync(f.home)).toEqual(['lumen']);
});

function installFixture(platform: 'Darwin' | 'Linux', arch = platform === 'Darwin' ? 'arm64' : 'x86_64', translated = false) {
  const home = temporary();
  const native = arch === 'x86_64' && !translated ? 'x64' : 'arm64';
  const asset = `lumen-${platform.toLowerCase()}-${native}`;
  // Shell functions keep the fake network and OS probes in-process. Exercise
  // the real filesystem, digest tool, version probe and hard-link publication.
  const script = `
    sysctl() { echo ${Number(translated)}; }
    uname() { case "$1" in -s) echo ${platform};; -m) echo ${arch};; esac; }
    getconf() { echo "glibc 2.39"; }
    curl() {
      while [ "$1" != --output ]; do shift; done
      case "$3" in
        ${base}download/lumen-latest/VERSION) file=VERSION ;;
        ${base}download/lumen-v0.4.10/SHA256SUMS) file=SHA256SUMS ;;
        ${base}download/lumen-v0.4.10/${asset}) file=asset ;;
        *) return 1 ;;
      esac
      while IFS= read -r line; do printf '%s\\n' "$line"; done < "$HOME/$file" > "$2"
    }
    . "$1"
  `;
  writeFileSync(join(home, 'VERSION'), '0.4.10\n');
  writeFileSync(join(home, 'SHA256SUMS'), sum(fresh, asset));
  writeFileSync(join(home, 'asset'), fresh);
  const install = () => Bun.spawnSync(['/bin/sh', '-c', script, 'sh', join(import.meta.dir, '../release/install.sh')], {
    env: { HOME: home, PATH: home + ':/usr/bin:/bin' },
    cwd: home, stdout: 'pipe', stderr: 'pipe', timeout: 30_000,
  });
  const bin = join(home, '.local/bin');
  return { home, asset, bin, target: join(bin, 'lumen'), install };
}

for (const [platform, arch, translated] of [
  ['Darwin', 'arm64', false], ['Darwin', 'x86_64', true],
  ['Linux', 'x86_64', false], ['Linux', 'aarch64', false],
] as const) {
  unix(`installer selects the verified ${platform} ${arch} binary (translated=${translated})`, () => {
    const f = installFixture(platform, arch, translated);
    const result = f.install();
    expect(result.stderr.toString()).toBe('');
    expect(result.success).toBe(true);
    expect(result.stdout.toString()).toContain('~/.local/bin/lumen start');
    expect(readFileSync(f.target, 'utf8')).toBe(fresh);
    expect(lstatSync(f.target).mode & 0o777).toBe(0o700);
    expect(readdirSync(f.bin)).toEqual(['lumen']);
  });
}

unix('installer rejects Intel Macs before creating the installation directory', () => {
  const f = installFixture('Darwin', 'x86_64', false);
  const result = f.install();
  expect(result.success).toBe(false);
  expect(result.stderr.toString()).toContain('Intel Macs are unsupported');
  expect(existsSync(f.bin)).toBe(false);
});

unix('installer preserves existing files without execution', () => {
  const f = installFixture('Linux');
  mkdirSync(f.bin, { recursive: true });
  writeFileSync(f.target, '#!/bin/sh\ntouch "$HOME/executed"');
  expect(f.install().success).toBe(false);
  expect(existsSync(join(f.home, 'executed'))).toBe(false);
  expect(readFileSync(f.target, 'utf8')).toContain('touch');
  expect(readdirSync(f.bin)).toEqual(['lumen']);
});

unix('installer fails closed on corruption', () => {
  const f = installFixture('Linux');
  writeFileSync(join(f.home, 'asset'), old);
  expect(f.install().stderr.toString()).toContain('SHA-256 verification');
  expect(readdirSync(f.bin)).toEqual([]);
});

unix('installer rejects duplicate checksums', () => {
  const f = installFixture('Linux');
  writeFileSync(join(f.home, 'SHA256SUMS'), sum(old, f.asset).repeat(2));
  expect(f.install().stderr.toString()).toContain('duplicate');
  expect(readdirSync(f.bin)).toEqual([]);
});

unix('installer rejects incorrect versions', () => {
  const f = installFixture('Linux');
  writeFileSync(join(f.home, 'asset'), old);
  writeFileSync(join(f.home, 'SHA256SUMS'), sum(old, f.asset));
  expect(f.install().stderr.toString()).toContain('version check');
  expect(readdirSync(f.bin)).toEqual([]);
});

unix('installer preserves symlinks', () => {
  const f = installFixture('Linux');
  mkdirSync(f.bin, { recursive: true });
  symlinkSync(join(f.home, 'missing'), f.target);
  expect(f.install().success).toBe(false);
  expect(lstatSync(f.target).isSymbolicLink()).toBe(true);
});

unix('a competing installation cannot turn the target into a destination directory', () => {
  const f = installFixture('Darwin');
  // Simulate the race after the installer has checked the initial target.
  writeFileSync(join(f.home, 'ln'), `#!/bin/sh
mkdir "$HOME/.local/bin/lumen"
exec /bin/ln "$@"
`, { mode: 0o700 });
  expect(f.install().success).toBe(false);
  expect(readdirSync(f.target)).toEqual([]);
  expect(readdirSync(f.bin)).toEqual(['lumen']);
});

for (const translated of [false, true]) {
  unix(`verifies the installed architecture then updates to native Apple silicon (translated=${translated})`, async () => {
    const f = fixture();
    const name = 'lumen-darwin-arm64';
    f.files.set('download/lumen-v0.4.9/SHA256SUMS', sum(old, translated ? 'lumen-darwin-x64' : name));
    f.files.set(f.manifest, sum(fresh, name));
    f.files.set('download/lumen-v0.4.10/' + name, fresh);
    const runtime = { ...f.runtime, platform: 'darwin', arch: translated ? 'x64' : 'arm64', translated };
    expect(await updateFromRelease('0.4.9', [], runtime)).toContain('0.4.10');
    expect(f.calls.at(-1)).toBe('download/lumen-v0.4.10/' + name);
  });
}

unix('Intel Macs are rejected before checking or downloading an update', async () => {
  const f = fixture();
  for (const args of [[], ['--check']]) {
    await expect(updateFromRelease('0.4.9', args, { ...f.runtime, platform: 'darwin' }))
      .rejects.toThrow('Intel Macs are unsupported');
  }
  expect(f.calls).toEqual([]);
  expect(readFileSync(f.executable, 'utf8')).toBe(old);
  expect(readdirSync(f.home)).toEqual(['lumen']);
});

unix('unsupported architectures fail before contacting the release service', async () => {
  const f = fixture();
  await expect(updateFromRelease('0.4.9', [], { ...f.runtime, arch: 'ia32' })).rejects.toThrow('update_platform');
  expect(f.calls).toEqual([]);
});

test('compiled starts match the running image and an exact start command', () => {
  const exe = process.execPath;
  expect(standaloneStart(exe, [exe, 'start', '--no-open'])).toBe(true);
  expect(standaloneStart(exe, [exe, 'update', 'start'])).toBe(false);
  expect(standaloneStart(import.meta.path, [exe, 'start'])).toBe(false);
  expect(standaloneStart(exe, '"C:\\Program Files\\lumen.exe" "start" --port 4747')).toBe(true);
  expect(standaloneStart(exe, 'lumen.exe starter')).toBe(false);
  expect(standaloneStart(exe, 'bun src/cli.ts start')).toBe(false);
});
