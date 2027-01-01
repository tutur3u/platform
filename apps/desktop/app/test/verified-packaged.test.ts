import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { app, seen } from './fake-electron.ts';
import type { AppWindow } from '../src/main/app-window.ts';

test('missing packaged program still reaches the signature refusal dialog', async (t) => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'electron')
        return {
          url: new URL('./fake-electron.ts', import.meta.url).href,
          format: 'module-typescript',
          shortCircuit: true,
        };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { prepareLumen } = await import('../src/main/lumen-start.ts');
  const before = app.isPackaged;
  app.isPackaged = true;
  t.after(() => {
    app.isPackaged = before;
  });
  const service = prepareLumen(
    () => ({ window: {} }) as AppWindow,
    async () => 'signature'
  );
  assert.ok(service);
  t.after(() => service.close());
  assert.equal(await service.open(), false);
  assert.equal(seen.boxes.length, 1);
  assert.match(seen.boxes[0]?.message ?? '', /couldn’t verify/);
});
