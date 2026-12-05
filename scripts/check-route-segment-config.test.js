const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  findSegmentConfigs,
  isScannedFile,
  scanRouteSegmentConfigs,
} = require('./check-route-segment-config.js');

test('the repository has no route segment configs cacheComponents rejects', () => {
  assert.deepEqual(scanRouteSegmentConfigs(), []);
});

test('reports dynamic, revalidate and fetchCache exports', () => {
  const source = [
    "import { connection } from 'next/server';",
    "export const dynamic = 'force-dynamic';",
    'export const revalidate = 60;',
    "export let fetchCache = 'force-no-store';",
    "export const runtime = 'nodejs';",
    'const dynamic = 1;',
  ].join('\n');
  assert.deepEqual(findSegmentConfigs(source), [
    { line: 2, name: 'dynamic' },
    { line: 3, name: 'revalidate' },
    { line: 4, name: 'fetchCache' },
  ]);
});

test('scans App Router files of active apps only', () => {
  assert.equal(isScannedFile('apps/web/src/app/[locale]/page.tsx'), true);
  assert.equal(isScannedFile('apps/web/src/app/api/v1/x/route.ts'), true);
  assert.equal(isScannedFile('apps/web/src/app/api/v1/x/route.test.ts'), false);
  assert.equal(isScannedFile('apps/tanstack-web/src/app/page.tsx'), false);
  assert.equal(isScannedFile('apps/web/src/lib/page.tsx'), false);
});

test('a new segment config in an app route fails the scan', () => {
  const files = {
    'apps/finance/next.config.ts': '',
    'apps/finance/src/app/[locale]/page.tsx':
      "export const dynamic = 'force-dynamic';\n",
  };
  assert.deepEqual(
    scanRouteSegmentConfigs({
      files: Object.keys(files),
      readText: (file) => files[file],
    }),
    [
      {
        file: 'apps/finance/src/app/[locale]/page.tsx',
        line: 1,
        name: 'dynamic',
      },
    ]
  );
});

test('ignores source examples and detects aliased and same-line value exports', () => {
  const source = [
    '/*',
    'export const dynamic = "example";',
    '*/',
    'export type { Cache as fetchCache } from "./types";',
    'const setting = 0; export { setting as revalidate };',
    'export const other = true, dynamic = "force-dynamic";',
  ].join('\n');
  assert.deepEqual(findSegmentConfigs(source), [
    { line: 5, name: 'revalidate' },
    { line: 6, name: 'dynamic' },
  ]);
});

test('only Next segment entrypoints supply route configuration', () => {
  assert.equal(isScannedFile('apps/web/src/app/api/v1/x/helpers.ts'), false);
  assert.equal(isScannedFile('apps/web/src/app/posts/layout.tsx'), true);
});

test('JS and MJS segment entrypoints may use JSX', () => {
  const source =
    'export const dynamic = "force-dynamic"; export default () => <div />;';
  for (const file of ['page.js', 'page.mjs']) {
    assert.deepEqual(findSegmentConfigs(source, file), [
      { line: 1, name: 'dynamic' },
    ]);
  }
});

test('follows relative star exports and reports the forbidden declaration', () => {
  const files = {
    'apps/web/next.config.ts': '',
    'apps/web/src/app/example/page.tsx': 'export * from "./settings";',
    'apps/web/src/app/example/settings.ts': 'export const revalidate = 0;',
    'apps/web/src/app/harmless/page.tsx': 'export * from "./settings";',
    'apps/web/src/app/harmless/settings.ts': 'export const runtime = "nodejs";',
  };
  assert.deepEqual(
    scanRouteSegmentConfigs({
      files: Object.keys(files),
      readText: (file) => files[file] ?? null,
    }),
    [
      {
        file: 'apps/web/src/app/example/settings.ts',
        line: 1,
        name: 'revalidate',
      },
    ]
  );
});

test('a committed route violation cannot be hidden by a working-tree edit', (t) => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-config-tree-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-C', rootDir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'vhpx');
  git('config', 'user.email', 'contact@vohoangphuc.com');
  git('config', 'core.hooksPath', path.join(rootDir, '.git', 'fixture-hooks'));
  const file = 'apps/web/src/app/route.ts';
  const config = 'apps/web/next.config.ts';
  fs.mkdirSync(path.dirname(path.join(rootDir, file)), { recursive: true });
  fs.writeFileSync(path.join(rootDir, config), '');
  fs.writeFileSync(path.join(rootDir, file), 'export const revalidate = 0;');
  git('add', '--', file, config);
  git('commit', '-qm', 'test: app route fixture');
  const commit = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(rootDir, file), '');
  assert.deepEqual(scanRouteSegmentConfigs({ rootDir, commit }), [
    { file, line: 1, name: 'revalidate' },
  ]);
  assert.deepEqual(scanRouteSegmentConfigs({ rootDir }), []);
});
