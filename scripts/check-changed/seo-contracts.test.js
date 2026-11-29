const assert = require('node:assert/strict');
const test = require('node:test');
const { planChecks } = require('./plan.js');

const tests = [
  'src/seo.test.ts',
  'src/next-config.test.ts',
  'src/common/metadata.test.ts',
];
const id = 'vitest:app-seo-contracts';

function stepsFor(file, status = 'M') {
  return planChecks([{ file, status }], {
    exists: () => false,
    hasVitest: (workspace) => workspace === 'packages/utils',
    readMeetDurableRoomTests: () => [],
    workspaces: [],
  }).steps;
}

test('SEO header and metadata tests follow the registry and app source inputs', () => {
  for (const [file, status] of [
    ['packages/utils/src/seo-policy.json', 'M'],
    ['scripts/app-directories.json', 'M'],
    ['apps/new-next-app/package.json', 'A'],
    ['apps/finance/next.config.ts', 'M'],
    ['apps/finance/next-config.seo.ts', 'D'],
    ['apps/finance/src/app/[locale]/layout.tsx', 'D'],
    ['apps/finance/src/app/robots.ts', 'A'],
    ['apps/tools/public/sitemap.xml', 'A'],
    ['apps/tools/src/app/[locale]/qr/page.tsx', 'M'],
    ['apps/web/src/lib/seo/public-routes.generated.json', 'M'],
    ['apps/web/src/app/[locale]/(marketing)/privacy/layout.tsx', 'D'],
    ['apps/mobile/web/index.html', 'M'],
    ['apps/docs/docs.json', 'M'],
    ['packages/utils/src/common/metadata.ts', 'M'],
    ['bun.lock', 'M'],
  ]) {
    const step = stepsFor(file, status).find((step) => step.id === id);
    assert.equal(step?.cwd, 'packages/utils', file);
    assert.deepEqual(step.explicitVitestTests, tests, file);
    assert.deepEqual(
      step.args,
      ['x', '--no-install', 'vitest', 'run', '--maxWorkers=2', ...tests],
      file
    );
  }
  for (const file of [
    'README.md',
    'apps/finance/src/proxy.ts',
    'packages/types/src/index.ts',
  ]) {
    assert.ok(!stepsFor(file).some((step) => step.id === id), file);
  }
});

test('regular related selection excludes directly planned SEO contract tests', () => {
  const related = stepsFor('packages/utils/src/seo.ts').find(
    ({ id }) => id === 'vitest:packages/utils'
  );
  for (const file of tests) assert.ok(related.args.includes(file), file);
  assert.equal(
    related.args.filter((arg) => arg === '--exclude').length,
    tests.length
  );
});
