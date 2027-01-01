import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { app, FakeElement, page } from './fake-page.ts';

/** Home draws much that has nothing to do with it, and is not in front here. */
const HOME = `data:text/javascript,export class Home {
  parts() { return []; }
  setState() {}
  canUpdate() { return true; }
  async settled() { return true; }
  async save() { return true; }
  async refresh() {}
}`;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === './home.ts'
      ? { url: HOME, format: 'module', shortCircuit: true }
      : next(specifier, context),
});
const TASK = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';
const { t } = page;
const heard: Record<string, (...given: never[]) => void> = {};
const root = new FakeElement('div');

/** The whole page of the planner, as the app starts it, with its Calendar. */
async function start() {
  Object.assign(document, {
    documentElement: { lang: 'en' },
    visibilityState: 'visible',
    addEventListener() {},
    title: '',
  });
  Object.assign(document.body, {
    append: (one: FakeElement) => root.append(one),
  });
  Object.assign(window.mac, {
    side: {
      show() {},
      onAsk() {},
      onEvent: (event: () => void) => (heard.side = event),
    },
    onChange: (change: () => void) => (heard.change = change),
    onSave() {},
  });
  // Its minute would keep the test from ending.
  const { setInterval: before } = globalThis;
  globalThis.setInterval = (() => 0) as unknown as typeof setInterval;
  app.answers.state = {
    ok: true,
    value: {
      ...{ screen: 'calendar', signedIn: false, note: null },
      choices: app.choices,
    },
  };
  app.answers.events = { ok: true, value: [] };
  await import('../src/page/start.ts');
  globalThis.setInterval = before;
  await settle();
}
const settle = async () => {
  for (let round = 0; round < 20; round += 1) await tick();
};
const heading = () => root.querySelector('h1')?.textContent;
const asked = (name: string) =>
  app.asked.filter((one) => one.name === name).map(({ value }) => value);

test('what was deleted in the Calendar comes back in the Calendar', async () => {
  await start();
  const month = heading();
  assert.notEqual(month, t.trash);
  const row = { deleted_at: Date.now() };
  app.answers.trash = {
    ok: true,
    value: [
      { ...row, kind: 'event', id: EVENT, name: 'Dentist' },
      { ...row, kind: 'task', id: TASK, name: 'Rice' },
    ],
  };
  root.find('data-key', 'trash').click();
  await settle();
  // Tasks has a page of its own, which shows no events, so it isn't opened.
  assert.deepEqual(asked('show'), []);
  assert.equal(heading(), t.trash);
  assert.ok(root.find('aria-label', `${t.putBack}: Dentist`));

  app.answers.trash = { ok: true, value: [] };
  root.find('data-key', EVENT).click();
  await settle();
  assert.deepEqual(asked('bringBack'), [{ kind: 'event', id: EVENT }]);
  assert.ok(root.all().some((one) => one.textContent === t.trashEmpty));

  root.find('data-key', 'back').click();
  await settle();
  assert.equal(heading(), month);
});

test('a refused return says so, and a failed look is no empty trash', async () => {
  app.asked.length = 0;
  app.answers.trash = {
    ok: true,
    value: [{ kind: 'event', id: EVENT, name: 'Trip', deleted_at: Date.now() }],
  };
  root.find('data-key', 'trash').click();
  await settle();
  app.answers.bringBack = { ok: false, why: 'disk-full' };
  root.find('data-key', EVENT).click();
  await settle();
  assert.ok(root.all().some((one) => one.textContent === t.failDisk));
  assert.ok(root.find('data-key', EVENT));
  delete app.answers.bringBack;
  app.answers.trash = { ok: false, why: 'failed' };
  heard.change?.();
  await settle();
  assert.ok(root.find('data-key', EVENT));
  assert.ok(!root.all().some((one) => one.textContent === t.trashEmpty));
  // Something of the Calendar in the sidebar closes the trash.
  (heard.side as unknown as (event: object, number: null) => void)(
    { is: 'do', action: 'add' },
    null
  );
  await settle();
  assert.notEqual(heading(), t.trash);
});
