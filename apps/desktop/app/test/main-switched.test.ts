import assert from 'node:assert/strict';
import { basename } from 'node:path';
import test from 'node:test';
import { DATA_NAME } from '../src/main/config.ts';
import { started } from './fake-electron.ts';
import { startMain } from './main-help.ts';

test('the released app started with a switch stays out of the folder of the person', async (t) => {
  process.argv.push('--remote-debugging-port=0');
  await startMain(t);
  assert.equal(started.name, 'Tuturuuu Desktop Test');
  assert.notEqual(started.name, DATA_NAME);
  // The keychain entry has the name, and the folder the same one.
  assert.equal(basename(started.userData), started.name);
});
