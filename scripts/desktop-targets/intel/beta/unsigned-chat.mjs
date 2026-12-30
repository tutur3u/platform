import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  addRecord,
  answersFromIt,
  call,
  keyPlace,
  saveKey,
} from '../../../desktop-nightly/lumen-use.mjs';

const app = process.cwd();
const { startEngine } = await import(
  pathToFileURL(join(app, 'src/main/lumen/engine.ts')).href
);
const folder = mkdtempSync(join(realpathSync(tmpdir()), 'intel-chat-'));
try {
  const engine = await startEngine({
    folder,
    program: join(app, 'engine/lumen'),
    offline: false,
    keychain: false,
    contract: { version: '0.7.3', format: 23 },
  });
  try {
    const session = await engine.ready;
    const meta = await call(session, 'GET', 'meta');
    assert.equal(meta.status, 200);
    assert.deepEqual(meta.value.features, ['keys']);
    assert.equal(
      (await call(session, 'PUT', 'key-store', { store: 'file' })).status,
      200
    );
    assert((await addRecord(session)).list);
    assert.equal(await saveKey(session, 'sk-made-up-' + randomUUID()), '200');
    assert.equal(await keyPlace(session), 'file');
    console.log(
      'Unsigned Intel engine saved the made-up key in disposable storage'
    );
    assert(
      (await answersFromIt(session)).passed,
      'Local model did not answer from the stock record'
    );
    console.log('Unsigned Intel engine answered from the stock record');
  } finally {
    await engine.stop();
    await engine.gone;
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
