const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { missingDistPackages, typeCheckProjects } = require('./type-check.js');

test('typeCheckProjects follows script chains and checker flags', () => {
  assert.deepEqual(
    typeCheckProjects('apps/calendar', {
      'type-check': 'bun run type-check:app && bun run type-check:worker',
      'type-check:app': 'tsc --noEmit --project tsconfig.json',
      'type-check:worker': 'tsc --noEmit -p tsconfig.worker.json',
    }),
    ['apps/calendar/tsconfig.json', 'apps/calendar/tsconfig.worker.json']
  );
  assert.deepEqual(
    typeCheckProjects('apps/web', {
      'type-check': 'node ../../scripts/run-tsc-build.js --build',
    }),
    ['apps/web/tsconfig.json']
  );
  assert.deepEqual(
    typeCheckProjects('packages/types', {
      'type-check': 'tsc --project tsconfig.build.json',
    }),
    ['packages/types/tsconfig.build.json']
  );
  assert.deepEqual(typeCheckProjects('packages/x', { lint: 'oxc' }), []);
  assert.deepEqual(
    typeCheckProjects('packages/x', { 'type-check': 'vue-tsc --noEmit' }),
    []
  );
});

function tempRepo(packages) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-changed-'));
  for (const [dir, manifest, built] of packages) {
    const packageDir = path.join(root, 'packages', dir);
    fs.mkdirSync(packageDir, { recursive: true });
    fs.writeFileSync(
      path.join(packageDir, 'package.json'),
      JSON.stringify(manifest)
    );
    if (built) {
      fs.mkdirSync(path.join(packageDir, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(packageDir, 'dist/index.d.ts'), '');
    }
  }
  return root;
}

test('missingDistPackages reports only unbuilt dist-typed packages', () => {
  const root = tempRepo([
    ['types', { name: '@tuturuuu/types', types: './dist/index.d.ts' }, false],
    [
      'supabase',
      {
        name: '@tuturuuu/supabase',
        exports: { '.': { types: './dist/index.d.ts' } },
      },
      true,
    ],
    ['icons', { name: '@tuturuuu/icons', types: './src/index.ts' }, false],
  ]);
  assert.deepEqual(
    [...missingDistPackages(root)],
    [['@tuturuuu/types', 'packages/types']]
  );
});
