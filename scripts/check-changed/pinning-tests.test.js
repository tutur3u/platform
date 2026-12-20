const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main } = require('../check-changed.js');
const { findPinningTests } = require('./pinning-tests.js');

function repository(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-pinning-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), source);
  }
  return root;
}

test('selects tests that name a workflow by file name, path or joined segments', (t) => {
  const root = repository(t, {
    'scripts/ci/by-name.test.mjs': "readWorkflow('demo-release.yaml');\n",
    'scripts/ci/by-path.test.js':
      "read('.github/workflows/demo-release.yaml');\n",
    'scripts/ci/by-segments.test.js':
      "path.join(root, '.github',\n  'workflows', 'demo-release.yaml');\n",
    'scripts/ci/unrelated.test.js': "readWorkflow('other-release.yaml');\n",
  });
  assert.deepEqual(
    findPinningTests(root, ['.github/workflows/demo-release.yaml']),
    [
      'scripts/ci/by-name.test.mjs',
      'scripts/ci/by-path.test.js',
      'scripts/ci/by-segments.test.js',
    ]
  );
});

test('selects tests that import a changed script relatively', (t) => {
  const root = repository(t, {
    'scripts/ci/imports.test.js': "require('../tools/plan');\n",
    'scripts/ci/url.test.mjs':
      "new URL('../tools/plan.js', import.meta.url);\n",
    'scripts/ci/directory.test.js': "require('../tools');\n",
    'scripts/tools/plan.js': '',
    'scripts/tools/index.js': '',
  });
  assert.deepEqual(findPinningTests(root, ['scripts/tools/plan.js']), [
    'scripts/ci/imports.test.js',
    'scripts/ci/url.test.mjs',
  ]);
  assert.deepEqual(findPinningTests(root, ['scripts/tools/index.js']), [
    'scripts/ci/directory.test.js',
  ]);
});

test('matches whole file names only', (t) => {
  const root = repository(t, {
    'scripts/longer-name.test.js': "read('ci-plan.js');\n",
    'scripts/longer-extension.test.js': "read('plan.json');\n",
    'scripts/exact.test.js': '// Covers plan.js.\n',
  });
  assert.deepEqual(findPinningTests(root, ['tools/plan.js']), [
    'scripts/exact.test.js',
  ]);
});

test('bare script reads name the root manifest, not a workspace manifest', (t) => {
  const root = repository(t, {
    'scripts/bare.test.js': "read('package.json');\n",
    'scripts/qualified.test.js':
      "join(root, 'apps', 'demo', 'package.json');\n",
    'scripts/root-manifest.test.js': "require('../package.json');\n",
  });
  assert.deepEqual(findPinningTests(root, ['apps/demo/package.json']), [
    'scripts/qualified.test.js',
  ]);
  assert.deepEqual(findPinningTests(root, ['package.json']), [
    'scripts/bare.test.js',
    'scripts/root-manifest.test.js',
  ]);
});

test('skips fixtures and emitted-Worker tests', (t) => {
  const root = repository(t, {
    'scripts/fixtures/sample.test.js': "read('demo-release.yaml');\n",
    'scripts/demo-built-worker.test.mjs': "read('demo-release.yaml');\n",
    'scripts/kept.test.js': "read('demo-release.yaml');\n",
  });
  assert.deepEqual(findPinningTests(root, ['demo-release.yaml']), [
    'scripts/kept.test.js',
  ]);
});

test('a repository without script tests selects nothing', (t) => {
  assert.deepEqual(findPinningTests(repository(t, {}), ['a.yaml']), []);
  const root = repository(t, { 'scripts/helper.js': '' });
  assert.deepEqual(findPinningTests(root, ['scripts/helper.js']), []);
});

// The workflow's pinning test is neither its sibling by directory nor a test
// that scans every workflow; only the name reference selects it.
test('check:changed runs the test that pins an edited workflow', () => {
  const logs = [];
  const status = main(
    [
      '--base',
      'HEAD',
      '--no-ttr',
      '--dry-run',
      '--only',
      'script-tests',
      '--files',
      '.github/workflows/wave1-native-production.yaml',
    ],
    { log: (line) => logs.push(line), guidanceAffected: () => false }
  );
  assert.equal(status, 0);
  const command = logs.find((line) => line.startsWith('  script-tests:'));
  assert.ok(command, logs.join('\n'));
  assert.ok(
    command.split(' ').includes('scripts/ci/wave1-native-production.test.mjs'),
    command
  );
});
