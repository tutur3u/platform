import assert from 'node:assert/strict';
import test from 'node:test';
import './native-login-help.ts';

const { ActiveAccount } = await import('../src/main/active-account.ts');
const { isKeyringSafe, keepSignInSafe } =
  await import('../src/main/native-login/keyring.ts');

test('only Linux can lack a safe place, and doubt counts as none', () => {
  const never = () => assert.fail('Only Linux has this question');
  assert.equal(isKeyringSafe('darwin', never), true);
  assert.equal(isKeyringSafe('win32', never), true);
  for (const good of ['gnome_libsecret', 'kwallet5', 'kwallet6'])
    assert.equal(
      isKeyringSafe('linux', () => good),
      true
    );
  for (const bad of ['basic_text', 'unknown'])
    assert.equal(
      isKeyringSafe('linux', () => bad),
      false
    );
  assert.equal(
    isKeyringSafe('linux', () => {
      throw new Error('Not there');
    }),
    false
  );
});

test('without one the sign-in is only in memory, and an older one goes', async () => {
  const done: unknown[] = [];
  const account = new ActiveAccount('persist:one', ((name: string) => ({
    cookies: { on() {}, removeListener() {} },
    clearStorageData: async (of: unknown) => void done.push([name, of]),
  })) as never);
  keepSignInSafe(account, true, true);
  keepSignInSafe(account, false, false);
  assert.equal(account.partition, 'persist:one');
  keepSignInSafe(account, false, true);
  assert.equal(account.partition, 'one');
  await Promise.resolve();
  assert.deepEqual(done, [['persist:one', { storages: ['cookies'] }]]);
});
