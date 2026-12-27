import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
  use.belongsTo('anna');
  assert.deepEqual(use.mostUsed(null), BAR_APPS);
  for (const app of ['mail', 'docs', 'mail', 'mail'] as const)
    use.opened(app, 'personal');
  // Three visits, but the last two are one.
  const saved = readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(saved).workspaces, {
    personal: { mail: 2, docs: 1 },
  });
  assert.ok(!saved.includes('anna'));
  assert.deepEqual(new AppUse(file).mostUsed(null).slice(0, 3), [
    'mail',
    'docs',
    'platform',
  ]);
  // Another workspace has habits of its own.
  assert.equal(use.visited('mail', null), true);
  assert.equal(use.visited('mail', 'w1'), false);
  assert.deepEqual(use.mostUsed('w1'), BAR_APPS);
  writeFileSync(
    file,
    '{"owner":"x","workspaces":{"personal":{"mail":"9","evil":5,"docs":-1,"tasks":1e99},"w1":7}}'
  );
  assert.deepEqual(new AppUse(file).mostUsed(null), BAR_APPS);
  writeFileSync(file, 'null');
  assert.deepEqual(new AppUse(file).mostUsed(null), BAR_APPS);
});

test('nobody inherits the habits of another person', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'app-use-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, 'app-use.json');
  const anna = () => {
    const use = new AppUse(file);
    use.belongsTo('anna');
    use.opened('mail', null);
    return new AppUse(file);
  };
  /** A new start of the app: the same person, another one, nobody. */
  const again = anna();
  again.belongsTo('anna');
  assert.equal(again.visited('mail', null), true);
  const ben = anna();
  ben.belongsTo('ben');
  assert.equal(ben.visited('mail', null), false);
  assert.equal(existsSync(file), false);
  const nobody = anna();
  nobody.belongsTo(null);
  assert.equal(nobody.visited('mail', null), false);
  assert.equal(existsSync(file), false);
  // Without a person, nothing is written. Signing in starts from nothing.
  nobody.opened('docs', null);
  assert.equal(existsSync(file), false);
  nobody.belongsTo('ben');
  assert.equal(nobody.visited('docs', null), false);
  // Version 0.1.3 wrote no mark, so nobody knows whose counts these are.
  const before = join(folder, 'version-013.json');
  writeFileSync(before, '{"personal":{"mail":9}}');
  const old = new AppUse(before);
  assert.equal(old.visited('mail', null), false);
});

test('recent habits weigh more than old ones', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'app-use-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const use = new AppUse(join(folder, 'app-use.json'));
  use.belongsTo('anna');
  for (let i = 0; i < 400; i += 1) use.opened(i % 2 ? 'mail' : 'docs', 'w1');
  for (let i = 0; i < 300; i += 1) use.opened(i % 2 ? 'tasks' : 'drive', 'w1');
  const [first] = use.mostUsed('w1');
  assert.ok(first === 'tasks' || first === 'drive');
});

test('only the workspaces used last are remembered', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'app-use-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const use = new AppUse(join(folder, 'app-use.json'));
  use.belongsTo('anna');
  for (let i = 0; i < 25; i += 1) use.opened('mail', `w${i}`);
  assert.equal(use.visited('mail', 'w4'), false);
  assert.equal(use.visited('mail', 'w5'), true);
  assert.equal(use.visited('mail', 'w24'), true);
});

test('local history stays separate from the team site and follows the account', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'local-history-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'app-use.json');
  const first = new AppUse(file);
  first.belongsTo('anna');
  first.opened('docs', 'w1');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.workspaces.w1 = { lumen: 8, research: 10, docs: 1 };
  const input = JSON.stringify(saved);
  writeFileSync(file, input);
  const use = new AppUse(file);
  use.belongsTo('anna');
  assert.equal(use.recentLumen('w1'), true);
  assert.equal(use.recentLumen('w2'), false);
  assert.equal(use.mostUsed('w1')[0], 'docs');
  assert.equal(use.visited('chat', 'w1'), false);
  assert.equal(readFileSync(file, 'utf8'), input);
  use.belongsTo('ben');
  assert.equal(use.recentLumen('w1'), false);
});
