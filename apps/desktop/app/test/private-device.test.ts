import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { BaseWindow, MessageBoxOptions } from 'electron';
import { setLocked } from '../src/main/lock/state.ts';
import {
  deviceRead,
  enrollIdentity,
} from '../src/main/private-update/device.ts';

test('ordinary Node processes cannot load the signed Mac device module', () => {
  assert.throws(() => deviceRead('github-read'), /identity unavailable/);
  assert.throws(() => deviceRead('age-device'), /identity unavailable/);
  assert.throws(enrollIdentity, /identity unavailable/);
});

test('enrollment needs fresh consent and shows only the public pair', async (t) => {
  const boxes: MessageBoxOptions[] = [];
  let choice = 0;
  let current = true;
  let calls = 0;
  let refuse = false;
  let interrupt = () => {};
  const fixture = {
    dialog: {
      async showMessageBox(_window: BaseWindow, options: MessageBoxOptions) {
        boxes.push(options);
        interrupt();
        return { response: choice };
      },
    },
    enrollIdentity() {
      calls++;
      if (refuse) throw new Error('private diagnostic');
      return { deployKey: 'public ssh', recipient: 'public age' };
    },
  };
  Object.assign(globalThis, { enrollmentFixture: fixture });
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (!context.parentURL?.endsWith('/private-update/settings.ts'))
        return next(specifier, context);
      const code =
        specifier === 'node:module'
          ? 'export const createRequire=()=>()=>globalThis.enrollmentFixture'
          : specifier === './device.ts'
            ? 'export const {enrollIdentity}=globalThis.enrollmentFixture'
            : null;
      if (!code) return next(specifier, context);
      return {
        url: 'data:text/javascript,' + encodeURIComponent(code),
        format: 'module',
        shortCircuit: true,
      };
    },
  });
  t.after(() => {
    setLocked(false);
    hooks.deregister();
    Reflect.deleteProperty(globalThis, 'enrollmentFixture');
  });
  const { enrollDevice } =
    await import('../src/main/private-update/settings.ts');
  const open = (vi = false) =>
    enrollDevice({} as BaseWindow, vi, () => current);
  await open();
  assert.equal(calls, 0);
  assert.equal(boxes[0]?.defaultId, 0);
  assert.equal(boxes[0]?.cancelId, 0);
  choice = 1;
  interrupt = () => {
    setLocked(true);
    setLocked(false);
  };
  await open();
  assert.equal(boxes[1]?.signal?.aborted, true);
  assert.equal(calls, 0);
  interrupt = () => {
    current = false;
  };
  await open();
  assert.equal(calls, 0);
  current = true;
  interrupt = () => {};
  await open(true);
  assert.equal(calls, 1);
  assert.deepEqual(boxes.at(-2)?.buttons, ['Hủy', 'Đăng ký']);
  assert.equal(boxes.at(-1)?.detail, 'public ssh\n\npublic age');
  refuse = true;
  await open();
  assert.equal(calls, 2);
  assert.match(boxes.at(-1)?.detail ?? '', /Couldn’t verify/);
  assert.doesNotMatch(JSON.stringify(boxes), /private diagnostic/);
});
