import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { aFolder, REAL_ENGINE } from './lumen-help.ts';

test(
  'real engine: speech starts only for an app that looks at it first',
  { skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program' },
  (t) => {
    const folder = aFolder(t);
    const start = (...more: string[]) =>
      spawnSync(
        REAL_ENGINE ?? '',
        ['speech-worker', folder, 'none.dylib', `${folder}/none`, ...more],
        { encoding: 'utf8', input: '', timeout: 30_000 }
      );
    const alone = start();
    assert.notEqual(alone.status, 0);
    // It never came as far as the library, which would be an error to load.
    assert.equal(alone.stdout, '');
    assert.equal(start('asks').stdout.split('\n')[0], '{"started":true}');
  }
);
