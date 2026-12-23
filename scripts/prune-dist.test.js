const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pruneDist } = require('./prune-dist.js');

test('only outputs the current sources emit stay in dist', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-dist-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (file) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), '');
  };
  const live = [
    'a.js',
    'a.js.map',
    'a.d.ts',
    'a.d.ts.map',
    'deep/b.js',
    'c.mjs',
    'c.d.mts',
    'data.json',
    'name.d.js',
    'name.d.d.ts',
    'tsconfig.tsbuildinfo',
  ];
  // `plain` became a declaration file and `script` is JavaScript: no output.
  const stale = ['gone.js', 'gone.d.ts', 'plain.js', 'plain.d.ts', 'script.js'];
  for (const source of [
    ...['a.ts', 'deep/b.tsx', 'c.mts', 'data.json', 'name.d.tsx'],
    ...['plain.d.ts', 'script.js'],
  ])
    put(`src/${source}`);
  for (const file of [...live, ...stale]) put(`dist/${file}`);
  assert.deepEqual(pruneDist(root).sort(), stale.sort());
  for (const file of live)
    assert.ok(fs.existsSync(path.join(root, 'dist', file)), file);
});

test('the Hive image copies the script its package builds call', () => {
  const root = path.join(__dirname, '..');
  const { scripts } = JSON.parse(
    fs.readFileSync(path.join(root, 'packages/types/package.json'), 'utf8')
  );
  assert.match(scripts.build, /scripts\/prune-dist\.js/);
  const dockerfile = fs.readFileSync(
    path.join(root, 'apps/hive/Dockerfile'),
    'utf8'
  );
  const builder = dockerfile.slice(
    dockerfile.indexOf(' AS builder'),
    dockerfile.indexOf(' AS runner')
  );
  const copy = builder.search(
    /^COPY .*scripts\/prune-dist\.js.* \.\/scripts\/$/m
  );
  assert.ok(copy > 0 && copy < builder.indexOf('turbo:local run build'));
});
