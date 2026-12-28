import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { stage } from './stage.mjs';

test('Nightly isolates profiles and rejects other feeds', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nightly-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = stage(join(root, 'copy'));
  assert.throws(() => stage(folder), { code: 'EEXIST' });
  assert.throws(() => stage(import.meta.dirname), assert.AssertionError);
  const app = join(folder, 'apps/desktop/app');
  const load = (name) =>
    import(pathToFileURL(join(app, 'src/main', name)).href);
  const config = await load('config.ts');
  assert.equal(config.dataName(true, true), 'Tuturuuu Nightly');
  assert.equal(config.dataName(true, false), 'Tuturuuu Nightly Test');
  assert.equal(config.BUNDLE_ID, 'com.tuturuuu.desktop.nightly');
  assert.equal(config.PROTOCOL_SCHEME, config.BUNDLE_ID);
  const licence = join(app, 'pages/release/licences/d3-array.md');
  assert.ok(readFileSync(licence).length);

  const { createUpdater } = await load('updater.ts');
  const bound = [];
  const start = (feedUrl) =>
    createUpdater({
      feedUrl,
      isPackaged: true,
      platform: 'darwin',
      unpacked() {},
      loadBackend: () => ({
        on() {},
        setFeedURL: (options) => bound.push(options),
      }),
    }).status;
  const base = 'https://github.com/tutur3u/platform/releases/download/';
  for (const url of [
    'https://tuturuuu.com/desktop/download/latest/releases.json',
    'https://tuturuuu.com/desktop/nightly/../download/latest/releases.json',
    'https://tuturuuu.com/desktop/nightly-other/latest/releases.json',
    base + 'desktop-preview-latest/releases.json',
    base + 'desktop-nightly-latest/releases.json',
  ])
    assert.equal(start(url), 'invalid-feed');
  const url = 'https://tuturuuu.com/desktop/nightly/latest/releases.json';
  assert.equal(config.UPDATE_FEED_URL, url);
  assert.equal(config.DOWNLOAD_URL, 'https://tuturuuu.com/desktop/nightly/');
  assert.equal(start(config.UPDATE_FEED_URL), 'enabled');
  assert.deepEqual(bound, [{ url, serverType: 'json' }]);
});
