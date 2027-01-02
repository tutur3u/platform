import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Gives the switch another version of the app each time it is read.
registerHooks({
  resolve(specifier, context, next) {
    const version = /on\.ts\?(\w+)$/.exec(context.parentURL ?? '')?.[1];
    return version && specifier.endsWith('/news/entries.ts')
      ? {
          url: `data:text/javascript,export const CHANNEL = '${version}'`,
          format: 'module',
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
const file = new URL('../src/main/native-login/on.ts', import.meta.url).href;
const isOnIn = async (version: string): Promise<unknown> =>
  (await import(`${file}?${version}`)).HAS_OWN_LOGIN;

test('only Dev has a sign-in of its own', async () => {
  assert.equal(await isOnIn('dev'), true);
  for (const version of ['canary', 'nightly', 'stable', 'unknown'])
    assert.equal(await isOnIn(version), false, version);
});

test('the source as it stands has none', async () => {
  assert.equal((await import(file)).HAS_OWN_LOGIN, false);
});
