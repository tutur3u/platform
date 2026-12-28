const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  findRetiredModels,
  isScannedFile,
  readCandidates,
  SCRIPT,
  searchStems,
} = require('./check-retired-ai-models.js');
const list = require('../packages/ai/src/credits/retired-models.json');

const TEACH = 'apps/teach/src/app/api/ai/course/route.ts';
const names = (file, source, models = list) =>
  findRetiredModels([{ file, source }], models).map(({ name }) => name);

test('a switched-off model in a route is reported with its line', () => {
  const source = "const a = 1;\nconst model = google('gemini-2.0-flash');\n";
  assert.deepEqual(findRetiredModels([{ file: TEACH, source }], list), [
    {
      ends: '2026-06-01',
      file: TEACH,
      line: 2,
      name: 'gemini-2.0-flash',
      replacement: 'gemini-2.5-flash-lite',
    },
  ]);
});

test('constants, SQL defaults and environment examples are covered', () => {
  for (const [file, source, name] of [
    [
      'apps/hive/src/x.ts',
      "const M = 'google/imagen-4.0-generate-001';",
      'imagen-4.0-generate-001',
    ],
    [
      'apps/database/supabase/migrations/20270101000000_x.sql',
      "default 'google/imagen-4.0-fast-generate-001'",
      'imagen-4.0-fast-generate-001',
    ],
    ['apps/ai/env.example', 'MODEL=text-embedding-004', 'text-embedding-004'],
    [
      'apps/mobile/lib/x.dart',
      "const m = 'gemini-3-pro-preview';",
      'gemini-3-pro-preview',
    ],
  ]) {
    assert.deepEqual(names(file, source), [name], file);
  }
});

test('only the whole name counts', () => {
  assert.deepEqual(names(TEACH, "'gemini-2.0-flash-lite'"), [
    'gemini-2.0-flash-lite',
  ]);
  assert.deepEqual(names(TEACH, "'my-gemini-2.0-flash'"), []);
  assert.deepEqual(names(TEACH, '// was gemini-2.0-flash.'), [
    'gemini-2.0-flash',
  ]);
});

test('models that still answer are allowed', () => {
  for (const { name, state } of list.models) {
    assert.deepEqual(names(TEACH, `'${name}'`), state === 'off' ? [name] : []);
  }
});

test('an exception covers its own file and models only', () => {
  const file = 'packages/ai/src/generate/models.ts';
  assert.deepEqual(names(file, "'gemini-2.0-flash'"), []);
  assert.deepEqual(names(file, "'imagen-4.0-generate-001'"), [
    'imagen-4.0-generate-001',
  ]);
  assert.deepEqual(names(TEACH, "'gemini-2.0-flash'"), ['gemini-2.0-flash']);
});

test('history, tests and docs are not scanned', () => {
  for (const file of [
    'apps/database/supabase/migrations/20260101000000_x.sql',
    'apps/docs/platform/ai/models.mdx',
    'apps/web/e2e/ai-credits.spec.ts',
    'apps/mobile/test/x_test.dart',
    'packages/ai/CHANGELOG.md',
    'packages/ai/src/x.test.ts',
    'packages/ai/src/credits/retired-models.json',
    'scripts/x.js',
  ]) {
    assert.equal(isScannedFile(file), false, file);
  }
  assert.equal(isScannedFile('packages/ai/src/latest/x.ts'), true);
});

test('the search finds tracked and new files', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'retired-models-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: root });
    for (const [file, text] of [
      ['apps/a/src/tracked.ts', "'gemini-2.0-flash'"],
      ['packages/b/src/new.ts', "'google/imagen-4.0-generate-001'"],
      ['packages/b/src/other.ts', "'claude'"],
    ]) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    spawnSync('git', ['add', 'apps'], { cwd: root });
    assert.deepEqual(
      findRetiredModels(readCandidates(list, root), list).map(
        ({ file }) => file
      ),
      ['apps/a/src/tracked.ts', 'packages/b/src/new.ts']
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('this repository names no switched-off model', () => {
  const root = path.resolve(__dirname, '..');
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(status, 0, stderr);
});

test('the list is complete and consistent', () => {
  const states = new Set(['off', 'rerouted', 'aliased', 'ending']);
  const byName = new Map(list.models.map((model) => [model.name, model]));
  assert.equal(byName.size, list.models.length);
  for (const { ends, name, provider, replacement, state } of list.models) {
    assert.ok(states.has(state), name);
    assert.match(ends, /^\d{4}-\d{2}-\d{2}$/u, name);
    assert.ok(list.sources[provider], name);
    if (state === 'ending') continue;
    assert.ok(replacement, name);
    assert.notEqual(byName.get(replacement)?.state, 'off', name);
  }
  for (const { file, models, reason } of list.exceptions) {
    assert.ok(reason, file);
    for (const name of models) assert.ok(byName.has(name), `${file} ${name}`);
  }
  assert.ok(searchStems(list.models).every((stem) => stem.length > 4));
});
