// `lumen keys` shows a named key whose removal waits, with its removal id and the command
// that ends it, and that command works on the named key. The CLI runs with the keychain
// off; the waiting removal is made with a stand-in keychain. Synthetic values only.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { type Keychain, SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

function cli(args: string[]) {
  const run = Bun.spawnSync([process.execPath, 'src/cli.ts', ...args], {
    cwd: join(import.meta.dir, '..'),
    env: { HOME: join(temporary.home, 'home'), LUMEN_HOME: join(temporary.home, 'data'), PATH: process.env.PATH ?? '', LUMEN_KEYCHAIN: 'off' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: run.exitCode, output: run.stdout.toString() + run.stderr.toString() };
}

test('a waiting removal of a named key is listed with the command that ends it', async () => {
  const data = join(temporary.home, 'data');
  // As in use: Lumen has a database before it has keys.
  expect(cli(['collections']).code).toBe(0);
  const box = memoryKeychain();
  let locked = false;
  const flaky: Keychain = { ...box, delete: async (query) => (locked ? Promise.reject(new Error('locked')) : box.delete(query)) };
  const store = new SecretStore(data, flaky);
  const value = canaryKey();
  const { id } = await labeledKeys.add(store, 'openai', 'Work', value);
  locked = true;
  await labeledKeys.remove(store, 'openai', id).catch(() => {});
  const removal = (await store.status()).providers[0]?.slots.find((slot) => slot.id === id)?.removal as string;
  expect(removal).toMatch(/^[0-9a-f]{16}$/);

  const listed = cli(['keys']);
  expect(listed.code).toBe(0);
  expect(listed.output).toContain(`removal not finished (removal ${removal})`);
  expect(listed.output).toContain(`bun run lumen keys clear-pending openai.${id} --removal ${removal} --yes-no-keychain-copy`);
  expect(listed.output).toContain('openai: no key in use');
  expect(listed.output).not.toContain(value);

  const cleared = cli(['keys', 'clear-pending', `openai.${id}`, '--removal', removal, '--yes-no-keychain-copy']);
  expect(cleared.code).toBe(0);
  expect(cli(['keys']).output).not.toContain(id);
});
