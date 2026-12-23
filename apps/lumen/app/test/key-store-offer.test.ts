import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { dispatch } from '../src/server/router';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

/** What Settings does when the keychain refuses a key: say so, then use the file only if asked. */
let temporary: ReturnType<typeof temporaryHome>;
let keychain: ReturnType<typeof memoryKeychain>;
let locked: boolean;
let app: ReturnType<typeof openApp>;
const file = () => join(temporary.home, 'secrets.json');

beforeEach(() => {
  temporary = temporaryHome();
  keychain = memoryKeychain();
  locked = false;
  const guard = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A) => {
    if (locked) throw new Error(`locked ${JSON.stringify(args)}`);
    return call(...args);
  };
  app = openApp(temporary.home, { logsPath: ':memory:', keychain: { get: guard(keychain.get), set: guard(keychain.set), delete: guard(keychain.delete) } });
});
afterEach(() => { app.close(); temporary.cleanup(); });

async function call(method: string, path: string, body?: unknown) {
  const result = await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  }));
  return result as Record<string, unknown>;
}
const add = (label: string, value: string) => call('POST', '/api/keys/openai/slots', { label, value });
const refusal = async (work: Promise<unknown>) => {
  try { await work; } catch (error) { return error as { code: string; message: string; detail?: string }; }
  throw new Error('expected a refusal');
};
const openai = async () => {
  const status = await app.secrets.status();
  return { store: status.store, keys: status.providers.find((item) => item.name === 'openai')!.slots.filter((slot) => slot.set).map((slot) => slot.label) };
};

describe('a keychain that does not work', () => {
  test('nothing is saved and no file is made until the file is chosen, then the same key is saved there', async () => {
    locked = true;
    const key = canaryKey();
    const error = await refusal(add('Work', key));
    expect(error.code).toBe('key_not_saved');
    expect(`${error.message} ${error.detail}`).not.toContain(key);
    expect(existsSync(file())).toBe(false);
    expect(await openai()).toEqual({ store: 'keychain', keys: [] });

    await call('PUT', '/api/key-store', { store: 'file' });
    await add('Work', key);
    expect(await openai()).toEqual({ store: 'file', keys: ['Work'] });
    expect(await app.secrets.get('openai')).toBe(key);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
  });

  test('keys saved in the keychain before are not lost by choosing the file', async () => {
    const [first, second] = [canaryKey(), canaryKey()];
    await add('Work', first);
    const entries = new Map(keychain.entries);
    locked = true;
    await refusal(add('Home', second));
    await call('PUT', '/api/key-store', { store: 'file' });
    await add('Home', second);
    expect(await openai()).toEqual({ store: 'file', keys: ['Home'] });
    expect([...entries].every(([name, value]) => keychain.entries.get(name) === value)).toBe(true);

    locked = false;
    await call('PUT', '/api/key-store', { store: 'keychain' });
    await call('PUT', `/api/keys/openai/active`, { slot: (await app.secrets.status()).providers.find((item) => item.name === 'openai')!.slots.find((slot) => slot.label === 'Work')!.id });
    expect(await app.secrets.get('openai')).toBe(first);
  });
});

test('someone who uses the key file keeps it, and choosing it again changes nothing', async () => {
  await call('PUT', '/api/key-store', { store: 'file' });
  const key = canaryKey();
  await add('Work', key);
  const before = readFileSync(file(), 'utf8');
  await openai();
  await call('PUT', '/api/key-store', { store: 'file' });
  expect(readFileSync(file(), 'utf8')).toBe(before);
  expect(await app.secrets.get('openai')).toBe(key);
  expect(keychain.entries.size).toBe(0);
});

test('an unknown place is refused', async () => {
  expect((await refusal(call('PUT', '/api/key-store', { store: 'cloud' }))).code).toBe('invalid_request');
  expect(existsSync(file())).toBe(false);
});
