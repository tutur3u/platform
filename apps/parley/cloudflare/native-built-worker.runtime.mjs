import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { startParleyWorker } from './emitted-worker.fixture.mjs';

const MAX_SCRIPT_BYTES = 64 * 1024 * 1024;

test(
  'emitted Parley artifact serves admitted hosts, build-info, assets, bilingual access-denied, and refuses invalid /live-connect',
  { timeout: 60000 },
  async (t) => {
    const { assets, bundleMetrics, call, egress, profile } =
      await startParleyWorker(t);
    const source = process.env.PARLEY_SOURCE_SHA ?? process.env.CI_SOURCE_SHA;
    assert.match(source ?? '', /^[0-9a-f]{40}$/u);
    assert.ok(
      bundleMetrics.rawBytes < MAX_SCRIPT_BYTES,
      `Emitted script ${bundleMetrics.rawBytes} bytes must stay well under 64 MiB`
    );

    const filename = (await readdir(join(assets, 'assets'))).find((file) =>
      /\.js$/u.test(file)
    );
    assert.ok(filename, 'Parley build must emit browser modules');
    const asset = `/assets/${filename}`;
    const bytes = await readFile(join(assets, asset));

    const mounts = [{ host: profile.host, base: '' }];
    for (const host of profile.mountHosts)
      mounts.push({ host, base: '/parley' });

    for (const { host, base } of mounts) {
      const info = await call(`${base}/api/build-info`, host);
      assert.equal(info.status, 200, host);
      assert.deepEqual(
        [...info.headers].filter(
          ([name]) => name === 'strict-transport-security'
        ),
        [['strict-transport-security', 'max-age=63072000']],
        host
      );
      assert.equal(info.headers.get('x-tuturuuu-runtime'), 'native');
      const metadata = await info.json();
      assert.equal(metadata.appName, 'parley');
      assert.equal(metadata.commit, source);
      assert.equal(metadata.commitHash, source);
      assert.ok(
        typeof metadata.builtAt === 'string' && metadata.builtAt.length > 0
      );

      const module = await call(`${base}${asset}`, host);
      assert.equal(module.status, 200, host);
      assert.match(module.headers.get('content-type') ?? '', /javascript/u);
      assert.deepEqual(Buffer.from(await module.arrayBuffer()), bytes);

      const missing = await call(`${base}/assets/parley-missing.js`, host);
      assert.equal(missing.status, 404);
      await missing.text();

      for (const [locale, heading] of [
        ['en', 'Access by invitation'],
        ['vi', 'Truy cập theo lời mời'],
      ]) {
        const deniedPage = await call(`${base}/access-denied`, host, {
          headers: { 'Accept-Language': locale },
        });
        assert.equal(
          deniedPage.status,
          200,
          `${host}${base}/access-denied (${locale})`
        );
        assert.equal(deniedPage.headers.get('x-tuturuuu-runtime'), 'native');
        const html = await deniedPage.text();
        assert.match(html, new RegExp(`<h1\\b[^>]*>${heading}</h1>`));
        if (base) assert.deepEqual(deniedPage.headers.getSetCookie(), []);
      }

      // Security-class /live-connect negative checks inside real Workerd.
      const crossOrigin = await call(`${base}/live-connect`, host, {
        headers: {
          Origin: 'https://evil.invalid',
          Upgrade: 'websocket',
          'Sec-WebSocket-Protocol': 'meet-live, auth.invalid',
        },
      });
      assert.equal(crossOrigin.status, 403);
      await crossOrigin.text();

      const nonWebsocket = await call(`${base}/live-connect`, host, {
        headers: {
          Origin: `https://${host}`,
          'Sec-WebSocket-Protocol': 'meet-live, auth.invalid',
        },
      });
      assert.equal(nonWebsocket.status, 403);
      await nonWebsocket.text();

      const badToken = await call(`${base}/live-connect`, host, {
        headers: {
          Origin: `https://${host}`,
          Upgrade: 'websocket',
          'Sec-WebSocket-Protocol': 'meet-live, auth.invalid-token',
        },
      });
      assert.equal(badToken.status, 401);
      await badToken.text();
    }

    const rejected = await call('/parley/api/build-info', 'unknown.invalid');
    assert.equal(rejected.status, 404);
    await rejected.text();
    if (!profile.mountHosts.length) {
      const apex = await call('/parley/api/build-info', 'tuturuuu.com');
      assert.equal(apex.status, 404);
      await apex.text();
    }
    assert.deepEqual(egress, []);
    console.log(
      JSON.stringify({
        sourceSha: source,
        worker: profile.worker,
        bundleMetrics,
      })
    );
  }
);
