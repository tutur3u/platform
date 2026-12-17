import assert from 'node:assert/strict';
import test from 'node:test';
import { startDocsWorker } from './emitted-worker.fixture.mjs';

test(
  'signed-out Docs URLs preserve the workspace return without mounted cookie writes',
  { timeout: 60000 },
  async (t) => {
    const { call, egress, profile } = await startDocsWorker(t);
    const mounts = [{ host: profile.host, base: '' }];
    for (const host of profile.mountHosts) mounts.push({ host, base: '/docs' });
    for (const { host, base } of mounts) {
      for (const path of [
        '/',
        '/en',
        '/vi',
        '/vi/acme/handbook/intro/_history?ref=a%20b&ref=c',
        '/en/internal?source=sidebar-apps',
        '/acme.corp',
        '/en/acme.corp/0b6f4a8e-8f0e-4b8f-9d5c-1c2a3b4c5d6e',
        '/__native-smoke-missing__',
      ]) {
        let response = await call(
          path === '/' && base ? base : `${base}${path}`,
          host
        );
        let returnPath = path;
        if (base && /^\/(en|vi)(?:\/|$)/u.test(path)) {
          assert.equal(response.status, 308, path);
          assert.match(
            response.headers.get('cache-control'),
            /private, no-store/u
          );
          const canonical = new URL(path.slice(3) || '/', 'https://' + host);
          if (canonical.searchParams.has('source'))
            canonical.searchParams.delete('source', 'sidebar-apps');
          returnPath = canonical.pathname + canonical.search;
          const location = new URL(response.headers.get('location'));
          assert.equal(location.origin, canonical.origin);
          assert.equal(
            location.pathname.replace(/\/$/u, ''),
            (base + canonical.pathname).replace(/\/$/u, '')
          );
          assert.equal(location.search, canonical.search);
          await response.text();
          response = await call(location.pathname + location.search, host);
        }
        assert.equal(response.status, 307, `${host}${base}${path}`);
        assert.match(response.headers.get('cache-control'), /no-store/u);
        const login = new URL(response.headers.get('location'));
        assert.equal(login.origin, profile.webOrigin);
        assert.equal(login.pathname, '/login');
        const callback = new URL(login.searchParams.get('returnUrl'));
        assert.equal(callback.hostname, host);
        assert.equal(callback.pathname, `${base}/verify-token`);
        assert.equal(callback.searchParams.get('nextUrl'), returnPath);
        if (base) assert.deepEqual(response.headers.getSetCookie(), []);
        await response.text();
      }
    }
    assert.deepEqual(egress, []);
  }
);
