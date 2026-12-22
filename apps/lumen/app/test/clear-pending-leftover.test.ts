// Ending a removal with clear-pending never deletes the keychain entry it named, in
// this folder's removals as in another location's. The command always names that
// entry, so a key left in the keychain is never left unnamed: after a save whose
// replaced entry could not be deleted, for example, the old key stays there.
import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keysCommand } from '../src/cli-keys';
import { LumenError } from '../src/errors';
import { type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let data: string;
let printed: string[];
beforeEach(() => {
  temporary = temporaryHome();
  data = join(temporary.home, 'data');
  mkdirSync(data, { mode: 0o700 });
  printed = [];
  spyOn(console, 'log').mockImplementation((line: unknown) => void printed.push(String(line)));
});
afterEach(() => {
  mock.restore();
  temporary.cleanup();
});

function keychainWithFailingDeletes() {
  const entries = new Map<string, string>();
  const mode = { failing: false };
  const keychain: Keychain = {
    get: async ({ name }) => entries.get(name) ?? null,
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => {
      if (mode.failing) throw new Error('keychain refused');
      return entries.delete(name);
    },
  };
  return { keychain, entries, mode };
}

test('clear-pending after a save whose replaced entry was not deleted names that entry and offers to delete it', async () => {
  const box = keychainWithFailingDeletes();
  const open = () => new SecretStore(data, box.keychain, SECRETS, { waitMs: 200 });
  const first = canaryKey();
  await open().set('openai', first);
  const [old] = [...box.entries].find(([, value]) => value === first) ?? [];
  box.mode.failing = true;
  const code = await open()
    .set('openai', canaryKey())
    .then(
      () => 'resolved',
      (error) => (error instanceof LumenError ? error.code : String(error))
    );
  expect(code).toBe('key_removal_pending');
  const { removals } = JSON.parse(readFileSync(join(data, 'key-removals.json'), 'utf8')) as {
    removals: { id: string; account: string }[];
  };
  expect(removals.map((removal) => removal.account)).toEqual([old as string]);

  await keysCommand(open(), ['clear-pending', 'openai', '--removal', removals[0]?.id as string, '--yes-no-keychain-copy']);
  const output = printed.join('\n');
  expect(output).toContain(`was NOT deleted: service com.tutur3u.lumen, account ${old}`);
  expect(output).toContain(`security delete-generic-password -s com.tutur3u.lumen -a ${old}`);
  expect(output).not.toContain('location the removal was started at');
  expect(box.entries.get(old as string)).toBe(first);
});
