import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pageRouteModule, routerEntry } from './templates.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('page loaders select body serialization for location payloads', () => {
  for (const pageProxyModule of [undefined, '../proxy']) {
    const source = pageRouteModule({
      app: 'demo',
      appBase: true,
      pageProxyModule,
    });
    assert.match(
      source,
      /const loadPage = createServerFn\(\{ method: 'POST' \}\)/u
    );
    assert.doesNotMatch(source, /method: 'GET'/u);
    assert.match(source, /loadPage\(\{ data: href \}\)/u);
    assert.match(source, /serverFnBase: '\/_serverFn'/u);
  }
});

test('codegen preserves shared createBridgePageRoute delegation and default router search semantics', () => {
  for (const appBase of [false, true]) {
    const routerSource = routerEntry({ app: 'demo', appBase });
    assert.match(routerSource, /createRouter\(/u);
    assert.doesNotMatch(routerSource, /\b(?:parseSearch|stringifySearch)\b/u);

    const routeSource = pageRouteModule({
      app: 'demo',
      appBase,
      pageProxyModule: undefined,
    });
    assert.match(
      routeSource,
      /createBridgePageRoute\(\{\s*load:\s*\(href\)\s*=>\s*loadPage\(\{\s*data:\s*href\s*\}\)\s*\}\)/u
    );
  }
});

test('all 31 bridge apps delegate to createBridgePageRoute and keep default router search semantics', () => {
  const appsDir = join(REPO_ROOT, 'apps');
  const bridgeApps = readdirSync(appsDir)
    .filter((name) => {
      const pageRoute = join(appsDir, name, 'src/start-bridge/page-route.tsx');
      try {
        return (
          statSync(pageRoute).isFile() &&
          readFileSync(pageRoute, 'utf8').includes('createBridgePageRoute')
        );
      } catch {
        return false;
      }
    })
    .sort();

  assert.ok(
    bridgeApps.length >= 31,
    `Expected at least 31 createBridgePageRoute apps, found ${bridgeApps.length}`
  );

  for (const app of bridgeApps) {
    const pageRouteSource = readFileSync(
      join(appsDir, app, 'src/start-bridge/page-route.tsx'),
      'utf8'
    );
    assert.match(
      pageRouteSource,
      /createBridgePageRoute\(/u,
      `${app} page-route.tsx must delegate to createBridgePageRoute`
    );

    const routerSource = readFileSync(
      join(appsDir, app, 'src/router.tsx'),
      'utf8'
    );
    assert.doesNotMatch(
      routerSource,
      /\b(?:parseSearch|stringifySearch)\b/u,
      `${app} router.tsx must keep TanStack default search parsing for SSR hydration parity`
    );
  }
});
