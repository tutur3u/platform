import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCredentialStore } from '../credential-store';
import { runUpskiiCommand } from './index';
import { parseSettingsPayload } from './settings-payload';

const tempDirs: string[] = [];
afterEach(async () => {
  process.exitCode = undefined;
  while (tempDirs.length > 0)
    await rm(tempDirs.pop()!, { force: true, recursive: true });
});

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'ttr-upskii-settings-'));
  tempDirs.push(dir);
  return dir;
}

describe('parseSettingsPayload', () => {
  it('accepts identifier keys with bounded JSON values', () => {
    const payload = {
      displayName: 'Lan',
      reminders: true,
      limit: 3,
      tags: ['a', 'b'],
      tutor: { voice: { speed: 1.2 } },
      cleared: null,
    };
    expect(parseSettingsPayload(payload, 'payload')).toEqual(payload);
  });

  it.each([
    ['an array', [{ a: 1 }]],
    ['a scalar', 'x'],
    ['an empty object', {}],
    ['a prototype key', JSON.parse('{"__proto__":{"admin":true}}')],
    ['a constructor key', { constructor: 1 }],
    ['a non-identifier key', { 'a b': 1 }],
    ['a non-finite number', { a: Number.POSITIVE_INFINITY }],
    ['an over-long string', { a: 'x'.repeat(4097) }],
    [
      'too many keys',
      Object.fromEntries([...Array(65)].map((_, i) => ['k' + i, i])),
    ],
    ['nesting beyond three levels', { a: { b: { c: { d: 1 } } } }],
    ['a class instance', { a: new Date(0) }],
  ])('refuses %s', (_label, input) => {
    expect(() => parseSettingsPayload(input, 'payload')).toThrow(
      /JSON object of settings/u
    );
  });
});

async function execSettings(args: string[]) {
  process.exitCode = undefined;
  const homeDir = await makeTempDir();
  const store = createCredentialStore({ env: {}, homeDir, platform: 'linux' });
  await store.set({
    backend: 'file',
    env: 'staging',
    family: 'upskii-user',
    profile: 'default',
    scopes: ['upskii:profile:read', 'upskii:settings:write'],
    secret: 'upskii.session_token=fixture-settings-session',
  });
  let stdout = '';
  let stderr = '';
  let requests = 0;
  await runUpskiiCommand(
    ['settings', 'update', ...args, '--env', 'staging', '--yes', '--json'],
    {
      credentialStore: store,
      envVars: {},
      fetch: async () => {
        requests += 1;
        return Response.json({ ok: true });
      },
      write: (chunk) => {
        stdout += chunk;
      },
      writeErr: (chunk) => {
        stderr += chunk;
      },
    }
  );
  return { exitCode: process.exitCode, requests, stderr, stdout };
}

describe('ttr external upskii settings update --file', () => {
  it.skipIf(typeof process.getuid !== 'function')(
    'refuses a group- or world-writable payload file before any request',
    async () => {
      const file = join(await makeTempDir(), 'settings.json');
      await writeFile(file, JSON.stringify({ reminders: true }));
      await chmod(file, 0o664);
      const result = await execSettings(['--file', file]);
      expect(result.exitCode).not.toBeUndefined();
      expect(result.stderr).toContain('FILE_UNREADABLE');
      expect(result.requests).toBe(0);
    }
  );

  it('refuses a malformed group-readable payload before any request', async () => {
    const file = join(await makeTempDir(), 'settings.json');
    await writeFile(file, JSON.stringify({ a: { b: { c: { d: 1 } } } }));
    await chmod(file, 0o644);
    const result = await execSettings(['--file', file]);
    expect(result.stderr).toContain('INVALID_JSON_PAYLOAD');
    expect(result.requests).toBe(0);
  });

  it('applies a valid group-readable payload', async () => {
    const file = join(await makeTempDir(), 'settings.json');
    await writeFile(file, JSON.stringify({ reminders: true }));
    await chmod(file, 0o644);
    const result = await execSettings(['--file', file]);
    expect(result.exitCode).toBeUndefined();
    expect(result.requests).toBeGreaterThan(0);
  });
});
