import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { SyncView } from '../src/main/synced/route.ts';
import { statusOf, SyncBar } from '../src/page/syncbar.ts';
import { syncText } from '../src/page/synctext.ts';
import { app, page, put } from './fake-page.ts';

Object.assign(document, { hasFocus: () => false });
const TEAM = '33333333-3333-4333-8333-333333333333';
const view: SyncView = {
  news: 1,
  person: 'An (test)',
  people: [
    { id: 'an', name: 'An (test)' },
    { id: 'binh', name: 'Bình (test)' },
  ],
  at: TEAM,
  places: [{ id: TEAM, name: 'Test team', isReady: true }],
  connection: 'online',
  isSyncing: false,
  isOffline: false,
  waiting: 0,
  problems: [],
};
const never = new Promise<never>(() => {});

/** The bar over a screen that does what the test says. */
async function aBar(first: SyncView, more: object = {}) {
  const done: string[] = [];
  const screen = {
    openId: null as string | null,
    save: async () => true,
    close: async () => void (screen.openId = null),
    open: async (id: string) => void done.push(`open ${id}`),
    show: async (at: string) => void done.push(`show ${at}`),
    refresh: async () => void done.push('refresh'),
    ...more,
  };
  app.asked.length = 0;
  app.answers = { sync: { ok: true, value: first }, syncAfter: never };
  const bar = new SyncBar(page, screen);
  const root = put(bar.root);
  assert.equal(root.hidden, true, 'nothing of it before the app says so');
  bar.start();
  await wait(5);
  const press = async (key: string) => {
    root.find('data-key', key).dispatchEvent(new Event('click'));
    await wait(5);
  };
  const asked = () => app.asked.map(({ name }) => name);
  return { bar, root, screen, done, press, asked };
}
const said = (root: Awaited<ReturnType<typeof aBar>>['root']) =>
  root.all().map(({ textContent }) => textContent);

test('it says in both languages how the sync is doing', () => {
  for (const language of ['en', 'vi'] as const) {
    const t = syncText(language);
    const all = [
      statusOf(view, t),
      statusOf({ ...view, waiting: 2 }, t),
      statusOf({ ...view, connection: 'offline' }, t),
      statusOf({ ...view, isOffline: true, waiting: 1 }, t),
      statusOf({ ...view, connection: 'sign-in' }, t),
      statusOf({ ...view, connection: 'update' }, t),
      statusOf({ ...view, at: 'other' }, t),
    ];
    assert.equal(new Set(all).size, all.length);
    assert.ok(all.every(Boolean));
  }
});

test('it says that all of it is simulated, and offers a sync', async () => {
  const { root, press, asked } = await aBar(view);
  assert.equal(root.hidden, false);
  assert.ok(said(root).includes(syncText('en').test));
  await press('sync-now');
  assert.ok(asked().includes('syncNow'));
});

test('text that can’t be saved keeps the person where they are', async () => {
  const { press, asked, done } = await aBar(view, { save: async () => false });
  await press('sync-out');
  assert.ok(!asked().includes('syncSignOut'));
  assert.ok(!done.includes('show open'));
});

test('a sign-out that did not happen says so', async () => {
  const { root, press } = await aBar({ ...view, waiting: 2 });
  app.answers.syncSignOut = {
    ok: true,
    value: { is: 'unsent', connection: 'offline', waiting: 2, choices: 0 },
  };
  await press('sync-out');
  assert.ok(said(root).includes(syncText('en').notSignedOut(2)));
});

test('a conflict shows both versions, and sends the choice', async () => {
  const conflict = {
    ...{ id: TEAM, is: 'conflict' as const, why: null, kind: 'task' as const },
    ...{ part: 'name', name: 'Rice' },
    mine: { name: 'Rice' },
    theirs: { name: 'Noodles', description: 'not the point' },
  };
  const { root } = await aBar({ ...view, problems: [conflict] });
  const texts = said(root);
  assert.ok(texts.includes('Rice') && texts.includes('Noodles'));
  assert.ok(!texts.some((text) => text.includes('not the point')));
  const keep = root
    .all()
    .find((one) => one.textContent === 'Keep the other one');
  keep?.dispatchEvent(new Event('click'));
  await wait(5);
  assert.deepEqual(app.asked.find(({ name }) => name === 'syncChoose')?.value, {
    change: TEAM,
    keep: 'theirs',
  });
});

test('an open task that changed elsewhere is opened anew, unless somebody is in it', async () => {
  for (const isInIt of [false, true]) {
    Object.assign(document, { hasFocus: () => isInIt });
    app.answer = { ok: true, value: true };
    const { done } = await aBar(view, { openId: 'rice' });
    assert.equal(done.includes('open rice'), !isInIt);
  }
  app.answer = { ok: true, value: null };
  Object.assign(document, { hasFocus: () => false });
});
