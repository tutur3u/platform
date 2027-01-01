const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  APP_ROUTER_DIRECTORY,
  NATIVE_GUARD_APPS,
  NATIVE_GUARD_TEST,
  PUBLIC_BOUNDARY_APPS,
  PUBLIC_BOUNDARY_FILES,
} = require('./proxy-guard-scopes.js');

// The public boundary files this guard reads, named once in the shared scope.
const [VOID_CONFIG, PUBLIC_WORKER, PUBLIC_BOUNDARY_TEST] =
  PUBLIC_BOUNDARY_FILES;

const repoRoot = path.resolve(__dirname, '..');
const appsDir = path.join(repoRoot, 'apps');

// Apps whose API guard is checked here: every app with a Next dependency or an
// App Router tree, plus the native Start apps named in NATIVE_GUARD_APPS. An
// app stays covered after it drops its Next dependency.
function getGuardedApps() {
  return fs
    .readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((appName) => {
      const packageJsonPath = path.join(appsDir, appName, 'package.json');
      if (!fs.existsSync(packageJsonPath)) {
        return false;
      }

      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      return (
        Boolean(packageJson.dependencies?.next) ||
        NATIVE_GUARD_APPS.includes(appName) ||
        fs.existsSync(path.join(appsDir, appName, APP_ROUTER_DIRECTORY))
      );
    });
}

// Native Start apps (e.g. Shortener) have no App Router tree and do not build
// with `next build`.
function isNativeStartApp(appName) {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(appsDir, appName, 'package.json'), 'utf8')
  );
  return (
    !fs.existsSync(path.join(appsDir, appName, APP_ROUTER_DIRECTORY)) &&
    !/\bnext\s+build\b/.test(packageJson.scripts?.build ?? '')
  );
}

function getProxyApps() {
  return getGuardedApps().filter((app) => !isNativeStartApp(app));
}

// Native Start apps prove their guard wiring behaviourally in
// NATIVE_GUARD_TEST, which drives the real Worker entry with only the shared
// guard verdict and network faked.

test('every App Router app under apps/ has a src/proxy.ts file', () => {
  const apps = getProxyApps();

  for (const appName of apps) {
    const proxyPath = path.join(appsDir, appName, 'src', 'proxy.ts');
    assert.ok(
      fs.existsSync(proxyPath),
      `Expected ${appName} to define ${path.relative(repoRoot, proxyPath)}`
    );
  }
});

// Secretless guest showcases disable Next middleware entirely. Their deployed
// Worker entry gates every request through cloudflare/public-boundary.mjs
// (allowlisted routes only, cookies and credentials stripped), so importing
// the shared guard would pull a credentialed client into a secretless Worker.
// PUBLIC_BOUNDARY_APPS lists them.

function assertPublicBoundaryApp(appName, proxySource) {
  const app = path.join(appsDir, appName);
  const read = (file) => fs.readFileSync(path.join(app, file), 'utf8');
  assert.match(
    proxySource,
    /matcher:\s*\[\]/,
    `Expected ${appName} proxy to disable middleware matching`
  );
  assert.match(
    read(VOID_CONFIG),
    /main: '\.\/cloudflare\/public-worker\.ts'/,
    `Expected ${appName} to deploy through its public Worker boundary`
  );
  assert.match(
    read(PUBLIC_WORKER),
    /const refused = publicBoundary\(request, env\);\s*if \(refused\) return refused;/,
    `Expected ${appName} public Worker to gate requests before dispatch`
  );
  assert.ok(
    fs.existsSync(path.join(app, PUBLIC_BOUNDARY_TEST)),
    `Expected ${appName} to test its public Worker boundary`
  );
}

test('every app proxy uses the shared API guard or the web-specific guard path', () => {
  const apps = getProxyApps();

  for (const appName of apps) {
    const proxyPath = path.join(appsDir, appName, 'src', 'proxy.ts');
    const source = fs.readFileSync(proxyPath, 'utf8');

    if (PUBLIC_BOUNDARY_APPS.includes(appName)) {
      assertPublicBoundaryApp(appName, source);
      continue;
    }

    if (appName === 'web') {
      assert.match(
        source,
        /validateRequestEmojiLimit|guardApiProxyRequest/,
        `Expected ${appName} proxy to validate guarded API traffic`
      );
      continue;
    }

    assert.match(
      source,
      /guardApiProxyRequest/,
      `Expected ${appName} proxy to use guardApiProxyRequest`
    );
  }
});

test('native Start apps own a behavioural Worker API guard test', () => {
  const nativeApps = getGuardedApps().filter(isNativeStartApp);

  for (const appName of nativeApps) {
    const appDir = path.join(appsDir, appName);
    const testPath = path.join(appDir, NATIVE_GUARD_TEST);
    assert.ok(
      fs.existsSync(testPath),
      `Expected ${appName} to prove its Worker API guard in ${path.relative(repoRoot, testPath)}`
    );
    const source = fs.readFileSync(testPath, 'utf8');
    // The real Worker entry runs; only the guard verdict and fetch are faked.
    assert.match(source, /import\('\.\.\/\.\.\/cloudflare\/worker'\)/);
    assert.match(source, /vi\.mock\('@tuturuuu\/utils\/api-proxy-guard'/);
    assert.match(source, /vi\.stubGlobal\('fetch'/);
    assert.match(source, /expect\(upstream\)\.not\.toHaveBeenCalled\(\)/);
    assert.match(
      fs.readFileSync(path.join(appDir, 'vitest.config.ts'), 'utf8'),
      /'src\/native\/\*\*\/\*\.test\.\{ts,tsx\}'/,
      `Expected ${appName}'s unit suite to run ${NATIVE_GUARD_TEST}`
    );
  }
});
