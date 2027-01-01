import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Kind } from '../src/main/pages/view.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const { stageTable } = await import('../src/main/mira-stage/figure.ts');

const right = Buffer.from('the right figure');
const known = {
  size: right.length,
  sha256: createHash('sha256').update(right).digest('hex'),
};
const refused = { ok: false, why: 'failed' };

/** The real view and the real table, with a small file as the figure. */
async function at(t: test.TestContext, place: string, kind: Kind = 'apps') {
  const root = mkdtempSync(join(tmpdir(), 'mira-stage-page-'));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, 'mira-stage'));
  const path = join(root, 'mira-stage', 'placeholder.vrm');
  writeFileSync(path, right);
  const now = { isOpen: true, isOn: true, looked: () => {} };
  const table = stageTable({
    path,
    known,
    isOn() {
      now.looked();
      return now.isOn;
    },
  });
  const view = createPagesView({
    kind,
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls([table], () => now.isOpen),
    leaves: () => true,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  const contents = seen.contents.at(-1) as FakeContents;
  await view.show(place);
  const ask = (name: string, senderFrame: object | null = contents.mainFrame) =>
    contents.ipc.handlers.get('pages:own')?.({ senderFrame }, name, {});
  return { root, now, contents, ask };
}

test('the page of Chat gets exactly the bytes that were checked', async (t) => {
  const { ask } = await at(t, '/chat');
  assert.deepEqual(await ask('miraStage.on'), { ok: true, value: true });
  const answer = (await ask('miraStage.figure')) as { value: Uint8Array };
  assert.deepEqual(Buffer.from(answer.value), right);
  assert.deepEqual(await ask('miraStage.check'), refused);
});

test('a frame in the page and any other page get nothing', async (t) => {
  const { ask, contents } = await at(t, '/chat');
  const { url } = contents.mainFrame;
  for (const frame of [{ url }, { url: 'https://a.example/' }, null])
    for (const name of ['miraStage.on', 'miraStage.figure'])
      assert.deepEqual(await ask(name, frame), refused);
  for (const place of ['/notes', '/tasks', '/home', '/apps', '/records']) {
    const other = await at(t, place);
    for (const name of ['miraStage.on', 'miraStage.figure'])
      assert.deepEqual(await other.ask(name), refused, place);
  }
  for (const kind of ['settings', 'search'] as const) {
    const over = await at(t, `/${kind}`, kind);
    for (const name of ['miraStage.on', 'miraStage.figure'])
      assert.deepEqual(await over.ask(name), refused, kind);
  }
});

test('while the app is locked it gives nothing, also when the lock comes in between', async (t) => {
  const { now, ask } = await at(t, '/chat');
  now.isOpen = false;
  assert.deepEqual(await ask('miraStage.on'), refused);
  assert.deepEqual(await ask('miraStage.figure'), refused);
  now.isOpen = true;
  // The lock falls after the call has begun and before its answer.
  now.looked = () => {
    now.isOpen = false;
  };
  const answer = await ask('miraStage.figure');
  assert.equal((answer as { ok: boolean }).ok, false);
  assert.equal('value' in (answer as object), false);
});

test('no answer names a folder or repeats a message of the system', async (t) => {
  const { root, now, ask } = await at(t, '/chat');
  rmSync(join(root, 'mira-stage'), { recursive: true });
  const none = await ask('miraStage.figure');
  assert.deepEqual(none, { ok: true, value: null });
  writeFileSync(join(root, 'mira-stage'), 'a file in the place of the folder');
  assert.deepEqual(await ask('miraStage.figure'), none);
  now.isOn = false;
  assert.deepEqual(await ask('miraStage.figure'), {
    ok: false,
    why: 'not-allowed',
  });
});
