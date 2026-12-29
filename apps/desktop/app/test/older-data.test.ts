import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { mayStart } = await import('../src/main/older-data.ts');
const { stringsFor } = await import('../src/main/strings.ts');

for (const name of ['This Mac', 'Lumen']) {
  test(`Stable asks before opening ${name} and remembers only Go on`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'old-data-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const path = join(root, name);
    mkdirSync(path);
    writeFileSync(join(path, 'content'), 'unchanged');
    const words = stringsFor('en');
    const never = async () => assert.fail('unexpected prompt');
    assert.equal(await mayStart(root, words, 'nightly', never), true);
    assert.equal(
      await mayStart(root, words, 'stable', async (box) => {
        assert.deepEqual(box.buttons, ['Quit', 'Go on']);
        assert.equal(box.defaultId, 0);
        assert.equal(box.cancelId, 0);
        return { response: 0 };
      }),
      false
    );
    assert.deepEqual(readdirSync(root), [name]);
    assert.equal(readFileSync(join(path, 'content'), 'utf8'), 'unchanged');
    assert.equal(
      await mayStart(root, stringsFor('vi'), 'stable', async (box) => {
        assert.deepEqual(box.buttons, ['Thoát', 'Tiếp tục']);
        return { response: 1 };
      }),
      true
    );
    assert.equal(existsSync(join(root, 'read-1.1')), true);
    assert.equal(await mayStart(root, words, 'stable', never), true);
  });
}
test('a new Stable profile never becomes a legacy profile', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'fresh-data-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const open = () =>
    mayStart(root, stringsFor('en'), 'stable', async () =>
      assert.fail('unexpected prompt')
    );
  assert.equal(await open(), true);
  mkdirSync(join(root, 'Lumen'));
  assert.equal(await open(), true);
});

test('locking cancels the upgrade question and ignores late consent', async (t) => {
  const { setLocked } = await import('../src/main/lock/state.ts');
  const root = mkdtempSync(join(tmpdir(), 'locked-data-'));
  t.after(() => {
    setLocked(false);
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(join(root, 'This Mac'));
  const open = (ask: Parameters<typeof mayStart>[3]) =>
    mayStart(root, stringsFor('en'), 'stable', ask);
  setLocked(true);
  assert.equal(
    await open(async () => assert.fail('prompt while locked')),
    false
  );
  setLocked(false);
  let asked = false;
  assert.equal(
    await open(async ({ signal }) => {
      asked = true;
      assert.equal(signal?.aborted, false);
      setLocked(true);
      assert.equal(signal?.aborted, true);
      setLocked(false);
      return { response: 1 };
    }),
    false
  );
  assert.ok(asked);
  assert.deepEqual(readdirSync(root), ['This Mac']);
});
