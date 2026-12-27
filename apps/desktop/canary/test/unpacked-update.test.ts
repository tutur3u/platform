import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { BUNDLE_ID } from '../src/main/config.ts';
import { unmarkUpdate } from '../src/main/unpacked-update.ts';
import { temporary } from './this-mac-help.ts';

const MARK = 'com.apple.quarantine';
const onMac = { skip: process.platform !== 'darwin' };

/** What the installer leaves there before the app ends. */
function unpacked(t: TestContext, place = 'update.abc/Tuturuuu.app') {
  const home = temporary(t);
  const folder = join(home, 'Library/Caches', `${BUNDLE_ID}.ShipIt`);
  const path = join(folder, place);
  const inside = join(path, 'Contents');
  mkdirSync(inside, { recursive: true });
  const note = (address: unknown) =>
    writeFileSync(
      join(folder, 'ShipItState.plist'),
      JSON.stringify({ updateBundleURL: address })
    );
  note(`${pathToFileURL(path).href}/`);
  return { home, folder, path, inside, note };
}
const mark = (path: string) =>
  execFileSync('/usr/bin/xattr', ['-w', MARK, '0281;00000000;;', path]);
const isMarked = (path: string) =>
  spawnSync('/usr/bin/xattr', ['-p', MARK, path]).status === 0;

test('the new app loses its mark, and nothing else does', onMac, (t) => {
  const { home, folder, path, inside } = unpacked(t);
  const other = join(folder, 'other');
  writeFileSync(other, '');
  for (const one of [path, inside, other]) mark(one);
  unmarkUpdate(home);
  assert.equal(isMarked(path), false);
  // The installer does these itself.
  assert.equal(isMarked(inside), true);
  assert.equal(isMarked(other), true);
  // Once more, now without a mark.
  unmarkUpdate(home);
  assert.ok(existsSync(inside));
});

test('an update that stays marked is thrown away', (t) => {
  const answers = [
    ['still marked', { status: 0, stderr: '' }],
    ['can not be read', { status: null, stderr: '' }],
  ] as const;
  for (const [message, answer] of answers) {
    const { home, folder } = unpacked(t);
    const xattr = () => ({ ...spawnSync('/usr/bin/true'), ...answer });
    assert.throws(
      () => unmarkUpdate(home, xattr as never),
      new RegExp(message, 'u')
    );
    // Quitting has nothing to install, and the installer keeps its note.
    assert.deepEqual(readdirSync(folder), ['ShipItState.plist']);
  }
});

test('an update in any other place is not installed', (t) => {
  type Change = (one: ReturnType<typeof unpacked>) => void;
  const cases: [string, Change, boolean][] = [
    ['no address', ({ note }) => note(undefined), false],
    ['another scheme', ({ note }) => note('https://tuturuuu.com/x.app'), false],
    [
      'another folder',
      ({ home, note }) => {
        mkdirSync(join(home, 'elsewhere/Other.app'), { recursive: true });
        note(pathToFileURL(join(home, 'elsewhere/Other.app')).href);
      },
      true,
    ],
    [
      'a link out of the folder',
      ({ home, folder, note }) => {
        mkdirSync(join(home, 'elsewhere/Other.app'), { recursive: true });
        symlinkSync(join(home, 'elsewhere'), join(folder, 'update.link'));
        note(pathToFileURL(join(folder, 'update.link/Other.app')).href);
      },
      true,
    ],
  ];
  for (const [name, change, isElsewhere] of cases) {
    const one = unpacked(t);
    change(one);
    assert.throws(() => unmarkUpdate(one.home), name);
    assert.deepEqual(readdirSync(one.folder), ['ShipItState.plist'], name);
    // A link is removed, never what it leads to.
    const other = join(one.home, 'elsewhere/Other.app');
    assert.equal(existsSync(other), isElsewhere);
  }
});
