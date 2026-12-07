import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';

test(
  'the emitted LMS Worker serves the apex and keeps legacy hosts at ingress',
  { timeout: 60000 },
  async (t) => {
    const app =
      process.env.LMS_ARTIFACT_DIR ??
      fileURLToPath(new URL('../', import.meta.url));
    const { configPath, config } = readNativeRuntimeConfig(app);
    assert.equal(config.name, 'tuturuuu-lms');
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.deepEqual(config.routes ?? [], []);
    const root = dirname(configPath);
    const assets = resolve(root, config.assets.directory);
    const area = (name) => async (request) =>
      Response.json({ area: name, url: request.url, method: request.method });
    const entry = resolve(root, config.main);
    const chunks = (await readdir(root, { recursive: true }))
      .filter((name) => /\.m?js$/u.test(name))
      .map((name) => resolve(root, name))
      .filter((path) => path !== entry)
      .sort();
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        modules: [entry, ...chunks].map((path) => ({ type: 'ESModule', path })),
        modulesRoot: root,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        bindings: config.vars,
        outboundService: () => new Response('Outbound denied', { status: 500 }),
        serviceBindings: {
          ASSETS: async (request) => {
            const path = new URL(request.url).pathname;
            if (!/^\/assets\/[\w.-]+\.(?:css|js)$/u.test(path)) {
              return new Response(null, { status: 404 });
            }
            return new Response(
              await readFile(resolve(assets, path.slice(1))),
              {
                headers: {
                  'Cache-Control': 'public, max-age=0',
                  'Content-Type': path.endsWith('.css')
                    ? 'text/css'
                    : 'text/javascript',
                },
              }
            );
          },
          TEACH: area('teach'),
          LEARN: area('learn'),
        },
      })
    );
    t.after(() => runtime.dispose());
    assert.match(process.env.LMS_SOURCE_SHA ?? '', /^[0-9a-f]{40}$/u);
    const call = (path, init) =>
      runtime.dispatchFetch(`https://tuturuuu.com${path}`, {
        redirect: 'manual',
        ...init,
      });
    const query =
      '?x=1&empty=&x=2&space=a+b&space=a%20b&slash=%2f&unicode=Ti%E1%BA%BFng+Vi%E1%BB%87t';

    for (const [method, path, expected] of [
      ['GET', `/lms${query}`, `https://tuturuuu.com/products/lms${query}`],
      ['HEAD', `/lms/${query}`, `https://tuturuuu.com/products/lms${query}`],
      [
        'GET',
        `/lms/vi${query}`,
        `https://tuturuuu.com/vi/products/lms${query}`,
      ],
      [
        'HEAD',
        `/lms/vi/${query}`,
        `https://tuturuuu.com/vi/products/lms${query}`,
      ],
      ['GET', `/lms/learn${query}`, `https://learn.tuturuuu.com/${query}`],
      [
        'GET',
        `/lms/learn/dashboard${query}`,
        `https://learn.tuturuuu.com/dashboard${query}`,
      ],
      [
        'HEAD',
        `/lms/learn/vi/dashboard${query}`,
        `https://learn.tuturuuu.com/vi/dashboard${query}`,
      ],
      [
        'GET',
        '/lms/learn/parent-invite?token=fixture&x=1&x=2',
        'https://learn.tuturuuu.com/parent-invite?token=fixture&x=1&x=2',
      ],
      ['GET', `/lms/teach${query}`, `https://teach.tuturuuu.com/${query}`],
      [
        'GET',
        `/lms/teach/dashboard${query}`,
        `https://teach.tuturuuu.com/dashboard${query}`,
      ],
      [
        'HEAD',
        `/lms/teach/vi/w/courses/c/l${query}`,
        `https://teach.tuturuuu.com/vi/w/courses/c/l${query}`,
      ],
    ]) {
      const response = await call(path, { method });
      assert.equal(response.status, 302, `${method} ${path}`);
      assert.equal(
        response.headers.get('location'),
        expected,
        `${method} ${path}`
      );
      assert.equal(
        response.headers.get('cache-control'),
        'no-store',
        `${method} ${path}`
      );
      assert.equal(
        response.headers.get('x-robots-tag'),
        'noindex',
        `${method} ${path}`
      );
      assert.equal(
        response.headers.get('strict-transport-security'),
        'max-age=63072000',
        `${method} ${path}`
      );
      assert.equal(await response.text(), '', `${method} ${path}`);
    }

    // Host-confusion inputs must stay pinned to the fixed destination origin.
    for (const [path, expectedOrigin] of [
      [
        '/lms/learn//evil.example/dashboard?a=1&a=2',
        'https://learn.tuturuuu.com',
      ],
      ['/lms/teach///evil.example/dashboard', 'https://teach.tuturuuu.com'],
      ['/lms/learn/%2f%2fevil.example/dashboard', 'https://learn.tuturuuu.com'],
      ['/lms/teach/%5cevil.example/dashboard', 'https://teach.tuturuuu.com'],
      ['/lms/learn/\\evil.example/dashboard', 'https://learn.tuturuuu.com'],
    ]) {
      const response = await call(path);
      assert.equal(response.status, 302, path);
      const dest = new URL(response.headers.get('location') ?? '');
      assert.equal(dest.origin, expectedOrigin, path);
      assert.ok(
        dest.pathname.startsWith('/') && !dest.pathname.startsWith('//'),
        `${path} -> ${dest.href}`
      );
      await response.text();
    }

    // Emitted static assets remain served from /lms/assets/* unchanged.
    const assetFiles = (await readdir(resolve(assets, 'assets'))).filter(
      (name) => /\.(?:css|js)$/u.test(name)
    );
    assert.ok(assetFiles.length > 0, 'The build must emit static assets');
    for (const file of assetFiles.slice(0, 4)) {
      const asset = await call(`/lms/assets/${file}`);
      assert.equal(asset.status, 200, file);
      assert.match(asset.headers.get('cache-control') ?? '', /immutable/u);
      await asset.arrayBuffer();
    }

    // Build-info, CSP report, non-GET/HEAD, API, area assets, and verify-token stay unchanged.
    const build = await call('/lms/api/build-info');
    assert.equal(build.status, 200);
    assert.equal((await build.json()).commitHash, process.env.LMS_SOURCE_SHA);

    const cspReport = await call('/lms/api/csp-report', {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report' },
      body: JSON.stringify({
        'csp-report': { 'violated-directive': 'script-src' },
      }),
    });
    assert.equal(cspReport.status, 204);
    await cspReport.text();

    const postRoot = await call('/lms', { method: 'POST' });
    assert.equal(postRoot.status, 405);
    await postRoot.text();

    for (const [name, path, method] of [
      ['learn', '/lms/learn/dashboard', 'POST'],
      ['learn', '/lms/learn/api/v1/tulearn/bootstrap', 'GET'],
      ['learn', '/lms/learn/api/build-info', 'GET'],
      ['learn', '/lms/learn/api/csp-report', 'POST'],
      ['learn', '/lms/learn/assets/app-12345678.js', 'GET'],
      ['learn', '/lms/learn/verify-token?token=secret-fixture', 'GET'],
      ['learn', '/lms/learn/vi/verify-token?token=secret-fixture', 'GET'],
      ['teach', '/lms/teach/api/v1/workspaces/w/teach/save', 'POST'],
      ['teach', '/lms/teach/api/build-info', 'GET'],
      ['teach', '/lms/teach/assets/app-12345678.css', 'GET'],
      ['teach', '/lms/teach/verify-token?token=secret-fixture', 'GET'],
      ['teach', '/lms/teach/vi/verify-token?token=secret-fixture', 'GET'],
    ]) {
      const response = await call(path, { method });
      assert.equal(response.status, 200, `${method} ${path}`);
      assert.equal(response.headers.get('location'), null, `${method} ${path}`);
      assert.deepEqual(await response.json(), {
        area: name,
        url: `https://tuturuuu.com${path}`,
        method,
      });
    }
    for (const host of [
      'lms.tuturuuu.com',
      'teach.tuturuuu.com',
      'learn.tuturuuu.com',
    ]) {
      const response = await runtime.dispatchFetch(`https://${host}/lms`);
      assert.equal(response.status, 404, host);
      await response.text();
    }
  }
);
