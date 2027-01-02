// Run from the staged desktop app after tsc, before packaging.
// Only the sign-in storage, which needs Electron, is substituted.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const moduleURL = (path) => pathToFileURL(resolve('dist/main', path)).href;

test('Only one link of ours may follow the end of the options', async () => {
  assert.equal(process.platform, 'win32');
  const storage = moduleURL('system-store-here.js');
  const hooks = registerHooks({
    load(url, context, nextLoad) {
      if (url !== storage) return nextLoad(url, context);
      return {
        format: 'module',
        shortCircuit: true,
        source:
          'export const systemStore = {}; export const admitStore = () => false;',
      };
    },
  });
  try {
    const { isPlainStart } = await import(moduleURL('plain-start.js'));
    const link = 'com.tuturuuu.desktop://login-callback?code=sample';
    const start = (...words) =>
      isPlainStart({
        argv: ['app.exe', ...words],
        execPath: 'app.exe',
        pid: 1,
      });
    const slash = link.replace('?', '/?');
    for (const words of [[], [link], ['--', link], ['--', slash]])
      assert.equal(start(...words), true, words.join(' '));
    for (const words of [
      ['--'],
      ['--', ''],
      ['--', '--'],
      ['--', '--updated'],
      ['--', '/remote-debugging-port=0'],
      ['--', '--remote-debugging-port=0'],
      ['--', 'https://example.com/'],
      ['--', link, '--remote-debugging-port=0'],
      ['--', link, link],
      ['--remote-debugging-port=0', '--', link],
      [link, '--'],
    ])
      assert.equal(start(...words), false, words.join(' '));
  } finally {
    hooks.deregister();
  }
});
