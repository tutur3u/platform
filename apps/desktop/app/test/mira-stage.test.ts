import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LabsFile, labsTable } from '../src/main/labs/labs-file.ts';
import { PLACEHOLDER, stageTable } from '../src/main/mira-stage/figure.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { type Lab, LABS_HERE } from '../src/shared/labs.ts';
import { CHANNEL } from '../src/shared/news/entries.ts';

const right = Buffer.from('the right figure');
const known = {
  size: right.length,
  sha256: createHash('sha256').update(right).digest('hex'),
};
const page = { project: null, isCurrent: () => true };
const notAllowed = { ok: false, why: 'not-allowed' };

function start(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'mira-stage-'));
  t.after(() => rmSync(root, { recursive: true }));
  const path = join(root, 'mira-stage', 'placeholder.vrm');
  mkdirSync(join(root, 'mira-stage'));
  const now = { isOn: true };
  const table = stageTable({ path, known, isOn: () => now.isOn });
  const calls = createOwnCalls([table], () => true);
  const ask = (name: string, value: unknown = {}) =>
    calls(name, value, { wasClicked: () => false, page });
  return { root, path, now, ask };
}

test('only the exact file is handed on', async (t) => {
  const { path, ask } = start(t);
  writeFileSync(path, right);
  assert.deepEqual(await ask('miraStage.check'), { ok: true, value: 'ready' });
  const answer = await ask('miraStage.figure');
  assert.ok(answer.ok && answer.value instanceof Uint8Array);
  assert.deepEqual(Buffer.from(answer.value), right);
});

test('a missing file is told apart from a wrong one, and neither is handed on', async (t) => {
  const { root, path, ask } = start(t);
  const both = async (check: string) => {
    assert.deepEqual(await ask('miraStage.check'), { ok: true, value: check });
    assert.deepEqual(await ask('miraStage.figure'), { ok: true, value: null });
  };
  await both('missing');
  // The same size with one other letter, then shorter and longer.
  for (const text of ['the wrong figure', 'the right', 'the right figure!']) {
    writeFileSync(path, text);
    await both('damaged');
  }
  rmSync(path);
  mkdirSync(path);
  await both('damaged');
  rmSync(path, { recursive: true });
  // A pipe that nobody writes to would hold up whoever waits for it.
  execFileSync('mkfifo', [path]);
  await both('damaged');
  rmSync(path);
  writeFileSync(join(root, 'other'), right);
  symlinkSync(join(root, 'other'), path);
  await both('damaged');
  // The right file, but in a folder that lies elsewhere.
  rmSync(join(root, 'mira-stage'), { recursive: true });
  mkdirSync(join(root, 'elsewhere'));
  writeFileSync(join(root, 'elsewhere', 'placeholder.vrm'), right);
  symlinkSync(join(root, 'elsewhere'), join(root, 'mira-stage'));
  await both('damaged');
  rmSync(join(root, 'mira-stage'));
  await both('missing');
});

test('while the switch is off, the file is not read for anybody', async (t) => {
  const { path, now, ask } = start(t);
  writeFileSync(path, right);
  now.isOn = false;
  assert.deepEqual(await ask('miraStage.on'), { ok: true, value: false });
  assert.deepEqual(await ask('miraStage.figure'), notAllowed);
  assert.deepEqual(await ask('miraStage.check'), notAllowed);
  now.isOn = true;
  assert.deepEqual(await ask('miraStage.on'), { ok: true, value: true });
});

test('only Dev offers the switch, and a build without it stays off whatever was chosen before', async (t) => {
  assert.equal(LABS_HERE.includes('stage'), CHANNEL === 'dev');
  const { root, path } = start(t);
  writeFileSync(path, right);
  const chosen = join(root, 'labs.json');
  const build = (here: readonly Lab[]) => {
    const labs = new LabsFile(chosen, undefined, here);
    const table = stageTable({ path, known, isOn: () => labs.isOn('stage') });
    const calls = createOwnCalls([labsTable(labs), table], () => true);
    return (name: string, value: unknown = {}) =>
      calls(name, value, { wasClicked: () => false, page });
  };
  // Nobody has chosen anything yet.
  assert.deepEqual(await build(['stage'])('miraStage.figure'), notAllowed);
  writeFileSync(chosen, '{"stage":true}');
  const without = build(['search', 'home']);
  assert.deepEqual(await without('miraStage.on'), { ok: true, value: false });
  assert.deepEqual(await without('miraStage.figure'), notAllowed);
  assert.deepEqual(await without('miraStage.check'), notAllowed);
  const turnOn = { lab: 'stage', on: true };
  assert.deepEqual(await without('labs.set', turnOn), notAllowed);
  // The same choice counts where the build has it.
  assert.equal((await build(['stage'])('miraStage.figure')).ok, true);
});

test('a page can name no other file', async (t) => {
  const { root, ask } = start(t);
  writeFileSync(join(root, 'other'), right);
  const answer = await ask('miraStage.figure', { path: join(root, 'other') });
  assert.deepEqual(answer, { ok: true, value: null });
});

test('only Chat gets the figure, and only Settings checks it', () => {
  const chat = (name: string) => mayAsk('apps', 'chat', name, {}, 'chat');
  assert.equal(chat('miraStage.on'), true);
  assert.equal(chat('miraStage.figure'), true);
  for (const name of ['miraStage.check', 'miraStage.other', 'MiraStage.on'])
    assert.equal(chat(name), false, name);
  for (const app of ['notes', 'tasks', 'home', 'apps'] as const)
    for (const name of ['miraStage.on', 'miraStage.figure'])
      assert.equal(mayAsk('apps', app, name, {}, app), false, app);
  const settings = (name: string) => mayAsk('settings', 'settings', name, {});
  assert.equal(settings('miraStage.check'), true);
  assert.equal(settings('miraStage.figure'), false);
});

test('the placeholder is the file that was read and measured', () => {
  assert.deepEqual(PLACEHOLDER, {
    size: 1_703_260,
    sha256: 'e55db545f60226c236371e8c4c146f15e6f567ab40a680e6f0f7c58086c25a33',
  });
});

test('no file of a figure is part of the app or of what a build wrote', () => {
  const app = new URL('../', import.meta.url).pathname;
  const parts = [app, join(app, 'pages')].flatMap((folder) =>
    readdirSync(folder, { withFileTypes: true })
      .filter((one) => one.isDirectory())
      .filter(({ name }) => !['node_modules', 'pages'].includes(name))
      .map(({ name }) => join(folder, name))
  );
  assert.ok(parts.includes(join(app, 'src')));
  const files = parts.flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => !name.includes('node_modules'))
      .map((name) => join(folder, name))
  );
  assert.ok(files.length > 1_000, `${files.length}`);
  const figures = files.filter(
    (file) =>
      /\.(?:vrm|vrma|glb|gltf)$/i.test(file) ||
      statSync(file, { throwIfNoEntry: false })?.size === PLACEHOLDER.size
  );
  assert.deepEqual(figures, []);
});
