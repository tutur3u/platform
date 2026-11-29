import assert from 'node:assert/strict';
import test from 'node:test';
import { startSlidesWorker } from './emitted-worker.fixture.mjs';

test(
  'signed-out Slides URLs preserve the workspace return without mounted cookie writes',
  { timeout: 60000 },
  async (t) => {
    const { call, egress, profile } = await startSlidesWorker(t);
    const mounts = [{ host: profile.host, base: '' }];
    for (const host of profile.mountHosts)
      mounts.push({ host, base: '/slides' });
    for (const { host, base } of mounts) {
      for (const path of [
        '/',
        '/vi/acme/00000000-0000-4000-8000-000000000001/present?slide=2&ref=a%20b&ref=c',
        '/acme.corp',
        '/en/acme.corp/new',
        '/__native-smoke-missing__',
      ]) {
        const response = await call(
          path === '/' && base ? base : `${base}${path}`,
          host
        );
        assert.equal(response.status, 307, `${host}${base}${path}`);
        assert.match(response.headers.get('cache-control'), /no-store/u);
        const login = new URL(response.headers.get('location'));
        assert.equal(login.origin, profile.webOrigin);
        assert.equal(login.pathname, '/login');
        const callback = new URL(login.searchParams.get('returnUrl'));
        assert.equal(callback.hostname, host);
        assert.equal(callback.pathname, `${base}/verify-token`);
        assert.equal(callback.searchParams.get('nextUrl'), path);
        if (base) assert.deepEqual(response.headers.getSetCookie(), []);
        await response.text();
      }
    }
    assert.deepEqual(egress, []);
  }
);
