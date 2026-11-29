import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startSheetsWorker } from './emitted-worker.fixture.mjs';

test(
  'emitted Sheets artifact serves the admitted hosts and assets',
  { timeout: 60000 },
  async (t) => {
    const { assets, call, egress, profile } = await startSheetsWorker(t);
    const source = process.env.SHEETS_SOURCE_SHA ?? process.env.CI_SOURCE_SHA;
    assert.match(source ?? '', /^[0-9a-f]{40}$/u);
    const filename = (await readdir(join(assets, 'assets'))).find((file) =>
      /\.js$/u.test(file)
    );
    assert.ok(filename, 'Sheets build must emit browser modules');
    const asset = `/assets/${filename}`;
    const bytes = await readFile(join(assets, asset));

    const mounts = [{ host: profile.host, base: '' }];
    for (const host of profile.mountHosts)
      mounts.push({ host, base: '/sheets' });
    for (const { host, base } of mounts) {
      const info = await call(`${base}/api/build-info`, host);
      assert.equal(info.status, 200, host);
      // Fetch Headers join repeated fields, so one exact entry proves the
      // Worker sent a single HSTS header.
      assert.deepEqual(
        [...info.headers].filter(
          ([name]) => name === 'strict-transport-security'
        ),
        [['strict-transport-security', 'max-age=63072000']],
        host
      );
      assert.equal(info.headers.get('x-tuturuuu-runtime'), 'native');
      assert.equal((await info.json()).commitHash, source);

      const module = await call(`${base}${asset}`, host);
      assert.equal(module.status, 200, host);
      assert.match(module.headers.get('content-type'), /javascript/u);
      assert.deepEqual(Buffer.from(await module.arrayBuffer()), bytes);
      const missing = await call(`${base}/assets/sheets-missing.js`, host);
      assert.equal(missing.status, 404);
      await missing.text();
    }

    const rejected = await call('/sheets/api/build-info', 'unknown.invalid');
    assert.equal(rejected.status, 404);
    await rejected.text();
    if (!profile.mountHosts.length) {
      const apex = await call('/sheets/api/build-info', 'tuturuuu.com');
      assert.equal(apex.status, 404);
      await apex.text();
    }
    assert.deepEqual(egress, []);
  }
);
