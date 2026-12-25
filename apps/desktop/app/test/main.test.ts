import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { DATA_NAME } from '../src/main/config.ts';
import { seen, started } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});

test('the app starts with its protections switched on', async (t) => {
  t.mock.method(globalThis, 'setInterval', () => 0);
  await import('../src/main/main.ts');
  await new Promise((resolve) => setImmediate(resolve));
  t.after(() => {
    for (const window of seen.windows) window.destroy();
    for (const contents of seen.contents) contents.close();
  });
  assert.ok(seen.contents.length > 0);

  // Requests are checked before the first page exists.
  assert.equal(started.checkedFirst, true);
  const cancelled = (url: string) =>
    new Promise((resolve) =>
      started.request?.({ url }, (answer) => resolve(answer))
    );
  assert.deepEqual(await cancelled('http://192.168.1.1/'), { cancel: true });
  // This name leads to 192.168.1.1, so the app has asked where it leads.
  assert.deepEqual(await cancelled('https://evil.example/'), { cancel: true });
  assert.deepEqual(await cancelled('https://tuturuuu.com/'), { cancel: false });
  assert.deepEqual(await cancelled('https://1.1.1.1/'), { cancel: false });
  assert.match(started.scripts.join(), /webrtc-guard\.cjs$/);
  assert.ok(
    started.switches.includes('disable-features=WebRtcHideLocalIpsWithMdns')
  );

  // Lumen's engine isn't there in a run from source.
  assert.deepEqual(started.about, {
    applicationName: 'Tuturuuu',
    applicationVersion: '0.1.7',
    credits: 'Channel: Stable',
  });

  // A run from source leaves the data of the released app alone.
  assert.equal(started.name, 'Tuturuuu Desktop Development');
  assert.notEqual(started.name, DATA_NAME);
  assert.match(started.userData, /Tuturuuu Desktop Development$/);
});
