import { afterEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Fetch } from '../src/net/pinned-fetch';
import { releaseFile, testKey } from './release-signature';
import { updateWindowsFromRelease, type WindowsUpdateRuntime } from '../src/update/windows';

const roots: string[] = [];
const temporary = () => {
  const root = mkdtempSync(join(tmpdir(), 'lumen win test-'));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const base = 'https://github.com/tutur3u/platform/releases/';
/** Here our own address never answers, so these tests are about GitHub. Its own are in update-sources. */
const ours = 'https://tuturuuu.com/lumen/download/';
const missing = () => new Response(null, { status: 404 });
const assetName = 'lumen-windows-x64.exe';
const makePayload = (version: string) => `MZ-LUMEN-WIN-PAYLOAD:${version}\n`;
const oldPayload = makePayload('0.4.9');
const freshPayload = makePayload('0.4.10');
const sum = (body: string, name = assetName) =>
  `${createHash('sha256').update(body).digest('hex')}  ${name}\n`;

function errnoError(code: string, message: string): NodeJS.ErrnoException {
  const error = new Error(message) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

function fixture() {
  const root = temporary();
  const home = join(root, 'bin');
  const userData = join(root, 'lumen-home');
  mkdirSync(home, { recursive: true });
  mkdirSync(userData, { recursive: true });
  const exePath = join(home, 'lumen.exe');
  const userDb = join(userData, 'lumen.db');
  writeFileSync(exePath, oldPayload);
  writeFileSync(userDb, 'sentinel-user-data-v1');

  const latest = 'download/lumen-latest/VERSION';
  const asset = `download/lumen-v0.4.10/${assetName}`;
  const manifest = 'download/lumen-v0.4.10/SHA256SUMS';
  const files = new Map<string, string>([
    [latest, '0.4.10\n'],
    ['download/lumen-v0.4.9/SHA256SUMS', sum(oldPayload)],
    [manifest, sum(oldPayload, 'lumen-darwin-arm64') + sum(freshPayload, assetName)],
    [asset, freshPayload],
  ]);

  const calls: string[] = [];
  const probedPaths: string[] = [];
  const request: Fetch = async (url, init) => {
    expect(init?.redirect).toBe('manual');
    if (String(url).startsWith(ours)) return missing();
    expect(String(url).startsWith(base)).toBe(true);
    const key = String(url).slice(base.length);
    calls.push(key);
    const text = releaseFile(files, key);
    if (text === undefined) return new Response(null, { status: 404 });
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from(text.slice(0, 5)));
          controller.enqueue(Buffer.from(text.slice(5)));
          controller.close();
        },
      })
    );
  };

  const runtime: WindowsUpdateRuntime = {
    executable: exePath,
    platform: 'win32',
    arch: 'x64',
    request,
    key: testKey,
    probe(candidate) {
      probedPaths.push(candidate);
      const body = readFileSync(candidate, 'utf8');
      const match = /^MZ-LUMEN-WIN-PAYLOAD:([^\n]+)/.exec(body);
      if (!match?.[1]) return { success: false, stdout: '' };
      return { success: true, stdout: `${match[1]}\n` };
    },
    sleep: async () => {},
  };

  const run = (args: string[] = [], current = '0.4.9') =>
    updateWindowsFromRelease(current, args, runtime);

  return {
    home,
    userData,
    userDb,
    executable: exePath,
    files,
    calls,
    probedPaths,
    latest,
    asset,
    manifest,
    runtime,
    run,
  };
}

test('refuses a release that its publisher did not sign for this version', async () => {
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
  expect(readFileSync(f.executable, 'utf8')).toBe(oldPayload);
});

test('resolves latest once, pins checksums, swaps via rename-aside and preserves user data', async () => {
  const f = fixture();
  const message = await f.run();
  expect(message).toContain('Updated Lumen from 0.4.9 to 0.4.10');
  expect(f.calls).toEqual([f.latest, 'download/lumen-v0.4.9/SHA256SUMS', f.manifest, `${f.manifest}.sig`, f.asset]);
  expect(readFileSync(f.executable, 'utf8')).toBe(freshPayload);
  expect(readFileSync(f.userDb, 'utf8')).toBe('sentinel-user-data-v1');
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);

  // A stale process still running with the old VERSION cannot overwrite the newer binary.
  await expect(f.run()).rejects.toThrow('update_changed');
  expect(readFileSync(f.executable, 'utf8')).toBe(freshPayload);
});

test('succeeds when old exe cannot be unlinked while locked and cleans it on the next update', async () => {
  const f = fixture();
  let lockedBackupPath: string | null = null;
  f.runtime.remove = (path) => {
    lockedBackupPath = path;
    throw errnoError('EPERM', 'Simulated Windows running exe unlink lock');
  };

  expect(await f.run()).toContain('Updated Lumen from 0.4.9 to 0.4.10');
  expect(readFileSync(f.executable, 'utf8')).toBe(freshPayload);
  expect(lockedBackupPath).not.toBeNull();
  expect(existsSync(lockedBackupPath!)).toBe(true);
  expect(readFileSync(lockedBackupPath!, 'utf8')).toBe(oldPayload);
  expect(readFileSync(f.userDb, 'utf8')).toBe('sentinel-user-data-v1');

  // Next update (0.4.10 -> 0.4.11) after the old process exits cleans up the stale .exe.old file.
  const nextPayload = makePayload('0.4.11');
  f.files.set(f.latest, '0.4.11\n');
  f.files.set('download/lumen-v0.4.11/SHA256SUMS', sum(nextPayload));
  f.files.set(`download/lumen-v0.4.11/${assetName}`, nextPayload);
  f.runtime.remove = (path) => rmSync(path, { force: true });

  expect(await f.run([], '0.4.10')).toContain('Updated Lumen from 0.4.10 to 0.4.11');
  expect(readFileSync(f.executable, 'utf8')).toBe(nextPayload);
  expect(existsSync(lockedBackupPath!)).toBe(false);
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('retries transient Windows file locks during rename and succeeds once lock clears', async () => {
  const f = fixture();
  let transientFailures = 2;
  f.runtime.rename = (from, to) => {
    if (from === f.executable && transientFailures > 0) {
      transientFailures--;
      throw errnoError('EBUSY', 'Transient AV scan lock');
    }
    renameSync(from, to);
  };

  expect(await f.run()).toContain('Updated Lumen from 0.4.9 to 0.4.10');
  expect(transientFailures).toBe(0);
  expect(readFileSync(f.executable, 'utf8')).toBe(freshPayload);
});

test('preserves original binary and data when executable is exclusively locked', async () => {
  const f = fixture();
  f.runtime.rename = (from, to) => {
    if (from === f.executable) {
      throw errnoError('EACCES', 'Exclusive lock');
    }
    renameSync(from, to);
  };

  await expect(f.run()).rejects.toThrow('update_locked');
  expect(readFileSync(f.executable, 'utf8')).toBe(oldPayload);
  expect(readFileSync(f.userDb, 'utf8')).toBe('sentinel-user-data-v1');
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('rolls back original executable cleanly if placing the new binary fails mid-swap', async () => {
  const f = fixture();
  f.runtime.rename = (from, to) => {
    if (to === f.executable && from.includes('.lumen-update-')) {
      throw errnoError('EPERM', 'Simulated mid-swap failure');
    }
    renameSync(from, to);
  };

  await expect(f.run()).rejects.toThrow('update_swap');
  expect(readFileSync(f.executable, 'utf8')).toBe(oldPayload);
  expect(readFileSync(f.userDb, 'utf8')).toBe('sentinel-user-data-v1');
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('rejects non-Windows or non-x64 platforms before any network request', async () => {
  const f = fixture();
  f.runtime.platform = 'darwin';
  await expect(f.run()).rejects.toThrow('update_platform');
  f.runtime.platform = 'win32';
  f.runtime.arch = 'arm64';
  await expect(f.run()).rejects.toThrow('update_platform');
  expect(f.calls).toEqual([]);
});

test('check-only, equal versions, invalid arguments and downgrades never take a write lock', async () => {
  const f = fixture();
  await expect(f.run(['--force'])).rejects.toThrow('usage');
  expect(await f.run(['--check'])).toContain('0.4.10 is available');
  f.files.set(f.latest, '0.4.9');
  expect(await f.run()).toContain('up to date');
  f.files.set(f.latest, '0.3.90');
  await expect(f.run()).rejects.toThrow('update_downgrade');
  expect(f.calls).toEqual([f.latest, f.latest, f.latest]);
  expect(readFileSync(f.executable, 'utf8')).toBe(oldPayload);
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('rejects malformed versions and path-traversal attempts', async () => {
  const f = fixture();
  for (const value of ['0.4.10/../../1', '0.4.010', '0.4.10\n0.4.11', 'v0.4.10', '0.4.10-beta']) {
    f.files.set(f.latest, value);
    await expect(f.run()).rejects.toThrow('update_release');
  }
  expect(f.calls.every((key) => key === f.latest)).toBe(true);
});

test('rejects HTTP, untrusted redirects and oversized metadata before any write', async () => {
  const f = fixture();
  for (const location of [
    'http://github.com/',
    'https://example.org/',
    'https://github.com/other/releases',
    'https://user:pass@release-assets.githubusercontent.com/asset',
    'https://release-assets.githubusercontent.com:8443/asset',
  ]) {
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
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('follows GitHub redirects through the allowlisted release CDN', async () => {
  const f = fixture();
  const location = 'https://release-assets.githubusercontent.com/asset';
  f.runtime.request = async (url) =>
    String(url) === location
      ? new Response('0.4.10\n')
      : new Response(null, { status: 302, headers: { location } });
  expect(await f.run(['--check'])).toContain('0.4.10 is available');
});

test('verifies SHA-256 before probing and rejects tampered binaries, duplicate sums, or wrong probe version', async () => {
  const f = fixture();
  const validSum = sum(freshPayload);

  // Duplicate checksum line
  f.files.set(f.manifest, validSum + validSum);
  await expect(f.run()).rejects.toThrow('update_release');

  // Missing asset (404)
  f.files.set(f.manifest, validSum);
  f.files.delete(f.asset);
  await expect(f.run()).rejects.toThrow('update_download');

  // Corrupted/tampered binary MUST fail checksum BEFORE probe is ever called
  f.files.set(f.asset, makePayload('tampered'));
  await expect(f.run()).rejects.toThrow('update_checksum');
  expect(f.probedPaths).toEqual([]);

  // Checksum matches old binary, but --version probe returns 0.4.9 instead of 0.4.10
  f.files.set(f.asset, oldPayload);
  f.files.set(f.manifest, sum(oldPayload));
  await expect(f.run()).rejects.toThrow('update_probe');
  expect(readFileSync(f.executable, 'utf8')).toBe(oldPayload);
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('respects existing update lock and detects concurrent executable replacement', async () => {
  const f = fixture();
  const lock = `${f.executable}.update.lock`;
  writeFileSync(lock, 'occupied');
  await expect(f.run()).rejects.toThrow('upgrade_busy');
  expect(readFileSync(lock, 'utf8')).toBe('occupied');
  rmSync(lock);

  const original = f.runtime.request;
  f.runtime.request = async (url, init) => {
    if (String(url) === base + f.asset) {
      const replacement = `${f.executable}.other`;
      writeFileSync(replacement, 'another version');
      renameSync(replacement, f.executable);
    }
    return original(url, init);
  };
  await expect(f.run()).rejects.toThrow('update_changed');
  expect(readFileSync(f.executable, 'utf8')).toBe('another version');
  expect(readdirSync(f.home)).toEqual(['lumen.exe']);
});

test('release/install.ps1 enforces pinned URLs, checksum verification before probe, no signing bypasses and truncation safety', () => {
  const scriptPath = join(import.meta.dir, '../release/install.ps1');
  const script = readFileSync(scriptPath, 'utf8');

  expect(script).toContain('https://github.com/tutur3u/platform/releases/');
  expect(script).not.toContain(ours);
  expect(script).toContain('lumen-windows-x64.exe');
  expect(script).toContain('AllowAutoRedirect = $false');
  expect(script).toContain('SecurityProtocolType]::Tls12');
  expect(script).toContain('Get-FileHash -LiteralPath $stagedExe -Algorithm SHA256');
  expect(script).toContain('Test-ReparsePoint');
  expect(script).toContain('[System.IO.File]::Move($stagedExe, $target)');

  // Checksum verification must appear before invoking the binary for its version probe.
  const hashIdx = script.indexOf('Get-FileHash -LiteralPath $stagedExe -Algorithm SHA256');
  const probeIdx = script.indexOf('Invoke-VersionProbe -Executable $stagedExe');
  expect(hashIdx).toBeGreaterThan(0);
  expect(probeIdx).toBeGreaterThan(hashIdx);

  // Never change signing or execution policy.
  expect(script).not.toMatch(/Set-ExecutionPolicy/i);
  expect(script).not.toMatch(/Add-MpPreference/i);

  // Truncation guard: Install-Lumen must be the last statement inside the script block.
  const trimmedLines = script
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
  expect(trimmedLines.at(-1)).toBe('}');
  expect(trimmedLines.at(-2)).toBe('Install-Lumen');

  if (process.platform === 'win32') {
    const parseCheck = Bun.spawnSync(
      [
        'powershell.exe',
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('${scriptPath.replaceAll("'", "''")}', [ref]$null, [ref]$errors); if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`,
      ],
      { stdout: 'pipe', stderr: 'pipe', timeout: 15_000 }
    );
    expect(parseCheck.exitCode).toBe(0);
  }
});
