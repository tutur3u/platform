import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mayAsk } from '../src/main/pages/apart.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { visionTable } from '../src/main/vision/table.ts';
import { APART_APPS } from '../src/shared/apps/apart.ts';
import { PHOTO } from '../src/shared/vision/board.ts';
import { VISION_CALLS } from '../src/shared/vision/calls.ts';
import type { Converted } from '../src/shared/vision/heic.ts';
import { boards, goal, photo, textOf, uuid } from './vision-help.ts';

const A = uuid(100);
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff);
const HEIC = new Uint8Array(
  Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1')
);
function page(t: TestContext) {
  const all = boards(t);
  const vision = all.start();
  const lock = { isOpen: true, wasClicked: false };
  /** What was given to macOS, and what it answers. */
  const given: Uint8Array[] = [];
  const system = { answer: async (): Promise<Converted> => ({ bytes: JPEG }) };
  const table = visionTable(vision, (bytes) => {
    given.push(bytes);
    return system.answer();
  });
  const calls = createOwnCalls([table], () => lock.isOpen);
  const ask = (name: string, value: unknown = {}) =>
    calls(name, value, {
      wasClicked: () => lock.wasClicked,
      page: { isCurrent: () => true } as never,
    });
  return { ...all, vision, lock, ask, given, system };
}
const value = (answer: { ok: boolean; value?: unknown }) => {
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.value as never;
};
const FAILED = { ok: false, why: 'failed' };

test('the page adds, changes, finds, deletes and brings back a board', async (t) => {
  const { ask, lock } = page(t);
  assert.deepEqual(value(await ask('vision.state')), { is: 'ready' });
  assert.deepEqual(value(await ask('vision.boards')), []);
  assert.equal(value(await ask('vision.read', { id: A })), null);
  const fields = { title: 'My year', content: textOf(goal(1)) };
  const added: { changed_at: number; parent: null } = value(
    await ask('vision.add', { id: A, fields })
  );
  assert.equal(added.parent, null);
  const next: { changed_at: number } = value(
    await ask('vision.changeSeen', {
      id: A,
      fields: { title: 'Ours' },
      seen: added.changed_at,
    })
  );
  assert.ok(next.changed_at > added.changed_at);
  const late = { id: A, fields: { title: 'x' }, seen: added.changed_at };
  assert.deepEqual(await ask('vision.changeSeen', late), {
    ok: false,
    why: 'changed',
  });
  assert.deepEqual(value(await ask('vision.find', { typed: 'ours' })), [
    { id: A, name: 'Ours', line: 'Goal 1' },
  ]);
  assert.equal(value(await ask('vision.remove', { id: A })), 0);
  assert.equal((value(await ask('vision.trash')) as unknown[]).length, 1);
  assert.equal(value(await ask('vision.bringBack', { id: A })), null);
  value(await ask('vision.remove', { id: A }));
  // For good only with a click just before.
  assert.deepEqual(await ask('vision.erase', { id: A }), FAILED);
  lock.wasClicked = true;
  value(await ask('vision.erase', { id: A }));
  assert.deepEqual(value(await ask('vision.trash')), []);
});

test('a photo goes in as bytes and comes back as text', async (t) => {
  const { ask } = page(t);
  const bytes = new Uint8Array(photo('hill'));
  const { id }: { id: string } = value(await ask('vision.addPhoto', { bytes }));
  assert.deepEqual(value(await ask('vision.photos', { ids: [id] })), [
    { id, data: photo('hill').toString('base64') },
  ]);
  const svg = new TextEncoder().encode('<svg onload="x()"></svg>');
  assert.deepEqual(await ask('vision.addPhoto', { bytes: svg }), {
    ok: false,
    why: 'not-allowed',
    field: 'photo',
  });
});

test('macOS gets a HEIC photo and nothing else, one at a time', async (t) => {
  const { ask, given, lock, system, vision } = page(t);
  const convert = (bytes: unknown) => ask('vision.convertPhoto', { bytes });
  assert.deepEqual(value(await convert(HEIC)), { bytes: JPEG });
  assert.equal(given.length, 1);
  const large = new Uint8Array(PHOTO.file + 1);
  large.set(HEIC);
  for (const bytes of [JPEG, photo(), large, '/etc/hosts', null])
    assert.deepEqual(await convert(bytes), FAILED);
  assert.equal(given.length, 1);
  system.answer = async () => ({ why: 'unreadable' });
  assert.deepEqual(value(await convert(HEIC)), { why: 'unreadable' });
  const { promise, resolve } = Promise.withResolvers<Converted>();
  system.answer = () => promise;
  const slow = convert(HEIC);
  assert.deepEqual(await convert(HEIC), FAILED);
  assert.equal(given.length, 3);
  // Locked meanwhile: the page doesn't get the photo.
  lock.isOpen = false;
  resolve({ bytes: JPEG });
  assert.ok(!(await slow).ok);
  assert.deepEqual(await convert(HEIC), FAILED);
  assert.equal(given.length, 3);
  lock.isOpen = true;
  assert.ok((await convert(HEIC)).ok);
  // Nothing is kept by this.
  assert.equal(vision.store, null);
});

test('anything else than the agreed values is refused, and makes no file', async (t) => {
  const { ask, vision } = page(t);
  const fields = { title: '', content: textOf() };
  for (const [name, given] of [
    ['vision.state', { more: 1 }],
    ['vision.read', { id: '../a' }],
    ['vision.add', { id: 'x', fields }],
    ['vision.add', { id: A, fields: { ...fields, archived: 0 } }],
    ['vision.add', { id: A, fields, kind: 'task' }],
    ['vision.changeSeen', { id: A, fields: { title: 1 }, seen: 1 }],
    ['vision.photos', { ids: Array.from({ length: 7 }, (_, n) => uuid(n)) }],
    ['vision.photos', { ids: 'all' }],
    ['vision.addPhoto', { bytes: '/etc/hosts' }],
    ['vision.addPhoto', { bytes: new Uint8Array(PHOTO.bytes + 1) }],
    ['vision.find', { typed: 'x'.repeat(300) }],
    ['vision.goBack', { from: '../..', number: 1 }],
  ] as const)
    assert.deepEqual(await ask(name, given), FAILED, name);
  assert.equal(vision.store, null);
  const long = { title: '', content: 'x'.repeat(1_000_001) };
  assert.deepEqual(await ask('vision.add', { id: A, fields: long }), {
    ok: false,
    why: 'not-allowed',
    field: 'content',
  });
});

test('while the app is locked nothing is read or written', async (t) => {
  const { ask, lock, vision } = page(t);
  lock.isOpen = false;
  const fields = { title: '', content: textOf() };
  assert.deepEqual(await ask('vision.add', { id: A, fields }), FAILED);
  lock.isOpen = true;
  // Locked while the file was still being made.
  const answer = ask('vision.add', { id: A, fields });
  lock.isOpen = false;
  assert.deepEqual(await answer, FAILED);
  lock.isOpen = true;
  assert.deepEqual(value(await ask('vision.boards')), []);
  assert.deepEqual(vision.store?.boards() ?? [], []);
});

test('no page but Vision Board reaches the boards', () => {
  for (const name of VISION_CALLS) {
    assert.ok(mayAsk('apps', 'vision', name, {}), name);
    for (const app of [...APART_APPS, 'notes', 'chat', 'home', 'team'] as const)
      if (app !== 'vision') assert.ok(!mayAsk('apps', app, name, {}), app);
    assert.ok(!mayAsk('settings', 'settings', name, {}));
    assert.ok(!mayAsk('search', 'search', name, {}));
  }
  for (const [name, value] of [
    ['read', { kind: 'task', id: A }],
    ['boards', {}],
    ['habits.read', {}],
    ['saveFile', { kind: 'png' }],
    ['apps.openShop', {}],
  ] as const)
    assert.ok(!mayAsk('apps', 'vision', name, value), name);
});
