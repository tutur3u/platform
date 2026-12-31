import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { MESSAGE_URL } from '../src/main/this-mac/files.ts';
import { FirstStart } from '../src/main/this-mac/first-start.ts';
import { messageText } from '../src/main/this-mac/message-text.ts';
import { welcome } from '../src/main/this-mac/welcome.ts';
import { own } from './fake-electron.ts';
import { aMac, temporary } from './this-mac-help.ts';
import { openWindow, tick } from './window-help.ts';

async function entry(t: test.TestContext, planner: boolean) {
  const path = join(temporary(t), 'started');
  const first = new FirstStart(path, planner);
  const mac = await aMac(t);
  const window = await openWindow(t, null, undefined, null, mac, null, first);
  const views = window.own();
  const page = views.find(({ url }) => url === MESSAGE_URL);
  assert.ok(page?.visible);
  const response = await own.protocol.answer?.({ url: MESSAGE_URL });
  assert.ok(response);
  const body = await response.text();
  assert.doesNotMatch(body, /Your assistant Mira|Open Mira|Lumen/);
  const buttons = [...body.matchAll(/data-do="(.*?)"/g)].map(([, key]) => key);
  assert.deepEqual(buttons, planner ? ['sign-in', 'start'] : ['sign-in']);

  const click = async (name: string) => {
    page.ipc.emit('this-mac:do', { senderFrame: page.mainFrame }, name, []);
    await tick();
  };
  const ignored = async (name: string) => {
    await click(name);
    assert.equal(first.isDone, false, name);
    assert.equal(existsSync(path), false, name);
    assert.equal(window.web().length, 0, name);
    assert.deepEqual(window.own(), views, name);
    assert.ok(page.visible, name);
  };
  await ignored('lumen');
  await ignored('lumen:0');
  return { ...window, click, ignored, path };
}

test('only the visible local choice can complete Welcome', async (t) => {
  const { app, click, path, web } = await entry(t, true);
  await click('start');
  assert.ok(existsSync(path));
  assert.equal(app.desk().screen, 'home');
  assert.equal(web().length, 0);
});

test('Welcome with sign-in alone ignores both local actions', async (t) => {
  const { click, ignored, path, web } = await entry(t, false);
  await ignored('start');
  await click('sign-in');
  assert.equal(web().length, 1);
  assert.equal(existsSync(path), false);
});

test('a Lumen preview beside the planner is never a button', () => {
  for (const language of ['en', 'vi'] as const) {
    const { body, actions } = welcome(messageText(language), {
      signIn() {},
      start() {},
      openLumen() {},
    });
    assert.doesNotMatch(body, /data-do="lumen"/);
    assert.equal(Object.hasOwn(actions, 'lumen'), false);
    assert.ok(Object.hasOwn(actions, 'start'));
  }
});
