// test/smoke.sh against a stand-in app (test/fixtures/smoke-fake-app.ts): the
// run must keep the keychain off for every Lumen process and stop before any
// data is written when the app is not in the expected safe state.
import { afterEach, expect, test } from 'bun:test';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporaryHome } from './helpers';
import { runSmoke, safe, smoke } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
const safeKeys = safe.keys;
const safeMeta = safe.meta;
const keyList = safe.keyList;
const fakeRepo = (state: Record<string, unknown>, smokeScript = smoke) => runSmoke(cleanups, state, smokeScript);

function expectStoppedBeforeData(result: ReturnType<typeof fakeRepo>, reason: string) {
  expect(result.code).toBe(1);
  expect(result.output).toContain(reason);
  expect(result.output).toContain('preflight failed: stopping before any data is written');
  expect(result.output).not.toContain('== [en] 3');
  expect(result.output).not.toContain('== [en] 4');
  for (const request of result.requests) expect(['GET /', 'GET /api/keys', 'GET /api/meta']).toContain(request);
  // Every Lumen process saw LUMEN_KEYCHAIN=off, and the key file was chosen before the app started.
  expect(result.runs.map((run) => [run.argv?.join(' '), run.keychain])).toEqual([
    ['install.sh', 'off'],
    ['keys store file', 'off'],
    ['start --port 0 --no-open', 'off'],
  ]);
  expect(result.token).toBeTruthy();
  expect(result.output).not.toContain(result.token as string);
}

test('the smoke stops before step 3 when the app reports the keychain on', () => {
  const result = fakeRepo({ keys: { ...safeKeys, keychain: 'on' } });
  expectStoppedBeforeData(result, 'keychain is on, not off');
}, 30_000);

test('the smoke stops before step 3 when a real provider is ready', () => {
  const meta = { ...safeMeta, providers: [{ id: 'sample', ready: true }, { id: 'openai', ready: true }] };
  const result = fakeRepo({ meta });
  expectStoppedBeforeData(result, 'ready sources: sample, openai');
}, 30_000);

test('the smoke stops before step 3 when keys are kept in the keychain', () => {
  const result = fakeRepo({ keys: { ...safeKeys, store: 'keychain' } });
  expectStoppedBeforeData(result, 'key store is keychain, not file');
}, 30_000);

test('the smoke stops before step 3 when a key is set', () => {
  const keys = { ...safeKeys, keys: [{ ...keyList[0], set: true }, keyList[1]] };
  const result = fakeRepo({ keys });
  expectStoppedBeforeData(result, 'keys set: openai');
}, 30_000);

test('the smoke goes on past the preflight when the app is in the safe state', () => {
  const result = fakeRepo({});
  expect(result.output).toContain('PASS  2 keychain off, key file, no key set, only sample ready  (keychain off)');
  expect(result.output).toContain('LUMEN_KEYCHAIN=off (source: ');
  expect(result.requests).toContain('POST /api/collections');
  expect(result.runs.every((run) => run.keychain === 'off')).toBe(true);
  expect(result.output).not.toContain(result.token as string);
}, 30_000);

test('every Lumen process in the smoke starts from LUMEN_ENV, which turns the keychain off', () => {
  const source = [smoke, join(import.meta.dir, 'smoke-process.sh')].map((path) => readFileSync(path, 'utf8')).join('\n');
  const launches = source.split('\n').filter((line) => /\benv -i\b/.test(line) && !line.trimStart().startsWith('#'));
  // The one other `env -i` runs the browser check script, never Lumen. (The curl function has its own.)
  const others = launches.filter(
    (line) => !line.includes('env -i "${LUMEN_ENV[@]}"') && !line.includes('"$CURL_BIN"')
  );
  expect(others).toHaveLength(1);
  expect(others[0]).toMatch(/^\s*env -i HOME="\$CLEAN_HOME" PATH="\$CLEAN_PATH" TMPDIR=/);
  expect(source).toMatch(/LUMEN_ENV=\([^)]*\bLUMEN_KEYCHAIN=off\)/);
  expect(source).not.toMatch(/\bsecurity\s|Bun\.secrets/);
});

test('the smoke refuses to launch anything when LUMEN_ENV does not turn the keychain off', () => {
  const temporary = temporaryHome();
  cleanups.push(temporary.cleanup);
  const altered = join(temporary.home, 'smoke.sh');
  copyFileSync(join(import.meta.dir, 'smoke-process.sh'), join(temporary.home, 'smoke-process.sh'));
  writeFileSync(altered, readFileSync(smoke, 'utf8').replace('LUMEN_KEYCHAIN=off)', 'LUMEN_KEYCHAIN=on)'));
  const result = fakeRepo({}, altered);
  expect(result.code).toBe(1);
  expect(result.output).toContain('refusing: LUMEN_ENV must set LUMEN_KEYCHAIN=off exactly once');
  expect(result.calls).toEqual([]);
});
