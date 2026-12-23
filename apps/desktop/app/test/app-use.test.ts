import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { BAR_APPS } from '../src/main/app-bar.ts';
import { AppUse } from '../src/main/app-use.ts';

test('the most used apps come first, also after a restart', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'app-use-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, 'app-use.json');
  const use = new AppUse(file);
  assert.deepEqual(use.mostUsed(null), BAR_APPS);
  for (const app of ['mail', 'docs', 'mail', 'mail'] as const)
    use.opened(app, 'personal');
  // Three visits, but the last two are one.
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    personal: { mail: 2, docs: 1 },
  });
  assert.deepEqual(new AppUse(file).mostUsed(null).slice(0, 3), [
    'mail',
    'docs',
    'platform',
  ]);
  // Another workspace has habits of its own.
  assert.equal(use.visited('mail', null), true);
  assert.equal(use.visited('mail', 'w1'), false);
  assert.deepEqual(use.mostUsed('w1'), BAR_APPS);
  use.clear();
  assert.deepEqual(new AppUse(file).mostUsed(null), BAR_APPS);
  writeFileSync(
    file,
    '{"personal":{"mail":"9","evil":5,"docs":-1,"tasks":1e99},"w1":7}'
  );
  assert.deepEqual(new AppUse(file).mostUsed(null), BAR_APPS);
  writeFileSync(file, 'null');
  assert.deepEqual(new AppUse(file).mostUsed(null), BAR_APPS);
});

test('recent habits weigh more than old ones', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'app-use-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const use = new AppUse(join(folder, 'app-use.json'));
  for (let i = 0; i < 400; i += 1) use.opened(i % 2 ? 'mail' : 'docs', 'w1');
  for (let i = 0; i < 300; i += 1) use.opened(i % 2 ? 'tasks' : 'drive', 'w1');
  const [first] = use.mostUsed('w1');
  assert.ok(first === 'tasks' || first === 'drive');
});

test('only the workspaces used last are remembered', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'app-use-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const use = new AppUse(join(folder, 'app-use.json'));
  for (let i = 0; i < 25; i += 1) use.opened('mail', `w${i}`);
  assert.equal(use.visited('mail', 'w4'), false);
  assert.equal(use.visited('mail', 'w5'), true);
  assert.equal(use.visited('mail', 'w24'), true);
});
