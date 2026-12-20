import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pageRouteModule, routerEntry } from './templates.mjs';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Explicit inventory of all 31 page-adapter bridge apps (discovered
 * independently of file contents by `src/start-bridge` directory presence).
 */
const BRIDGE_PAGE_APPS = [
  'admin',
  'ai',
  'chat',
  'cms',
  'contacts',
  'docs-app',
  'drive',
  'external',
  'finance',
  'forms',
  'git',
  'hive',
  'inventory',
  'learn',
  'lettin',
  'marketing',
  'mind',
  'nova',
  'parley',
  'pay',
  'playground',
  'rewise',
  'sheets',
  'slides',
  'storefront',
  'teach',
  'tools',
  'track',
  'whiteboards',
  'wiki',
  'workspace',
];

/** Apps with `start-bridge.config.ts` that do not use the generated page adapter. */
const NON_PAGE_BRIDGE_APPS = ['calendar', 'cms-renderer'];

function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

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

test('all 31 bridge apps (independent inventory) delegate to createBridgePageRoute and keep default router search', () => {
  const appsDir = join(REPO_ROOT, 'apps');
  const allAppDirs = readdirSync(appsDir)
    .filter((name) => isDirectory(join(appsDir, name)))
    .sort();

  // Independent discovery: presence of `src/start-bridge` directory (never
  // filtered on `createBridgePageRoute` content).
  const discoveredBridgePageApps = allAppDirs.filter((name) =>
    isDirectory(join(appsDir, name, 'src/start-bridge'))
  );
  assert.deepEqual(
    discoveredBridgePageApps,
    BRIDGE_PAGE_APPS,
    'Every app with src/start-bridge must be accounted for in BRIDGE_PAGE_APPS'
  );

  // Also verify every app with `start-bridge.config.ts` is accounted for.
  const configApps = allAppDirs.filter((name) =>
    isFile(join(appsDir, name, 'start-bridge.config.ts'))
  );
  assert.deepEqual(
    configApps,
    [...BRIDGE_PAGE_APPS, ...NON_PAGE_BRIDGE_APPS].sort(),
    'Every app with start-bridge.config.ts must be in BRIDGE_PAGE_APPS or NON_PAGE_BRIDGE_APPS'
  );

  for (const app of BRIDGE_PAGE_APPS) {
    const pageRoutePath = join(appsDir, app, 'src/start-bridge/page-route.tsx');
    assert.ok(
      isFile(pageRoutePath),
      `${app} is missing src/start-bridge/page-route.tsx`
    );
    const pageRouteSource = readFileSync(pageRoutePath, 'utf8');
    assert.match(
      pageRouteSource,
      /createBridgePageRoute\(\{\s*load:/u,
      `${app} page-route.tsx must delegate to createBridgePageRoute`
    );

    const routerPath = join(appsDir, app, 'src/router.tsx');
    assert.ok(isFile(routerPath), `${app} is missing src/router.tsx`);
    const routerSource = readFileSync(routerPath, 'utf8');
    assert.doesNotMatch(
      routerSource,
      /\b(?:parseSearch|stringifySearch)\b/u,
      `${app} router.tsx must keep TanStack default search parsing for SSR hydration parity`
    );
  }
});
