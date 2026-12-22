import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { keychainMode, keychains, SecretStore } from '../src/secrets/store';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { code?: string; message: string };
  }
  throw new Error('expected a rejection');
}

const syncCode = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'no error';
};

const BAD_VALUES = ['OFF', 'Off', '0', 'false', '', ' off', 'no'];
let temporary: ReturnType<typeof temporaryHome>;
let saved: string | undefined;

beforeEach(() => {
  temporary = temporaryHome();
  saved = process.env.LUMEN_KEYCHAIN;
});
afterEach(() => {
  if (saved === undefined) delete process.env.LUMEN_KEYCHAIN;
  else process.env.LUMEN_KEYCHAIN = saved;
  temporary.cleanup();
});

/** Runs the real CLI in a child process with only the given environment. */
function cli(args: string[], keychain: string | undefined) {
  const env: Record<string, string> = {
    HOME: join(temporary.home, 'home'),
    LUMEN_HOME: join(temporary.home, 'data'),
    PATH: process.env.PATH ?? '',
  };
  if (keychain !== undefined) env.LUMEN_KEYCHAIN = keychain;
  const run = Bun.spawnSync([process.execPath, 'src/cli.ts', ...args], {
    cwd: join(import.meta.dir, '..'),
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() };
}

describe('LUMEN_KEYCHAIN', () => {
  test('only exactly off turns the keychain off, only unset leaves it on, anything else is refused', () => {
    expect(keychainMode({})).toBe('on');
    expect(keychainMode({ LUMEN_KEYCHAIN: 'off' })).toBe('off');
    for (const value of BAD_VALUES) {
      expect([value, syncCode(() => keychainMode({ LUMEN_KEYCHAIN: value }))]).toEqual([
        value,
        'invalid_keychain_setting',
      ]);
      process.env.LUMEN_KEYCHAIN = value;
      expect([value, syncCode(() => openApp(temporary.home))]).toEqual([value, 'invalid_keychain_setting']);
    }
    for (const messages of [en, vi]) {
      expect(messages['error.keychain_off']).toContain('LUMEN_KEYCHAIN=off');
      expect(messages['error.invalid_keychain_setting']).toContain('LUMEN_KEYCHAIN');
    }
  });

  test('a refused value is refused before any file or folder is created', () => {
    for (const [index, value] of BAD_VALUES.entries()) {
      process.env.LUMEN_KEYCHAIN = value;
      const fresh = join(temporary.home, `fresh-${index}`);
      expect([value, syncCode(() => openApp(fresh))]).toEqual([value, 'invalid_keychain_setting']);
      expect([value, existsSync(fresh)]).toEqual([value, false]);
    }
    // An existing, empty data folder stays empty.
    process.env.LUMEN_KEYCHAIN = 'OFF';
    expect(syncCode(() => openApp(temporary.home))).toBe('invalid_keychain_setting');
    expect(readdirSync(temporary.home)).toEqual([]);
    // The CLI as well.
    for (const args of [['setup'], ['keys'], ['start', '--no-open']]) {
      const run = cli(args, 'OFF');
      expect([args[0], run.code === 0]).toEqual([args[0], false]);
      expect(run.err + run.out).toContain('LUMEN_KEYCHAIN');
      // `cli` points LUMEN_HOME at data/ (HOME, home/, is Bun's to use).
      expect([args[0], existsSync(join(temporary.home, 'data'))]).toEqual([args[0], false]);
    }
  });

  test('with it off, no key operation, status or generation ever reaches the system keychain', async () => {
    process.env.LUMEN_KEYCHAIN = 'off';
    const system = spyOn(keychains, 'system');
    try {
      const calls: string[] = [];
      const app = openApp(temporary.home, {
        fetch: async (input) => {
          calls.push(String(input));
          return new Response(null, { status: 500 });
        },
      });
      try {
        expect((await app.secrets.status()).keychain).toBe('off');
        // Without a key file, nothing is saved anywhere.
        expect((await rejection(app.secrets.set('openai', canaryKey()))).code).toBe('keychain_off');
        expect((await rejection(app.secrets.get('openai'))).code).toBe('keychain_off');
        expect((await app.secrets.status()).available).toBe(false);

        await app.secrets.useFile();
        const key = canaryKey();
        await app.secrets.set('openai', key);
        expect(await app.secrets.get('openai')).toBe(key);
        expect(await app.secrets.has('openai')).toBe(true);
        const status = await app.secrets.status();
        expect([status.store, status.keychain, status.keys[0]?.set]).toEqual(['file', 'off', true]);
        const run = app.generation.run({
          collectionId: 'default-notes',
          provider: 'openai',
          instruction: 'x',
          count: 1,
        });
        await rejection(run);
        expect(calls).toHaveLength(1);

        // A removal cannot be confirmed by a keychain that is off: it stays pending.
        expect(await app.secrets.delete('openai')).toMatchObject({ keychainChecked: false });
        expect(readFileSync(join(temporary.home, 'secrets.json'), 'utf8')).not.toContain(key);
        expect((await rejection(app.secrets.get('openai'))).code).toBe('keychain_off');
        expect((await app.secrets.status()).keys[0]?.pending).toBe(true);
        await app.secrets.clearPendingRemoval('openai', (await app.secrets.status()).keys[0]?.removal as string);
        expect(await app.secrets.get('openai')).toBeNull();

        // Going back to the keychain is refused rather than done quietly.
        expect((await rejection(app.secrets.useKeychain())).code).toBe('keychain_off');
        expect(app.secrets.backend).toBe('file');
      } finally {
        app.db.close();
      }
      expect(system).toHaveBeenCalledTimes(0);
    } finally {
      system.mockRestore();
    }
  });

  test('a keychain passed in still wins, and without the variable the system keychain is used', () => {
    process.env.LUMEN_KEYCHAIN = 'off';
    const injected = new SecretStore(temporary.home, memoryKeychain());
    expect(injected.keychainSetting).toBe('on');
    delete process.env.LUMEN_KEYCHAIN;
    const fake = memoryKeychain();
    const system = spyOn(keychains, 'system').mockImplementation(() => fake);
    try {
      expect(new SecretStore(temporary.home).keychainSetting).toBe('on');
      expect(system).toHaveBeenCalledTimes(1);
    } finally {
      system.mockRestore();
    }
  });

  test('the command line honours it the same way', () => {
    expect(cli(['keys', 'store', 'file'], 'off').code).toBe(0);
    const list = cli(['keys'], 'off');
    expect([list.code, list.out.includes('turned off (LUMEN_KEYCHAIN=off)')]).toEqual([0, true]);
    const back = cli(['keys', 'store', 'keychain'], 'off');
    expect([back.code, back.err.includes('LUMEN_KEYCHAIN=off')]).toEqual([1, true]);
    for (const value of ['OFF', '0', 'false', '']) {
      const refused = cli(['keys'], value);
      expect([value, refused.code, refused.err.includes('must be exactly off')]).toEqual([value, 1, true]);
      const start = cli(['start', '--port', '0', '--no-open'], value);
      expect([value, start.code, start.err.includes('must be exactly off')]).toEqual([value, 1, true]);
    }
  }, 30_000);
});
