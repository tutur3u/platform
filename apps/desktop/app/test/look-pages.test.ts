import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import './window-help.ts';
import type { BaseWindow, WebContents } from 'electron';
import {
  FakeContents,
  BaseWindow as FakeWindow,
  nativeTheme,
  seen,
} from './fake-electron.ts';

const { keepColours } = await import('../src/main/theme/live-style.ts');
const { fileName, lookFiles } = await import('../src/main/theme/files.ts');
const { chosenTextSize, lumenColours, ownColour, plannerColours, useLook } =
  await import('../src/main/theme/theme.ts');
const { FILE_BYTES, firstLook } = await import('../src/shared/theme/look.ts');

const turn = () => new Promise((resolve) => setImmediate(resolve));

test('the usual theme adds nothing, and every other reaches all pages', () => {
  useLook(firstLook());
  assert.equal(ownColour(), '#fffbfa');
  assert.deepEqual([plannerColours(), lumenColours()], ['', '']);
  assert.equal(chosenTextSize(), null);
  useLook({ ...firstLook(), theme: 'matcha', textSize: '110' });
  assert.equal(ownColour(), '#f9fcf7');
  assert.equal(chosenTextSize(), '110');
  assert.match(plannerColours(), /--page: light-dark\(#f9fcf7, #111712\);/);
  assert.match(
    lumenColours(),
    /\n {2}--background: #f9fcf7;[\s\S]+\.dark \{[\s\S]+--background: #111712;/
  );
  for (const css of [plannerColours(), lumenColours()])
    assert.doesNotMatch(css, /url\(|@|https?:|<|undefined/);
  useLook(firstLook());
});

test('light or dark goes to the whole app, once', () => {
  let heard = 0;
  let mode: string = 'system';
  Object.defineProperty(nativeTheme, 'themeSource', {
    configurable: true,
    get: () => mode,
    set: (next: string) => {
      heard += 1;
      mode = next;
    },
  });
  useLook({ ...firstLook(), mode: 'dark' });
  useLook({ ...firstLook(), mode: 'dark', theme: 'rose' });
  assert.deepEqual([mode, heard], ['dark', 1]);
  useLook(firstLook());
  assert.deepEqual([mode, heard], ['system', 2]);
});

test('an open page changes at once, and a page of others never', async () => {
  const contents = new FakeContents({});
  const styles = new Map<string, string>();
  let made = 0;
  Object.assign(contents, {
    insertCSS: async (css: string) => {
      made += 1;
      styles.set(`${made}`, css);
      return `${made}`;
    },
    removeInsertedCSS: async (key: string) => void styles.delete(key),
  });
  let isOurs = false;
  useLook({ ...firstLook(), theme: 'matcha' });
  keepColours(contents as unknown as WebContents, () =>
    isOurs ? plannerColours() : null
  );
  contents.emit('dom-ready');
  await turn();
  assert.equal(styles.size, 0);
  isOurs = true;
  contents.emit('dom-ready');
  await turn();
  assert.equal(styles.size, 1);
  useLook({ ...firstLook(), theme: 'rose' });
  await turn();
  assert.deepEqual([...styles.values()], [plannerColours()]);
  useLook(firstLook());
  await turn();
  assert.equal(styles.size, 0);
  assert.equal(made, 2);
  const listening = nativeTheme.listenerCount('updated');
  contents.emit('destroyed');
  assert.equal(nativeTheme.listenerCount('updated'), listening - 1);
});

test('the name of a file cannot lead anywhere', () => {
  assert.equal(fileName('Trà xanh 2'), 'Trà xanh 2.json');
  assert.equal(fileName('../../x/y'), 'xy.json');
  assert.equal(fileName('***'), 'theme.json');
});

test('only a small, plain file is read', { timeout: 10_000 }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'look-'));
  const before = seen.file;
  t.after(() => {
    seen.file = before;
    rmSync(folder, { recursive: true });
  });
  const window = new FakeWindow() as unknown as BaseWindow;
  const files = lookFiles(() => window);
  const read = (path: string) => {
    seen.file = path;
    return files.open(FILE_BYTES);
  };
  const most = join(folder, 'most.json');
  const over = join(folder, 'over.json');
  const pipe = join(folder, 'pipe.json');
  writeFileSync(most, 'a'.repeat(FILE_BYTES));
  writeFileSync(over, 'a'.repeat(FILE_BYTES + 1));
  execFileSync('/usr/bin/mkfifo', [pipe]);
  assert.equal(await read(most), 'a'.repeat(FILE_BYTES));
  assert.equal(await read(over), 'no-theme');
  assert.equal(await read(folder), 'no-theme');
  assert.equal(await read(join(folder, 'gone.json')), 'no-theme');
  assert.equal(await read(pipe), 'no-theme');
  assert.equal(await read(''), null);
  assert.equal(await lookFiles(() => null).open(FILE_BYTES), null);
});
