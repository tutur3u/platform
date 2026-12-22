const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { main } = require('../check-changed.js');
const { selectLocalChecks } = require('../ci/check-map.js');

const ROOT = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function plannedShadcnStep(file) {
  const logs = [];
  const status = main(
    [
      '--base',
      'HEAD',
      '--no-ttr',
      '--dry-run',
      '--only',
      'shadcn-lint',
      '--files',
      file,
    ],
    {
      log: (line) => logs.push(line),
      guidanceAffected: () => false,
      selectAffected: () => ({ ok: false }),
    }
  );
  assert.equal(status, 0);
  return logs.find((line) => line.startsWith('  shadcn-lint:'));
}

test('check:changed runs the shadcn ratchet for a changed UI source', () => {
  assert.equal(
    plannedShadcnStep('packages/ui/src/components/ui/button.tsx'),
    '  shadcn-lint: node scripts/ci/shadcn-lint.mjs'
  );
});

test('every input of the shadcn ratchet selects it', () => {
  for (const file of [
    'apps/web/src/app/layout.tsx',
    'packages/ui/src/globals.css',
    'packages/ui/package.json',
    'package.json',
    'bun.lock',
    '.oxlintrc.shadcn.json',
    'scripts/ci/shadcn-lint.mjs',
    'scripts/ci/shadcn-lint.baseline.json',
  ]) {
    assert.ok(selectLocalChecks([file]).has('shadcn-lint'), file);
  }
});

test('changes the ratchet does not read leave it out', () => {
  for (const file of [
    'apps/docs/build/development-tools/pre-push-checks.mdx',
    'apps/mobile/lib/main.dart',
    'apps/tanstack-web/src/router.tsx',
    'apps/lumen/app/src/ui/main.tsx',
    'apps/desktop/app/src/main/main.ts',
    'apps/backend/scripts/tool.js',
    '.github/workflows/oxc-check.yaml',
    'scripts/check-changed.js',
  ]) {
    assert.equal(selectLocalChecks([file]).has('shadcn-lint'), false, file);
  }
});

test('the local step runs the same script as lint and the Oxc workflow', () => {
  const { scripts } = JSON.parse(read('package.json'));
  assert.equal(scripts['lint:shadcn'], 'node scripts/ci/shadcn-lint.mjs');
  assert.match(
    read('.github/workflows/oxc-check.yaml'),
    /run: bun run lint:shadcn\n/
  );
});
