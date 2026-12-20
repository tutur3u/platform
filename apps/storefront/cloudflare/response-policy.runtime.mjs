import assert from 'node:assert/strict';
import test from 'node:test';
import { startFixtureWorker } from './runtime-fixture.mjs';

test(
  'emitted storefront Worker applies security and personalized cache policy',
  {
    timeout: 120000,
  },
  async (t) => {
    const inventoryOrigin =
      process.env.VITE_STOREFRONT_NATIVE_PROFILE === 'production'
        ? 'https://inventory.tuturuuu.com'
        : 'https://inventory.invalid';
    const upstream = [];
    const writes = [];
    const worker = await startFixtureWorker(t, {
      bindings: { INVENTORY_APP_URL: inventoryOrigin },
      async outboundService(request) {
        upstream.push(request.url);
        if (request.method === 'POST') {
          writes.push({ url: request.url, body: await request.text() });
        }
        return Response.json(
          { fixture: true },
          {
            headers: {
              'Cache-Control': 'public, max-age=0, s-maxage=0, must-revalidate',
              ...(request.url.includes('/external-projects/assets/')
                ? {
                    'Content-Security-Policy':
                      "sandbox allow-scripts; default-src 'none'",
                  }
                : {}),
            },
          }
        );
      },
    });
    for (const host of ['store.tuturuuu.com', 'storefront.tutur3u.com']) {
      for (const path of [
        '/',
        '/api/build-info',
        '/api/private',
        '/login',
        '/vi',
      ]) {
        const response = await worker.request(path, { host });
        if (path === '/api/build-info') assert.equal(response.status, 200);
        if (path === '/') {
          assert.equal(response.status, 307);
          assert.equal(
            new URL(response.headers.location, `http://${host}`).pathname,
            '/demo'
          );
        }
        if (path === '/login') {
          assert.equal(response.status, 307);
          const login = new URL(response.headers.location, `http://${host}`);
          assert.equal(login.pathname, '/login');
          const callback = login.searchParams.get('returnUrl');
          assert.ok(callback, 'Login must retain its app callback');
          assert.equal(new URL(callback).hostname, host);
        }
        assert.equal(
          response.headers['content-security-policy'],
          "frame-ancestors 'none'"
        );
        assert.equal(response.headers['x-frame-options'], 'DENY');
        assert.equal(response.headers['x-content-type-options'], 'nosniff');
        assert.equal(
          response.headers['referrer-policy'],
          'strict-origin-when-cross-origin'
        );
        assert.equal(response.headers['x-robots-tag'], 'noindex, nofollow');
        assert.match(
          response.headers['cache-control'] ?? '',
          /(?:^|[, ])no-store(?:$|[, ])/
        );
        assert.match(response.headers.vary ?? '', /(?:^|,\s*)cookie(?:,|$)/i);
      }
    }
    const publicPath = '/api/v1/inventory/storefronts/cache-fixture';
    const publicResponse = await worker.request(publicPath);
    assert.equal(publicResponse.status, 200);
    assert.equal(publicResponse.headers['cache-control'], 'private, no-store');
    assert.match(publicResponse.headers.vary ?? '', /(?:^|,\s*)cookie(?:,|$)/i);
    assert.ok(
      upstream.includes(`${inventoryOrigin}${publicPath}`),
      'Probe must reach the upstream public cache fixture'
    );
    if (process.env.VITE_STOREFRONT_NATIVE_PROFILE === 'production') {
      const origin = 'https://tuturuuu.com';
      const base = `${origin}/storefront`;
      const query = '?x=1&x=2&q=a%2Fb';
      const inventory = await worker.fetch(`${base}${publicPath}${query}`);
      assert.equal(inventory.status, 200);
      await inventory.body?.cancel();
      assert.ok(upstream.includes(`${inventoryOrigin}${publicPath}${query}`));
      // A dotted API path outside the public allow-list still needs a session.
      const protectedPath = '/api/storefront-probe.json';
      const denied = await worker.fetch(`${base}${protectedPath}${query}`);
      assert.equal(denied.status, 401);
      await denied.body?.cancel();
      assert.ok(
        !upstream.includes(`https://central.invalid${protectedPath}${query}`)
      );
      const webPath =
        '/api/v1/workspaces/fixture/external-projects/assets/fixture/webgl/storefront-probe.json';
      const web = await worker.fetch(`${base}${webPath}${query}`);
      assert.equal(web.status, 200);
      await web.body?.cancel();
      assert.ok(upstream.includes(`https://central.invalid${webPath}${query}`));
      const analytics = `${publicPath}/analytics/events`;
      const body = JSON.stringify({ type: 'fixture' });
      const post = await worker.fetch(`${base}${analytics}${query}`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body,
      });
      assert.equal(post.status, 200);
      await post.body?.cancel();
      assert.deepEqual(writes, [
        { url: `${inventoryOrigin}${analytics}${query}`, body },
      ]);
    }
    const sandbox = "sandbox allow-scripts; default-src 'none'";
    const webgl =
      '/api/v1/workspaces/fixture/external-projects/assets/fixture/webgl/game.js';
    const sandboxed = await worker.request(webgl);
    assert.equal(sandboxed.status, 200);
    assert.equal(sandboxed.headers['content-security-policy'], sandbox);
    assert.equal(sandboxed.headers['x-frame-options'], undefined);
    assert.ok(upstream.includes(`https://central.invalid${webgl}`));
    // A lookalike of the public WebGL path is neither public nor framable:
    // the signed-out request stops at the session gate and is never framed.
    // Upstream CSP merging on such paths is covered by
    // src/lib/native-response-policy.test.ts.
    const neighbour = webgl.replace('/webgl/', '/webgl-other/');
    const neighbouring = await worker.request(neighbour);
    assert.equal(neighbouring.status, 401);
    assert.match(
      neighbouring.headers['content-security-policy'] ?? '',
      /frame-ancestors 'none'/
    );
    assert.equal(neighbouring.headers['x-frame-options'], 'DENY');
    assert.ok(!upstream.includes(`https://central.invalid${neighbour}`));
    for (const path of ['/assets/client.js', '/robots.txt']) {
      for (const method of ['POST', 'PUT']) {
        const response = await worker.request(path, { method });
        assert.equal(
          response.headers['cache-control'],
          'private, no-store',
          `${method} ${path}`
        );
        assert.match(response.headers.vary ?? '', /(?:^|,\s*)cookie(?:,|$)/i);
      }
    }
    for (const host of [
      'storefront.tuturuuu.com',
      'stores.tuturuuu.com',
      'storefronts.tuturuuu.com',
    ]) {
      for (const method of ['GET', 'HEAD']) {
        for (const path of [
          '/',
          '/?',
          '/orders?tag=one&tag=two',
          '/login?next=%2Fdemo',
          '//evil.example/path?x=1',
        ]) {
          const response = await worker.request(path, {
            host,
            method,
            headers: {
              accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
              'sec-fetch-mode': 'navigate',
              'sec-fetch-dest': 'document',
            },
          });
          assert.equal(response.status, 307, `${method} ${host}${path}`);
          assert.equal(
            response.headers.location,
            `https://store.tuturuuu.com${path}`
          );
        }
      }
      for (const method of ['POST', 'PUT']) {
        const response = await worker.request('/orders', { host, method });
        assert.equal(response.status, 404, `${method} ${host}/orders`);
        assert.equal(response.headers.location, undefined);
      }
      for (const [label, headers] of [
        [
          'html-without-fetch-metadata',
          { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' },
        ],
        [
          'navigate-without-accept',
          { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
        ],
        ['json-fetch', { accept: 'application/json' }],
        ['cors', { accept: 'text/html', 'sec-fetch-mode': 'cors' }],
        [
          'prefetch',
          {
            accept: 'text/html',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
            'sec-purpose': 'prefetch',
          },
        ],
        ['rsc', { accept: 'text/html', rsc: '1' }],
      ]) {
        const response = await worker.request('/orders', { host, headers });
        assert.equal(response.status, 404, `${label} ${host}/orders`);
        assert.equal(response.headers.location, undefined);
      }
      for (const path of [
        '/api.',
        '/api/build-info?tag=one&tag=two',
        '/%61pi/build-info',
        '/%2Fapi/build-info',
        '/assets/app.js',
        '/%61ssets/app.js',
        '/favicon.ico',
        '/robots.txt',
        '/%72obots.txt',
        '/sitemap.xml',
        '/.well-known/security.txt',
        '/_serverFn/action',
        '/%5fserverFn/action',
        '/site.webmanifest',
      ]) {
        const response = await worker.request(path, {
          host,
          headers: {
            accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-dest': 'document',
          },
        });
        assert.equal(
          response.status,
          path === '/robots.txt' || path === '/%72obots.txt' ? 200 : 404,
          `GET ${host}${path}`
        );
        assert.equal(response.headers.location, undefined);
      }
    }
    for (const host of [
      'tuturuuu.com',
      'www.tuturuuu.com',
      'unknown.invalid',
    ]) {
      assert.equal(
        (await worker.request('/api/build-info', { host })).status,
        404
      );
    }
  }
);
