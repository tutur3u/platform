const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  affectsDocsInventory,
  collect,
  defaultPageMetadata,
  generate,
  isInventoryInput,
} = require('./generate-docs-inventory');

function tempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-inventory-'));
  const write = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  };
  write('apps/admin/package.json', JSON.stringify({ name: '@tuturuuu/admin' }));
  write('packages/ui/package.json', JSON.stringify({ name: '@tuturuuu/ui' }));
  return { root, write };
}

test('skips directories that hold only ignored build output', (t) => {
  const { root, write } = tempRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // A moved workspace leaves its ignored output behind in reused checkouts.
  write('apps/infrastructure/node_modules/.bin/tool', '');
  write('apps/infrastructure/.turbo/turbo-build.log', '');
  write('packages/old/dist/index.js', '');

  const { apps, manifests } = collect(root);
  assert.deepEqual(
    apps.map((app) => app.name),
    ['admin']
  );
  assert.deepEqual(
    manifests.map((entry) => entry.directory),
    ['apps/admin', 'packages/ui']
  );
});

test('keeps a directory that has source next to its build output', (t) => {
  const { root, write } = tempRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write('apps/tool/node_modules/.bin/x', '');
  write('apps/tool/README.md', '# Tool');

  assert.deepEqual(
    collect(root).apps.map((app) => app.name),
    ['admin', 'tool']
  );
});

test('new generated pages get the required audit front matter', () => {
  assert.deepEqual(
    defaultPageMetadata(
      'reference/repository/routes/web-9.mdx',
      new Date('2026-11-28T20:00:00Z')
    ),
    ['updatedAt: "2026-11-29"', 'audience: developers']
  );
  assert.deepEqual(defaultPageMetadata('../docs.json'), []);
});

test('isInventoryInput matches every direct docs-inventory input and skips unrelated or paused paths', () => {
  for (const file of [
    'package.json',
    'bun.lock',
    'packages/satellite/package.json',
    'apps/web/package.json',
    'apps/web/next.config.ts',
    'apps/rewise/start-bridge.routes.json',
    'apps/web/src/app/api/v1/workspaces/[wsId]/chat/unread/route.ts',
    'apps/web/src/app/[locale]/page.tsx',
    'packages/utils/src/seo-policy.json',
    'packages/utils/src/platform-release.ts',
    'apps/mobile/pubspec.yaml',
    'apps/mobile/pubspec.lock',
    'apps/discord/pyproject.toml',
    'apps/discord/uv.lock',
    'apps/docs/docs.json',
    'apps/docs/mintlify-version.json',
    'apps/docs/reference/repository/catalog.mdx',
    'scripts/generate-docs-inventory.js',
    'scripts/paused-runtimes.js',
    'scripts/app-directories.json',
    'scripts/safe-fs.js',
  ]) {
    assert.equal(isInventoryInput(file), true, file);
  }
  for (const file of [
    'README.md',
    'packages/lib/src/a.ts',
    'apps/web/src/components/button.tsx',
    'apps/web/src/app/api/v1/chat/route.test.ts',
    'apps/docs/build/development-tools/pre-push-checks.mdx',
    'apps/backend/package.json',
    'apps/tanstack-web/src/app/page.tsx',
  ]) {
    assert.equal(isInventoryInput(file), false, file);
  }
});

test('affectsDocsInventory detects added and removed package-less app directories', (t) => {
  const { root, write } = tempRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write('apps/docs/reference/repository/routes/admin.mdx', '# admin\n');
  write('apps/docs/reference/repository/routes/gone.mdx', '# gone\n');
  write('apps/worker/cloudflare.config.ts', '{}');

  assert.equal(
    affectsDocsInventory(
      [{ status: 'A', file: 'apps/admin/src/util.ts' }],
      root
    ),
    false
  );
  assert.equal(
    affectsDocsInventory(
      [{ status: 'A', file: 'apps/worker/cloudflare.config.ts' }],
      root
    ),
    true
  );
  assert.equal(
    affectsDocsInventory([{ status: 'D', file: 'apps/gone/README.md' }], root),
    true
  );
  assert.equal(
    affectsDocsInventory(
      [{ status: 'A', file: 'apps/backend/src/main.rs' }],
      root
    ),
    false
  );
});

test('stale inventory check error tells developers how to refresh', (t) => {
  const { root, write } = tempRepo();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write('package.json', JSON.stringify({ packageManager: 'bun@1.4.4' }));
  write('bun.lock', JSON.stringify({ packages: {} }));
  write('packages/utils/src/seo-policy.json', '{}');
  write(
    'packages/utils/src/platform-release.ts',
    "export const TUTURUUU_PLATFORM_VERSION = '0.1.0';\n"
  );
  write('apps/mobile/pubspec.yaml', 'version: 1.0.0\n');
  write(
    'apps/mobile/pubspec.lock',
    'packages:\n  a:\n    version: "1.0.0"\nsdks:\n'
  );
  write('apps/discord/pyproject.toml', 'version = "1.0.0"\n');
  write('apps/discord/uv.lock', '[[package]]\nname = "a"\nversion = "1.0.0"\n');
  write('apps/docs/mintlify-version.json', JSON.stringify({ version: '4' }));
  write(
    'apps/docs/docs.json',
    JSON.stringify({ navigation: { group: 'Reference', pages: [] } })
  );

  assert.throws(
    () => generate({ root, check: true }),
    /Stale documentation inventory:[\s\S]*node scripts\/generate-docs-inventory\.js/
  );
});
