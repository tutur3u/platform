import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import type { Channel, UpdateDriver } from '../src/shared/updates.ts';
import { app, autoUpdater, net } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { UPDATE_RELEASES_URL } = await import('../src/main/config.ts');
const { startPublic } = await import('../src/main/updates/start.ts');
const FEED = `${UPDATE_RELEASES_URL}latest/releases.json`;
const turn = () => new Promise((resolve) => setImmediate(resolve));

for (const [channel, isPublic] of [
  ['stable', true],
  ['nightly', true],
  ['canary', false],
  ['dev', false],
] as const satisfies readonly (readonly [Channel, boolean])[])
  for (const works of [true, false])
    test(`${channel}, packaged with the public feed, ${isPublic ? 'reads' : 'never reads'} it when macOS ${works ? 'can' : 'can not'} update`, async (t) => {
      t.mock.timers.enable({ apis: ['setInterval'] });
      const folder = temporary(t);
      const platform = Object.getOwnPropertyDescriptor(process, 'platform');
      assert.ok(platform);
      const was = { isPackaged: app.isPackaged, getPath: app.getPath };
      Object.defineProperty(process, 'platform', {
        ...platform,
        value: 'darwin',
      });
      Object.assign(app, {
        isPackaged: true,
        getPath: () => folder,
      });
      t.after(() => {
        Object.defineProperty(process, 'platform', platform);
        Object.assign(app, was);
        autoUpdater.removeAllListeners();
      });
      const feed = t.mock.method(autoUpdater, 'setFeedURL', () => {
        if (!works) throw new Error('not signed');
      });
      const check = t.mock.method(autoUpdater, 'checkForUpdates', () => {});
      const load = t.mock.method(net, 'fetch', async () => ({ ok: false }));
      t.mock.method(console, 'warn', () => {});
      const drivers: UpdateDriver[] = [];
      const attach = (driver: UpdateDriver) => {
        drivers.push(driver);
        return () => {};
      };

      startPublic(
        { window: () => null, blocked: () => false, engine: () => null },
        { attach },
        channel,
        FEED
      );
      await turn();
      const calls = [feed, load].map(({ mock }) => mock.callCount());
      assert.deepEqual(calls, isPublic ? [1, 1] : [0, 0]);
      assert.equal(check.mock.callCount(), isPublic && works ? 1 : 0);
      assert.equal(drivers.length, isPublic && works ? 1 : 0);
    });
