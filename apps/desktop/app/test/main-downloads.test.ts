import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { allGone, FakeDownload } from './download-help.ts';
import { app, dialog, website } from './fake-electron.ts';
import { startMain } from './main-help.ts';
import { temporary } from './this-mac-help.ts';

test('a website’s download is written only after "Save"', async (t) => {
  await startMain(t);
  const folder = temporary(t);
  const path = join(folder, 'report.csv');
  writeFileSync(path, 'older');
  const kept = app.getPath();
  const load = async (first: () => void) => {
    t.mock.method(dialog, 'showSaveDialog', async () => {
      first();
      return { canceled: false, filePath: path };
    });
    const download = new FakeDownload();
    website.emit('will-download', download.event, download.item);
    assert.notEqual(download.path, '');
    download.finish();
    await allGone(kept);
    return readFileSync(path, 'utf8');
  };
  assert.equal(await load(() => void app.emit('before-quit')), 'older');
  assert.equal(await load(() => {}), 'new');
  assert.deepEqual(readdirSync(folder), ['report.csv']);
});
