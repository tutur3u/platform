import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import afterPack from './compiled-code.mjs';

test('Windows packaging locates the product executable and checks each cache switch', async (t) => {
  const appOutDir = await mkdtemp(join(tmpdir(), 'win-pack-'));
  t.after(() => rm(appOutDir, { recursive: true, force: true }));
  const productFilename = 'Test (Nightly)';
  const file = join(appOutDir, productFilename + '.exe');
  const run = () =>
    afterPack({
      appOutDir,
      electronPlatformName: 'win32',
      packager: { appInfo: { productFilename } },
    });
  const off = 'NODE_DISABLE_COMPILE_CACHE\0',
    message = 'Disabled by ' + off;
  for (const input of [message, '\0' + off + message]) {
    await writeFile(file, input);
    await run();
    const result = await readFile(file);
    assert.equal(result.length, input.length);
    assert.ok(!result.includes(off));
    assert.ok(result.includes('NODE_COMPILE_CACHE\0'));
  }
  for (const input of [
    '',
    off,
    message + message,
    '\0' + off + '\0' + off + message,
  ]) {
    await writeFile(file, input);
    await assert.rejects(run, /program has changed/);
    assert.equal(await readFile(file, 'utf8'), input);
  }
});
