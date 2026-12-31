import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { signIsolatedEngine } from './isolated-engine.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex');
for (const stage of ['setup', 'sign', 'verify', 'success']) {
  test(
    'engine signing isolation at ' + stage,
    { skip: process.platform === 'win32' },
    async (t) => {
      const dir = await mkdtemp(join(await realpath(tmpdir()), 'engine-'));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const file = join(dir, 'lumen');
      await writeFile(file, 'input', { mode: 0o700 });
      const pin = { sha256: hash('input'), size: 5 };
      let signs = 0;
      if (stage === 'setup') await writeFile(file, 'other');
      const action = signIsolatedEngine(
        file,
        pin,
        async (staged) => {
          signs++;
          assert.notEqual(staged, file);
          assert.equal(await readFile(staged, 'utf8'), 'input');
          if (stage === 'sign') await writeFile(file, 'other');
          await writeFile(staged, 'signed');
        },
        async (staged) => {
          assert.equal(await readFile(staged, 'utf8'), 'signed');
          if (stage === 'verify') await writeFile(staged, 'other');
        }
      );
      if (stage === 'success') {
        assert.equal(await action, hash('signed'));
        assert.equal(await readFile(file, 'utf8'), 'signed');
      } else {
        await assert.rejects(action, /Unexpected engine signing input/);
        assert.notEqual(await readFile(file, 'utf8'), 'signed');
      }
      assert.equal(signs, stage === 'setup' ? 0 : 1);
      assert.deepEqual(await readdir(dir), ['lumen']);
    }
  );
}
