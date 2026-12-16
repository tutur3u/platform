import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { workspaceResolver } from './workspace-module-resolver.mjs';

const root = mkdtempSync(join(tmpdir(), 'workspace-resolver-'));
after(() => rmSync(root, { recursive: true, force: true }));

function write(path, content = 'export {};') {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(
    join(root, path),
    typeof content === 'string' ? content : JSON.stringify(content)
  );
}

write('packages/kit/package.json', {
  name: '@tuturuuu/kit',
  imports: {
    '#env': { workerd: './src/env-worker.ts', default: './src/env.ts' },
    '#session': { workerd: '@tuturuuu/plain', browser: './src/env.ts' },
    '#gone': { workerd: '@tuturuuu/missing', browser: './src/env.ts' },
    '#external': 'some-npm-package',
  },
  exports: {
    '.': { types: './dist/index.d.ts', default: './dist/index.js' },
    './edge': {
      workerd: './src/edge-worker.ts',
      types: './dist/edge.d.ts',
      default: './src/edge-stub.ts',
    },
    './*': './src/public/*.ts',
    './server/*': './src/server/*.ts',
    './typed': { types: './dist/typed.d.ts' },
    './built-mjs': {
      workerd: './dist/edge-worker.mjs',
      default: './src/edge-stub.ts',
    },
    './built-dir': { workerd: './dist/edge-dir.js' },
    './half': { workerd: './dist/gone.mjs', default: './src/edge-stub.ts' },
  },
});
for (const file of [
  'packages/kit/src/index.ts',
  'packages/kit/dist/index.js',
  'packages/kit/dist/index.d.ts',
  'packages/kit/src/edge-worker.ts',
  'packages/kit/src/edge-stub.ts',
  'packages/kit/dist/edge.d.ts',
  'packages/kit/src/public/token.ts',
  'packages/kit/src/server/token.ts',
  'packages/kit/src/env.ts',
  'packages/kit/src/env-worker.ts',
  'packages/kit/dist/typed.d.ts',
  'packages/kit/src/lib/util.ts',
  'packages/kit/src/edge-dir/index.ts',
  // Stale build output must not win over source.
  'packages/kit/dist/edge-worker.mjs',
])
  write(file);
write('packages/plain/package.json', {
  name: '@tuturuuu/plain',
  main: 'src/main.ts',
});
write('packages/plain/src/main.ts');

const resolve = workspaceResolver(root);
const from = 'packages/kit/src/index.ts';

test('built output maps back to source and declarations never load', () => {
  assert.deepEqual(resolve('@tuturuuu/kit', from), [
    'packages/kit/src/index.ts',
  ]);
  assert.deepEqual(resolve('@tuturuuu/kit/typed', from), []);
});

test('every runtime condition loads, so a Worker-only target is followed', () => {
  assert.deepEqual(resolve('@tuturuuu/kit/edge', from).sort(), [
    'packages/kit/src/edge-stub.ts',
    'packages/kit/src/edge-worker.ts',
  ]);
  assert.deepEqual(resolve('#env', 'packages/kit/src/lib/util.ts').sort(), [
    'packages/kit/src/env-worker.ts',
    'packages/kit/src/env.ts',
  ]);
});

test('a target that resolves to nothing fails the whole import', () => {
  assert.deepEqual(resolve('#session', 'packages/kit/src/lib/util.ts').sort(), [
    'packages/kit/src/env.ts',
    'packages/plain/src/main.ts',
  ]);
  assert.deepEqual(resolve('#gone', 'packages/kit/src/lib/util.ts'), []);
  assert.deepEqual(resolve('@tuturuuu/kit/half', from), []);
  assert.deepEqual(resolve('#external', 'packages/kit/src/lib/util.ts'), []);
});

test('built .mjs and directory output map back to their source', () => {
  assert.deepEqual(resolve('@tuturuuu/kit/built-mjs', from).sort(), [
    'packages/kit/src/edge-stub.ts',
    'packages/kit/src/edge-worker.ts',
  ]);
  assert.deepEqual(resolve('@tuturuuu/kit/built-dir', from), [
    'packages/kit/src/edge-dir/index.ts',
  ]);
});

test('the most specific pattern wins, whatever the key order', () => {
  assert.deepEqual(resolve('@tuturuuu/kit/server/token', from), [
    'packages/kit/src/server/token.ts',
  ]);
  assert.deepEqual(resolve('@tuturuuu/kit/token', from), [
    'packages/kit/src/public/token.ts',
  ]);
});

test('relative, main-only and unknown specifiers', () => {
  assert.deepEqual(resolve('./lib/util', from), [
    'packages/kit/src/lib/util.ts',
  ]);
  assert.deepEqual(resolve('@tuturuuu/plain', from), [
    'packages/plain/src/main.ts',
  ]);
  assert.deepEqual(resolve('@tuturuuu/missing', from), []);
  assert.deepEqual(resolve('#missing', from), []);
  assert.deepEqual(resolve('./nowhere', from), []);
});

test('without exports, main, module and browser entries all load', () => {
  write('packages/legacy/package.json', {
    name: 'legacy-kit',
    main: './lib/main.js',
    module: 'src/module.ts',
    browser: { './lib/main.js': './src/browser.ts' },
  });
  for (const file of ['lib/main.ts', 'src/module.ts', 'src/browser.ts'])
    write(`packages/legacy/${file}`);
  const fresh = workspaceResolver(root);
  // A workspace package outside the @tuturuuu scope is followed too.
  assert.deepEqual(fresh('legacy-kit', from).sort(), [
    'packages/legacy/lib/main.ts',
    'packages/legacy/src/browser.ts',
    'packages/legacy/src/module.ts',
  ]);
  // Anything outside the workspace is null, not unresolved.
  assert.equal(fresh('react', from), null);
  assert.equal(fresh('node:crypto', from), null);
});

test('an exact alias resolves to its repository file first', () => {
  write('packages/kit/src/shims/headers.ts');
  const aliased = workspaceResolver(root, {
    aliases: {
      'next/headers': 'packages/kit/src/shims/headers.ts',
      'next/gone': 'packages/kit/src/shims/gone.ts',
    },
  });
  assert.deepEqual(aliased('next/headers', from), [
    'packages/kit/src/shims/headers.ts',
  ]);
  assert.deepEqual(aliased('next/gone', from), []);
  assert.equal(aliased('next/cache', from), null);
});
