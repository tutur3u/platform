import assert from 'node:assert/strict';
import test from 'node:test';
import { startParleyWorker } from './emitted-worker.fixture.mjs';

test(
  'signed-out Parley URLs preserve return paths without mounted cookie writes and block mounted session writers',
  { timeout: 60000 },
  async (t) => {
    const { call, egress, profile } = await startParleyWorker(t);
    const mounts = [{ host: profile.host, base: '' }];
    for (const host of profile.mountHosts)
      mounts.push({ host, base: '/parley' });

    for (const { host, base } of mounts) {
      for (const path of [
        '/',
        '/sessions',
        '/vi/sessions/new',
        '/__native-smoke-missing__',
      ]) {
        const response = await call(
          path === '/' && base ? base : `${base}${path}`,
          host
        );
        assert.equal(response.status, 307, `${host}${base}${path}`);
        assert.match(response.headers.get('cache-control') ?? '', /no-store/u);
        assert.equal(response.headers.get('x-tuturuuu-runtime'), 'native');
        const login = new URL(response.headers.get('location'));
        assert.equal(login.pathname, '/login');
        if (base) {
          assert.equal(login.origin, profile.webOrigin);
          const callback = new URL(login.searchParams.get('returnUrl'));
          assert.equal(callback.hostname, host);
          assert.equal(callback.pathname, `${base}/verify-token`);
          assert.equal(callback.searchParams.get('nextUrl'), path);
          assert.deepEqual(response.headers.getSetCookie(), []);
        } else {
          assert.ok(
            login.origin === profile.webOrigin ||
              login.origin === `https://${host}`,
            `Unexpected login redirect origin ${login.origin}`
          );
          if (login.origin === `https://${host}`) {
            assert.equal(login.searchParams.get('next'), path);
          } else {
            const callback = new URL(login.searchParams.get('returnUrl'));
            assert.equal(callback.hostname, host);
            assert.equal(callback.pathname, '/verify-token');
            assert.equal(callback.searchParams.get('nextUrl'), path);
          }
        }
        await response.text();
      }

      if (base) {
        for (const writer of [
          '/api/auth/verify-app-token',
          '/api/auth/refresh-app-session',
        ]) {
          const response = await call(`${base}${writer}`, host, {
            method: 'POST',
          });
          assert.equal(response.status, 409, `${host}${base}${writer}`);
          assert.match(
            response.headers.get('cache-control') ?? '',
            /no-store/u
          );
          assert.deepEqual(response.headers.getSetCookie(), []);
          await response.text();
        }
      }
    }
    assert.deepEqual(egress, []);
  }
);
