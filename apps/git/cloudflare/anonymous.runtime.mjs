import assert from 'node:assert/strict';
import { request } from 'node:https';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { readNativeRuntimeConfig } from '../../../scripts/ci/apps-native-runtime-pointer.mjs';
import { startNativeAbuseGuard } from '../../../scripts/ci/fixtures/native-abuse-guard.mjs';
import { createLoopbackTlsFixture } from '../../../scripts/ci/fixtures/native-loopback-tls.mjs';
import { checkApiOrigin } from './api-origin-check.mjs';
import { assertRenderedAssets } from '../../../scripts/start-bridge-codemod/html-asset-acceptance.mjs';

const app = 'git';
const production = process.env.VITE_GIT_NATIVE_PROFILE === 'production';
const require = createRequire(import.meta.url);
const repositoryPath = '/repos/tutur3u/platform';
const repositoryResponses = {
  [repositoryPath]: {
    archived: false,
    default_branch: 'main',
    description: 'Anonymous cache fixture',
    forks_count: 0,
    full_name: 'tutur3u/platform',
    homepage: null,
    html_url: 'https://github.com/tutur3u/platform',
    language: 'TypeScript',
    license: null,
    name: 'platform',
    open_issues_count: 0,
    owner: {
      avatar_url: 'https://avatars.githubusercontent.com/u/1',
      html_url: 'https://github.com/tutur3u',
      login: 'tutur3u',
    },
    pushed_at: '2026-01-01T00:00:00Z',
    size: 1,
    stargazers_count: 0,
    subscribers_count: 0,
    topics: [],
    visibility: 'public',
  },
  [`${repositoryPath}/languages`]: { TypeScript: 100 },
  [`${repositoryPath}/contents`]: [],
};

function fixtureEgress(request) {
  const url = new URL(request.url);
  if (
    request.method === 'GET' &&
    url.origin === 'https://api.github.com' &&
    Object.hasOwn(repositoryResponses, url.pathname)
  ) {
    return Response.json(repositoryResponses[url.pathname]);
  }
  return Response.json({ error: 'synthetic denial' }, { status: 401 });
}

test(
  'anonymous root and closed public ingress on the emitted Worker',
  { timeout: 180000 },
  async (t) => {
    assert.equal(process.env.CI, 'true', 'Run in owning CI after build');
    const { configPath, config } = readNativeRuntimeConfig(resolve('.'));
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    const scratch = await mkdtemp(join(tmpdir(), `${app}-anonymous-`));
    t.after(() => rm(scratch, { recursive: true, force: true }));
    const envFile = join(scratch, 'empty.env');
    await writeFile(envFile, '', { mode: 0o600 });
    const registry = join(scratch, 'registry');
    await mkdir(registry);
    const values = {
      NODE_ENV: 'development',
      NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.supabase.invalid',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_only',
      SUPABASE_SECRET_KEY: 'synthetic-server-key',
      ENCRYPTION_MASTER_KEY: 'synthetic-encryption-key',
      TUTURUUU_APP_COORDINATION_SECRET: 'synthetic-coordination-key',
      INTERNAL_WEB_API_ORIGIN: 'https://central.invalid',
    };
    const sdk = require('wrangler');
    const guardBindings = await startNativeAbuseGuard(t, sdk, registry);
    const { ca, httpsCertPath, httpsKeyPath } =
      await createLoopbackTlsFixture(scratch);
    const workerOptions = {
      config: configPath,
      envFiles: [envFile],
      sendMetrics: false,
      bindings: {
        ...guardBindings,
        ...Object.fromEntries(
          Object.entries(values).map(([name, value]) => [
            name,
            { type: 'plain_text', value },
          ])
        ),
      },
      build: { bundle: false, processEntrypoint: false },
      dev: {
        remote: false,
        watch: false,
        persist: false,
        inspector: false,
        liveReload: false,
        generateTypes: false,
        enableContainers: false,
        registry,
        server: {
          hostname: '127.0.0.1',
          port: 0,
          secure: true,
          httpsCertPath,
          httpsKeyPath,
        },
        origin: { secure: true },
        inferOriginFromRoutes: false,
        routeRequestsByRoutes: false,
        auth: () => {
          throw new Error('Provider authentication forbidden');
        },
        outboundService: fixtureEgress,
      },
    };
    let worker = await sdk.unstable_startWorker(workerOptions);
    t.after(() => worker.dispose());
    await worker.ready;
    let origin = await worker.url;
    const get = (host, path = '/', headers = {}) =>
      new Promise((resolveResponse, reject) => {
        request(
          {
            hostname: origin.hostname,
            port: origin.port,
            path,
            headers: { host, ...headers },
            ca,
            servername: '',
          },
          (response) => {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () =>
              resolveResponse({
                status: response.statusCode,
                location: response.headers.location,
                headers: response.headers,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
          }
        )
          .on('error', reject)
          .end();
      });
    const canonical = `${app}.tuturuuu.com`;
    const assertRedirect = (response, host, path) => {
      assert.ok([301, 302, 303, 307, 308].includes(response.status));
      const target = new URL(response.location, `https://${host}`);
      assert.equal(target.host, host);
      assert.equal(`${target.pathname}${target.search}`, path);
    };
    assertRedirect(await get(canonical), canonical, '/tutur3u/platform');
    assertRedirect(
      await get(canonical, '/vi/tutur3u/platform?source=smoke'),
      canonical,
      '/tutur3u/platform?source=smoke'
    );
    assert.equal((await get('unknown.invalid')).status, 404);

    const apex = 'tuturuuu.com';
    const assetProbe = '/tutur3u/platform';

    await t.test(
      'public SEO follows the serving origin and private paths stay private',
      async () => {
        for (const [host, base] of [
          [canonical, ''],
          ...(production ? [[apex, '/git']] : []),
        ]) {
          const path = `${base}${assetProbe}`;
          const response = await get(host, path);
          assert.equal(response.status, 200);
          const canonicalTag = (
            response.body.match(/<link\b[^>]*>/gu) ?? []
          ).find((tag) => tag.includes('rel="canonical"'));
          assert.equal(
            canonicalTag?.match(/href="([^"]+)"/u)?.[1],
            `https://${host}${path}`
          );
          if (config.vars.TUTURUUU_NOINDEX === '1' || host === apex) {
            assert.match(response.headers['x-robots-tag'] ?? '', /noindex/u);
          } else {
            assert.doesNotMatch(
              response.headers['x-robots-tag'] ?? '',
              /noindex/u
            );
          }
          const privatePage = await get(host, `${base}/verify-token`);
          assert.match(privatePage.headers['x-robots-tag'] ?? '', /noindex/u);
        }
      }
    );
    await t.test('every rendered resource loads from its page origin', (t) =>
      assertRenderedAssets(t, require, (path, host) => get(host, path), [
        { host: canonical, path: assetProbe },
        ...(production
          ? [
              {
                host: apex,
                path: `/git${assetProbe}`,
                base: '/git',
              },
            ]
          : []),
      ])
    );
    await t.test(
      'legacy discovery assets keep their legacy URLs in shadow',
      async () => {
        const robots = await get(canonical, '/robots.txt');
        const sitemap = await get(canonical, '/sitemap.xml');
        assert.match(
          robots.body,
          /Sitemap: https:\/\/git\.tuturuuu\.com\/sitemap\.xml/u
        );
        assert.match(
          sitemap.body,
          /<loc>https:\/\/git\.tuturuuu\.com\/tutur3u\/platform<\/loc>/u
        );
      }
    );

    await t.test(
      'signed-in API calls reach the reviewed central origin and no other',
      (t) => checkApiOrigin(t, sdk)
    );

    if (!production) {
      assert.equal((await get(apex, '/git')).status, 404);
      return;
    }

    await t.test(
      'anonymous apex pages hit the cache and signed-in traffic bypasses it',
      async () => {
        const path = `/git${assetProbe}`;
        const anonymous = { 'Accept-Language': 'vi' };
        const first = await get(apex, path, anonymous);
        assert.match(first.body, /Anonymous cache fixture/u);
        assert.doesNotMatch(first.body, /data-git-degraded/u);
        assert.equal(first.headers['x-git-edge-cache'], 'MISS');
        let hit;
        for (let attempt = 0; attempt < 10; attempt++) {
          hit = await get(apex, path, anonymous);
          if (hit.headers['x-git-edge-cache'] === 'HIT') break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.equal(hit.headers['x-git-edge-cache'], 'HIT');
        for (const headers of [
          { ...anonymous, Cookie: 'sb-fixture-auth-token=private' },
          { ...anonymous, Authorization: 'Bearer synthetic' },
        ]) {
          for (let repeat = 0; repeat < 2; repeat++) {
            const response = await get(apex, path, headers);
            assert.equal(response.headers['x-git-edge-cache'], undefined);
          }
        }
      }
    );

    assertRedirect(
      await get(apex, '/git?source=smoke'),
      apex,
      '/git/tutur3u/platform'
    );
    assertRedirect(
      await get(apex, '/git/vi/tutur3u/platform?source=smoke'),
      apex,
      '/git/tutur3u/platform?source=smoke'
    );
    assertRedirect(
      await get(apex, '/git/vi?source=smoke'),
      apex,
      '/git?source=smoke'
    );
    assert.equal((await get(apex, '/api/build-info')).status, 404);
    const source = process.env.CI_SOURCE_SHA;
    assert.match(source ?? '', /^[a-f0-9]{40}$/u);
    for (const [host, path] of [
      [canonical, '/api/build-info'],
      [apex, '/git/api/build-info'],
    ]) {
      const response = await get(host, path);
      assert.equal(response.status, 200, `${host}${path}`);
      const build = JSON.parse(response.body);
      assert.equal(build.appName, 'git');
      assert.equal(build.commitHash, source);
    }
    if (production) {
      await t.test(
        'one emitted Worker makes the legacy 301 and apex canonical public together',
        async () => {
          // Boot a second immutable fixture. A settings patch can return
          // while the first local runtime is still receiving requests.
          await worker.dispose();
          worker = await sdk.unstable_startWorker({
            ...workerOptions,
            bindings: {
              ...workerOptions.bindings,
              TTR_ONE_ORIGIN_GIT: { type: 'plain_text', value: 'on' },
            },
          });
          await worker.ready;
          origin = await worker.url;
          const legacy = await get(canonical, assetProbe, {
            Accept: 'text/html',
          });
          const mounted = await get(apex, `/git${assetProbe}`);
          const target = `https://${apex}${`/git${assetProbe}`}`;
          assert.equal(legacy.status, 301);
          assert.equal(legacy.location, target);
          assert.equal(legacy.headers.link, `<${target}>; rel="canonical"`);
          assert.match(legacy.headers['x-robots-tag'] ?? '', /noindex/u);
          assert.equal(mounted.status, 200);
          assert.doesNotMatch(
            mounted.headers['x-robots-tag'] ?? '',
            /noindex/u
          );
          const canonicalTag = (
            mounted.body.match(/<link\b[^>]*>/gu) ?? []
          ).find((tag) => tag.includes('rel="canonical"'));
          assert.equal(canonicalTag?.match(/href="([^"]+)"/u)?.[1], target);
          const privatePage = await get(apex, '/git/verify-token');
          assert.match(privatePage.headers['x-robots-tag'] ?? '', /noindex/u);
        }
      );

      await t.test(
        'conflicting permanent mode and 307 refuse both hosts',
        async () => {
          await worker.dispose();
          worker = await sdk.unstable_startWorker({
            ...workerOptions,
            bindings: {
              ...workerOptions.bindings,
              TTR_ONE_ORIGIN_GIT: { type: 'plain_text', value: 'on' },
              TTR_ONE_ORIGIN_GIT_REDIRECT_STATUS: {
                type: 'plain_text',
                value: '307',
              },
            },
          });
          await worker.ready;
          origin = await worker.url;
          assert.equal(
            (await get(canonical, assetProbe, { Accept: 'text/html' })).status,
            500
          );
          assert.equal((await get(apex, `/git${assetProbe}`)).status, 500);
        }
      );
    }
  }
);
