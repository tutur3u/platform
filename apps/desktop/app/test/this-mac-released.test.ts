import assert from 'node:assert/strict';
import test from 'node:test';
import { APPS } from '../src/main/this-mac/apps/list.ts';
import { FORMATS } from '../src/main/this-mac/formats.ts';

// Written out, because a number that people got can never be taken back. An app
// that brings a new one to them changes this list on purpose.
const RELEASED = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

test('this build knows exactly the released formats of the store', () => {
  assert.deepEqual(FORMATS, RELEASED);
  for (const { format } of APPS)
    assert.ok(RELEASED.includes(format), `${format}`);
});
