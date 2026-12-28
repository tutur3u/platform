import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { signedIdentity } from '../src/main/engine/identity.ts';

test(
  'only the regular nested executable sealed by the app can start',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'identity-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const folder = join(root, 'Resources', 'lumen');
    await mkdir(folder, { recursive: true });
    const file = join(folder, 'lumen');
    await writeFile(file, 'signed');
    const digest = createHash('sha256').update('signed').digest('hex');
    const read = async (tool: string, args: string[]) => {
      assert.equal(tool, '/usr/bin/plutil');
      assert.deepEqual(args, [
        '-extract',
        'TuturuuuEngineSHA256',
        'raw',
        '-o',
        '-',
        join(root, 'Info.plist'),
      ]);
      return digest + '\n';
    };
    assert.equal(await signedIdentity(file, read), digest);
    await assert.rejects(signedIdentity(file, async () => ''));
    await symlink(file, file + '.link');
    await assert.rejects(signedIdentity(file + '.link', read));
    await writeFile(file, 'edited');
    await assert.rejects(signedIdentity(file, read));
  }
);
