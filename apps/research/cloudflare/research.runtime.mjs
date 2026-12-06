import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { scriptOpenTags } from './html-tags.mjs';

// Binding families the emitted Research Worker must not declare: it binds
// static assets and plain vars only.
const FORBIDDEN_BINDINGS = [
  'services',
  'd1_databases',
  'r2_buckets',
  'kv_namespaces',
  'vectorize',
  'hyperdrive',
  'analytics_engine_datasets',
  'workflows',
];

test(
  'the emitted Research Worker serves only the tuturuuu.com/research mount',
  { timeout: 60000 },
  async (t) => {
    const app =
      process.env.RESEARCH_ARTIFACT_DIR ??
      fileURLToPath(new URL('../', import.meta.url));
    const { configPath, config } = readNativeRuntimeConfig(app);
    assert.equal(config.name, 'tuturuuu-research');
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.deepEqual(config.routes ?? [], []);
    assert.deepEqual(config.vars, { TUTURUUU_NOINDEX: '1' });
    assert.equal(config.assets.binding, 'ASSETS');
    assert.equal(config.ai, undefined);
    assert.deepEqual(config.durable_objects?.bindings ?? [], []);
    assert.deepEqual(config.queues?.producers ?? [], []);
    assert.deepEqual(config.queues?.consumers ?? [], []);
    for (const key of FORBIDDEN_BINDINGS)
      assert.deepEqual(config[key] ?? [], [], key);

    const root = dirname(configPath);
    const assets = resolve(root, config.assets.directory);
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
        },
      })
    );
    t.after(() => runtime.dispose());
    assert.match(process.env.RESEARCH_SOURCE_SHA ?? '', /^[0-9a-f]{40}$/u);
    const call = (path, init) =>
      runtime.dispatchFetch(`https://tuturuuu.com${path}`, {
        redirect: 'manual',
        ...init,
      });

    const build = await call('/research/api/build-info');
    assert.equal(build.status, 200);
    assert.match(build.headers.get('x-robots-tag'), /noindex/u);
    assert.equal(
      (await build.json()).commitHash,
      process.env.RESEARCH_SOURCE_SHA
    );

    // Sign-in hands off to Web's central login and returns only inside the
    // mount; protocol-relative and external targets fall back to the mount.
    for (const [next, expected] of [
      ['/research/en/ws?tab=1', '/research/en/ws?tab=1'],
      ['//evil.example/research', '/research'],
      ['https://evil.example/research', '/research'],
      ['/elsewhere', '/research'],
    ]) {
      const login = await call(
        `/research/login?next=${encodeURIComponent(next)}`
      );
      assert.equal(login.status, 307, next);
      const location = new URL(login.headers.get('location'));
      assert.equal(location.origin, 'https://tuturuuu.com');
      assert.equal(location.pathname, '/login');
      const verify = new URL(location.searchParams.get('returnUrl'));
      assert.equal(verify.origin, 'https://tuturuuu.com');
      assert.equal(verify.pathname, '/verify-token');
      assert.equal(verify.searchParams.get('nextUrl'), expected, next);
      await login.text();
    }

    // A path no route owns renders the document shell without any session
    // read: nonce CSP, Trusted Types and noindex apply to every document.
    const page = await call('/research/zz/a/b/c/d/e', {
      headers: { 'Accept-Language': 'vi' },
    });
    assert.equal(page.status, 404);
    assert.match(page.headers.get('content-type'), /text\/html/u);
    assert.match(page.headers.get('x-robots-tag'), /noindex, nofollow/u);
    const csp = page.headers.get('content-security-policy');
    const nonce = csp?.match(/'nonce-([^']+)'/u)?.[1];
    assert.ok(nonce, 'The document CSP carries a nonce');
    assert.match(csp, /'strict-dynamic'/u);
    const trustedTypes = [
      page.headers.get('content-security-policy-report-only') ?? '',
      csp,
    ].join('; ');
    assert.match(trustedTypes, /require-trusted-types-for 'script'/u);
    assert.match(trustedTypes, /trusted-types default/u);
    const html = await page.text();
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/u);
    const scripts = scriptOpenTags(html);
    assert.ok(scripts.length > 0, 'The document emits its head scripts');
    for (const tag of scripts)
      assert.ok(
        tag.includes(`nonce="${nonce}"`),
        'Every head script carries the document CSP nonce'
      );
    assert.doesNotMatch(html, /dangerouslySetInnerHTML/u);

    for (const [url, label] of [
      ['https://tuturuuu.com/', 'apex root'],
      ['https://tuturuuu.com/researchlab', 'sibling prefix'],
      ['https://research.tuturuuu.com/research', 'legacy host'],
      ['https://tuturuuu.com.evil.example/research', 'look-alike host'],
    ]) {
      const response = await runtime.dispatchFetch(url, { redirect: 'manual' });
      assert.equal(response.status, 404, label);
      await response.text();
    }
  }
);
