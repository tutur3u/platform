import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, seen, started } from './fake-electron.ts';
import { startMain } from './main-help.ts';

test('"Restart Tuturuuu" opens the app again only if nobody stays', async (t) => {
  const open = () => seen.windows.filter((window) => !window.destroyed);
  Object.assign(app, {
    // As Electron does it: windows first, then the last event.
    quit() {
      app.emit('before-quit');
      if (open().length > 0) return open().forEach((window) => window.close());
      app.emit('will-quit', { defaultPrevented: false, preventDefault() {} });
    },
  });
  // Its planner stays closed, and the page about that has the button.
  await startMain(t, { NODE_COMPILE_CACHE: '/made-up' });
  await sleep(50);
  const message = seen.contents.find(({ url }) => url.endsWith('/message'));
  assert.ok(message);
  const press = async () => {
    const asked = { senderFrame: message.mainFrame };
    message.ipc.emit('this-mac:do', asked, 'restart', []);
    await sleep(50);
  };

  for (const contents of seen.contents) contents.unsaved = true;
  seen.answer = 0;
  await press();
  assert.equal(seen.questions, 1);
  assert.equal(open().length, 1);
  assert.equal(started.again, null);

  for (const contents of seen.contents) contents.unsaved = false;
  await press();
  assert.equal(open().length, 0);
  // Its own start brings no argument, or the planner would stay closed.
  assert.deepEqual(started.again, []);
});
