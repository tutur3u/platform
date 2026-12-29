import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import https from 'node:https';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';
import { app, safeStorage, seen, signIn, website } from './fake-electron.ts';
import { fakeCrypto } from './val-help.ts';

const at = (file: string) => new URL(file, import.meta.url).href;
const DEV = `data:text/javascript,${encodeURIComponent("export const valHere = () => 'dev';")}`;
// The real options of Val, in the app that is called Dev.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'electron')
      return {
        url: at('./fake-electron.ts'),
        format: 'module-typescript',
        shortCircuit: true,
      };
    if (specifier === './edition.ts')
      return { url: DEV, format: 'module', shortCircuit: true };
    return next(specifier, context);
  },
});
const { accountServices } = await import('../src/main/val/account.ts');
const { SIGNED_OUT_ID } = await import('../src/main/val/personal.ts');
const { valSlot } = await import('../src/main/val/slot.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');

/** Signs an account in for a minute, or out, and waits until that is settled. */
async function use(person: string | null) {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const exp = Date.now() / 1000 + 60;
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  const token = part({ access_token: `x.${part(claims)}.x` });
  website.cookies.value = person ? `base64-${token}` : '';
  website.cookies.emit('changed', {}, { name: 'sb-test-auth-token' });
  await sleep(person ? 200 : 800);
}

test('Dev shows Val and keeps the agreement, but takes, opens and sends no key', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'val-keyless-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  Object.assign(app, { getPath: () => folder });
  const touched: string[] = [];
  const touch = (what: string) => () => {
    touched.push(what);
    throw new Error(what);
  };
  Object.assign(safeStorage, {
    isEncryptionAvailable: touch('keychain'),
    encryptStringAsync: touch('keychain'),
    decryptStringAsync: touch('keychain'),
  });
  t.mock.method(https, 'request', touch('request'));
  const windows = seen.windows.length;
  await signIn(null);

  const start = () => {
    const { val } = accountServices(
      () => ({ open: async () => true, maySendKey: async () => true }) as never,
      () => {},
      () => {},
      () =>
        ({
          window: {},
          apps: { isOffline: () => false },
          acceptsQuestions: () => true,
        }) as never,
      true
    );
    const ask = createOwnCalls(val, () => true);
    const route = new AbortController().signal;
    return (name: string, value: object = {}) =>
      ask(name, value, {
        wasClicked: () => true,
        page: { route, project: null, isCurrent: () => true },
      });
  };
  const roundOf = async (call: ReturnType<typeof start>) => {
    // Right after a start nobody can tell yet who is signed in.
    for (let tries = 0; ; tries++) {
      const answer = await call('val.switch');
      assert.ok(answer.ok);
      const state = answer.value as {
        is: string;
        round: number;
        isKeyless?: true;
      };
      if (state.is !== 'unavailable') {
        // Labs can say it before and after the agreement.
        assert.equal(state.isKeyless, true);
        return state;
      }
      assert.ok(tries < 100, 'the sign-in is never known');
      await sleep(20);
    }
  };
  /** Everything that needs a key is refused, whatever a page asks for. */
  const refuses = async (call: ReturnType<typeof start>) => {
    for (const name of ['enroll', 'verify', 'list', 'review']) {
      const { round } = await roundOf(call);
      const given = { model: randomUUID(), text: 'x' };
      const answer = await call(`val.${name}`, {
        round,
        ...(name === 'review' ? given : {}),
      });
      if (answer.ok)
        assert.notEqual((answer.value as { kind: string }).kind, 'done', name);
    }
    assert.deepEqual(await call('val.catalogue'), { ok: true, value: null });
  };

  // Off at first, and Models says nothing about it. The agreement works.
  const call = start();
  const off = await roundOf(call);
  assert.equal(off.is, 'off');
  assert.deepEqual(await call('val.keyState'), { ok: true, value: null });
  const given = { round: off.round, version: NOTICE_VERSION, agreed: true };
  assert.ok((await call('val.accept', given)).ok);
  const on = await roundOf(call);
  assert.equal(on.is, 'on');
  assert.deepEqual(await call('val.keyState'), {
    ok: true,
    value: { on: true, saved: false, round: on.round, problem: 'elsewhere' },
  });
  await refuses(call);
  assert.deepEqual(readdirSync(folder), ['val-signed-out.json']);

  // Key files from elsewhere are not even opened, whoever signs in.
  const keys = join(folder, 'val-private');
  mkdirSync(keys, { mode: 0o700 });
  const plant = async (name: string, owner: string) => {
    const path = join(keys, name);
    const slot = valSlot(path, fakeCrypto('test'));
    assert.ok(await slot.save(owner, Buffer.from(randomUUID()), () => true));
    return { path, before: readFileSync(path) };
  };
  const local = await plant('local.key', SIGNED_OUT_ID);
  const account = await plant('owner.key', 'anna');
  const opened: string[] = [];
  const { openSync } = fs;
  t.mock.method(fs, 'openSync', (...given: Parameters<typeof openSync>) => {
    if (String(given[0]).startsWith(keys)) opened.push(String(given[0]));
    return openSync(...given);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const again = start();
  assert.equal((await roundOf(again)).is, 'on');
  await refuses(again);
  // The app watches the sign-in once in each run, for its first start here.
  for (const person of ['anna', 'ben']) {
    await use(person);
    const state = await roundOf(call);
    assert.equal(state.is, 'off');
    const agreed = {
      round: state.round,
      version: NOTICE_VERSION,
      agreed: true,
    };
    assert.ok((await call('val.accept', agreed)).ok);
    await refuses(call);
    assert.ok(existsSync(join(folder, 'val.json')));
  }
  await use(null);
  assert.equal((await roundOf(call)).is, 'on');
  assert.deepEqual(opened, []);
  for (const { path, before } of [local, account])
    assert.deepEqual(readFileSync(path), before);

  // Turning Val off removes the key of the profile without opening it.
  const { round } = await roundOf(call);
  opened.length = 0;
  assert.deepEqual(await call('val.withdraw', { round, withKey: true }), {
    ok: true,
    value: 'done',
  });
  assert.deepEqual(opened, []);
  assert.equal(existsSync(local.path), false);
  assert.equal((await roundOf(call)).is, 'off');
  assert.deepEqual(touched, []);
  assert.equal(seen.windows.length, windows);
});
