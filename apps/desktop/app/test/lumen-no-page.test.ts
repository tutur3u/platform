import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { app, seen } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { temporary } from './this-mac-help.ts';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const read = (path: string) => readFileSync(path, 'utf8');

/** Every file that the start of the app brings along, types included. */
function broughtBy(first: string): string[] {
  const found = new Set([first]);
  for (const path of found)
    for (const [, name = ''] of read(path).matchAll(
      /(?:from|import\()\s*'(\.[^']*\.c?ts)'/g
    ))
      found.add(resolve(dirname(path), name));
  return [...found].map((path) => relative(SRC, path));
}

test('the engine has no page in any file of the app', () => {
  const brought = broughtBy(join(SRC, 'main/main.ts'));
  assert.ok(brought.length > 100, `${brought.length}`);
  // The last two are only in Canary.
  const known = [
    ...['engine', 'service', 'always', 'fits', 'open-offline', 'refusal'],
    'recovery',
    'recovery-window',
    'fence',
    'trial',
  ];
  const ofLumen = brought.filter((path) => path.startsWith('main/lumen/'));
  assert.ok(ofLumen.includes('main/lumen/service.ts'));
  for (const path of ofLumen)
    assert.ok(
      known.some((name) => path === `main/lumen/${name}.ts`),
      path
    );
  // Nor in one that would be packed without being used.
  for (const name of readdirSync(join(SRC, 'main/lumen')))
    assert.ok(known.includes(name.replace(/\.ts$/, '')), name);
  for (const entry of readdirSync(SRC, { recursive: true })) {
    if (!/\.c?ts$/.test(`${entry}`)) continue;
    const text = read(join(SRC, `${entry}`));
    // Its address with the secret, its own store, and the way it was shown.
    for (const sign of ['#token=', 'persist:lumen', 'showLumen('])
      assert.ok(!text.includes(sign), `${entry}: ${sign}`);
    assert.doesNotMatch(text, /partition:\s*'lumen/, `${entry}`);
  }
});

test('with the engine beside the app, no view belongs to it after the start', async (t) => {
  const folder = temporary(t);
  mkdirSync(join(folder, 'lumen'));
  writeFileSync(join(folder, 'lumen', 'lumen'), '');
  Object.assign(app, { getAppPath: () => join(folder, 'app.asar') });
  await startMain(t);
  await sleep(200);
  assert.ok(seen.contents.length > 0);
  for (const { preferences, url } of seen.contents) {
    assert.doesNotMatch(`${preferences.partition}`, /lumen/i);
    assert.doesNotMatch(url, /127\.0\.0\.1|localhost|#token/);
  }
});
