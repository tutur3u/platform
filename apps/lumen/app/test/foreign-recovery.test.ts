// A removal started when the data folder was at another location is not finished
// from here. Lumen never tells the user to delete a keychain entry it cannot show
// to be the removed key's own: the way out it gives is local (clear-pending ends the
// removal for this folder, changing only its record and key file). Only an entry
// that names the removed key's generation, under which no later key is ever saved,
// is offered for deletion, and only after that local recovery.
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { keysCommand } from '../src/cli-keys';
import { LumenError } from '../src/errors';
import { homeId, type Keychain, SECRETS, SecretStore } from '../src/secrets/store';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let original: string;
let moved: string;
let printed: string[];
beforeEach(() => {
  temporary = temporaryHome();
  original = join(temporary.home, 'original');
  moved = join(temporary.home, 'moved');
  mkdirSync(original, { mode: 0o700 });
  printed = [];
  spyOn(console, 'log').mockImplementation((line: unknown) => void printed.push(String(line)));
});
afterEach(() => {
  mock.restore();
  temporary.cleanup();
});

/** A keychain whose deletes can be made to fail. */
function failingDeletes() {
  const inner = memoryKeychain();
  const mode = { failing: false };
  const keychain: Keychain = {
    ...inner,
    delete: async (query) => {
      if (mode.failing) throw new Error('keychain refused');
      return inner.delete(query);
    },
  };
  return { keychain, entries: inner.entries, mode };
}

const open = (dir: string, keychain: Keychain) => new SecretStore(dir, keychain, SECRETS, { waitMs: 200 });
const recorded = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, 'key-removals.json'), 'utf8')) as { removals: { id: string; account: string }[] })
    .removals[0] as { id: string; account: string };

/** A removal of `openai` left waiting in the original folder, which is then moved. */
async function movedWithWaitingRemoval() {
  const box = failingDeletes();
  await open(original, box.keychain).set('openai', canaryKey());
  box.mode.failing = true;
  await open(original, box.keychain)
    .delete('openai')
    .catch(() => {});
  box.mode.failing = false;
  renameSync(original, moved);
  return box;
}

const DELETE_ADVICE = /delete (it|that entry|the keychain entry)[^.]*yourself|delete-generic-password/i;

describe('a removal started at another location of the folder', () => {
  test('is refused with the local way out only, and no advice to delete a keychain entry', async () => {
    const box = await movedWithWaitingRemoval();
    const { id, account } = recorded(moved);
    let error: LumenError | null = null;
    try {
      await open(moved, box.keychain).get('openai');
    } catch (caught) {
      error = caught as LumenError;
    }
    expect(error?.code).toBe('removal_in_other_folder');
    expect(error?.message).toContain(`keys clear-pending openai --removal ${id} --yes-no-keychain-copy`);
    expect(error?.message).not.toMatch(DELETE_ADVICE);
    expect(error?.message).not.toContain(account);
    expect(en['error.removal_in_other_folder']).not.toMatch(DELETE_ADVICE);
    expect(vi['error.removal_in_other_folder']).not.toContain('tự xóa');
  });

  test('after the local recovery, an entry that names the removed generation is offered for deletion', async () => {
    const box = await movedWithWaitingRemoval();
    const { id, account } = recorded(moved);
    expect(account).toMatch(/^[0-9a-f]{16}:openai:[0-9a-f]{16}$/);
    expect(account.startsWith(homeId(moved))).toBe(false);
    await keysCommand(open(moved, box.keychain), ['clear-pending', 'openai', '--removal', id, '--yes-no-keychain-copy']);
    const output = printed.join('\n');
    expect(output).toContain(`was NOT deleted: service com.tutur3u.lumen, account ${account}`);
    expect(output).toContain('no later key');
    expect(output).toContain(`security delete-generic-password -s com.tutur3u.lumen -a ${account}`);
  });

  test('an entry recorded without a generation is named, but never offered for deletion', async () => {
    const box = await movedWithWaitingRemoval();
    const { id } = recorded(moved);
    const other = '0123456789abcdef';
    const account = `${other}:openai`;
    writeFileSync(
      join(moved, 'key-removals.json'),
      `${JSON.stringify({ removals: [{ name: 'openai', id, fileDone: true, account }] })}\n`,
      { mode: 0o600 }
    );
    await keysCommand(open(moved, box.keychain), ['clear-pending', 'openai', '--removal', id, '--yes-no-keychain-copy']);
    const output = printed.join('\n');
    expect(output).toContain(`was NOT deleted: service com.tutur3u.lumen, account ${account}`);
    expect(output).not.toMatch(DELETE_ADVICE);
  });
});
