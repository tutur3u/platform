const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { currentToolchain, strictDigests } = require('./turbo-snapshot-strict');

const root = path.resolve(__dirname, '../..');
const hosted = { ImageOS: 'ubuntu24', ImageVersion: '20261214.36.1' };

test('a new version of the runner image keeps results, another system does not', () => {
  const first = currentToolchain(hosted);
  const later = { ...hosted, ImageVersion: '20261220.41.1' };
  assert.deepEqual(currentToolchain(later), first);
  assert.notDeepEqual(currentToolchain({ ...hosted, ImageOS: 'x' }), first);
  // Without an image, as on our own machines, no digest can be made.
  for (const env of [{}, { ImageOS: 'ubuntu24' }, { ImageVersion: '1' }])
    assert.throws(
      () => strictDigests({ cwd: root, toolchain: currentToolchain(env) }),
      /Unknown toolchain/
    );
});

test('Type Check names exact versions of Node and Bun in both jobs', () => {
  const file = path.join(root, '.github/workflows/type-check.yaml');
  const text = fs.readFileSync(file, 'utf8');
  const pins = ['type-check', 'type-check-pr'].map((job) => {
    const body = text
      .split('\n  ' + job + ':\n')[1]
      .split(/\n {2}[\w-]+:\n/)[0];
    return ['node', 'bun'].map(
      (tool) =>
        new RegExp('\\n\\s+' + tool + '-version: (\\d+\\.\\d+\\.\\d+)\\n').exec(
          body
        )?.[1]
    );
  });
  assert.ok(pins[0].every(Boolean), 'missing exact version');
  assert.deepEqual(pins[0], pins[1]);
});

test('tuturuuu.ci.ts counts for packages/utils, whose test imports it, only', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      { cwd }
    );
  const digests = (files) => {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
      fs.writeFileSync(path.join(cwd, file), text);
    }
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    const toolchain = currentToolchain(hosted);
    return new Map(
      [...strictDigests({ cwd, toolchain }).digests].map(([dir, item]) => [
        dir,
        item.digest,
      ])
    );
  };
  const manifest = (name, dependencies = {}) =>
    JSON.stringify({
      name: '@tuturuuu/' + name,
      scripts: { 'type-check': 'tsc --project tsconfig.json' },
      dependencies,
    });
  // The import as it stands in the repository.
  const importer = 'packages/utils/test/public-fetch-workerd.test.mjs';
  const line = fs
    .readFileSync(path.join(root, importer), 'utf8')
    .split('\n')
    .find((text) => text.includes('tuturuuu.ci.ts'));
  assert.ok(line, 'the test does not import tuturuuu.ci.ts');
  git('init', '-q');
  const topology = 'scripts/ci/production-serving-topology.ts';
  let before = digests({
    'package.json': '{"workspaces":["apps/*","packages/*"]}',
    'tuturuuu.ci.ts': "import type { A } from './" + topology + "';",
    [topology]: '1',
    'packages/utils/package.json': manifest('utils'),
    'packages/utils/src/index.ts': 'export {}',
    [importer]: line,
    'apps/web/package.json': manifest('web', {
      '@tuturuuu/utils': 'workspace:*',
    }),
  });
  assert.equal(before.size, 2);
  for (const files of [
    { [topology]: '2' },
    { 'tuturuuu.ci.ts': 'export const ci = {};' },
  ]) {
    const after = digests(files);
    const changed = [...before].filter(([dir, id]) => after.get(dir) !== id);
    assert.deepEqual(
      changed.map(([dir]) => dir),
      ['packages/utils']
    );
    before = after;
  }
});
