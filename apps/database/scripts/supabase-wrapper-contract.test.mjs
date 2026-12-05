import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { main as newMigration } from './new-migration.js';
import { main } from './run-supabase.js';

const repo = new URL('../../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, repo), 'utf8');
const wrapper = 'apps/database/scripts/run-supabase.js';
const wrapperName = path.basename(wrapper);
const HOSTED_WRITE_SCRIPTS = new Set([
  'sb:linkpush',
  'sb:pull',
  'sb:push',
  'sb:sync',
  'sbr:pull',
  'sbr:push',
  'sbr:sync',
  'sbr:up',
]);

function* nodes(node) {
  if (!node || typeof node.type !== 'string') return;
  yield node;
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) {
      for (const item of child) yield* nodes(item);
    } else {
      yield* nodes(child);
    }
  }
}

function callsInScript(file, source) {
  assert.ok(source.includes('scripts/run-supabase.js'), file);
  const argv = [];
  for (const node of nodes(parse(source, { sourceType: 'unambiguous' }))) {
    if (node.type === 'CallExpression' && node.callee.name === 'cli') {
      assert.ok(
        node.arguments.every((arg) => arg.type === 'StringLiteral'),
        file
      );
      argv.push(node.arguments.map(({ value }) => value));
    }
    if (
      node.type === 'ArrayExpression' &&
      node.elements[0]?.value === wrapper
    ) {
      const args = node.elements.slice(1);
      assert.ok(
        args.every((arg) => arg?.type === 'StringLiteral'),
        file
      );
      argv.push(args.map(({ value }) => value));
    }
  }
  assert.ok(argv.length, file);
  return argv;
}

function inlineWrapperCalls(source) {
  return [
    ...source.matchAll(
      /\bnode\s+(?:apps\/database\/)?scripts\/run-supabase\.js\s+([^&|;><\r\n]+)/g
    ),
  ].map(([, argv]) => argv.trim().split(/\s+/));
}

function git(root, args, { allowNoMatch = false } = {}) {
  const result = spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (allowNoMatch && result.status === 1) return [];
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\0').filter(Boolean);
}

function referenceCount(source) {
  return source.split(wrapperName).length - 1;
}

function isWrapperModule(value) {
  return (
    typeof value === 'string' && path.posix.basename(value) === wrapperName
  );
}

function nonCallerReferences(file, source) {
  if (!/\.[cm]?[jt]sx?$/.test(file)) return 0;
  const plugins = /\.[cm]?tsx?$/.test(file) ? ['typescript'] : [];
  if (!/\.[cm]?ts$/.test(file)) plugins.push('jsx');
  const ast = parse(source, {
    sourceType: 'unambiguous',
    createImportExpressions: true,
    plugins,
  });
  let references = 0;
  for (const node of nodes(ast)) {
    if (
      node.type === 'ImportDeclaration' &&
      isWrapperModule(node.source.value) &&
      node.specifiers.length > 0 &&
      node.specifiers.every(
        (item) =>
          item.type === 'ImportSpecifier' &&
          (item.imported.name ?? item.imported.value) !== 'main'
      )
    ) {
      references += 1;
    }
    if (node.type !== 'VariableDeclarator') continue;
    const init =
      node.init?.type === 'AwaitExpression' ? node.init.argument : node.init;
    if (
      init?.type === 'ImportExpression' &&
      isWrapperModule(init.source.value) &&
      node.id.type === 'ObjectPattern' &&
      node.id.properties.length > 0 &&
      node.id.properties.every(
        (item) =>
          item.type === 'ObjectProperty' &&
          !item.computed &&
          (item.key.name ?? item.key.value) !== 'main'
      )
    ) {
      references += 1;
    }
    // This input is fingerprinted by the baseline key, never executed here.
    if (
      file === 'scripts/ci/supabase-baseline-key.js' &&
      node.id.name === 'INPUTS' &&
      init?.type === 'ArrayExpression' &&
      init.elements.some((item) => item?.value === wrapper)
    ) {
      references += 1;
    }
  }
  return references;
}

function discoverWrapperCallers(root) {
  const tracked = new Set(git(root, ['ls-files', '-z']));
  const matching = git(
    root,
    ['grep', '--full-name', '-Ilz', '-F', '-e', wrapperName],
    { allowNoMatch: true }
  );
  const callers = new Map();
  for (const file of matching) {
    if (
      !tracked.has(file) ||
      /\.(?:mdx?|node-test\.[cm]?[jt]sx?|test\.[cm]?[jt]sx?)$/.test(file)
    )
      continue;
    const source = readFileSync(path.join(root, file), 'utf8');
    if (path.basename(file) === 'package.json') {
      const { scripts = {} } = JSON.parse(source);
      for (const [name, command] of Object.entries(scripts)) {
        const count = referenceCount(command);
        if (count > 0) callers.set(file + '/' + name, count);
      }
      continue;
    }
    const count = referenceCount(source) - nonCallerReferences(file, source);
    if (count > 0) callers.set(file, count);
  }
  return callers;
}

test('caller discovery includes tracked scripts and workflows and skips helper imports', (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'supabase-wrapper-callers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, ['init', '-q']);
  const command = 'node ' + wrapper + ' status';
  const fixture = {
    '.github/workflows/extra.yml': 'steps:\n  - run: ' + command + '\n',
    'tools/extra.sh': command + '\n',
    'tools/helper.js':
      "import { ensureSupabaseBinary } from '../" + wrapper + "';\n",
    'tools/dynamic.js':
      "const { ensureSupabaseBinary: locate } = await import('../" +
      wrapper +
      "');\n",
    'tools/entry.js':
      "import { main as cli } from '../" + wrapper + "';\ncli(['status']);\n",
    'package.json': JSON.stringify({ scripts: { extra: command } }),
  };
  for (const [file, contents] of Object.entries(fixture)) {
    const absolute = path.join(root, file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents, { flag: 'wx' });
  }
  assert.deepEqual(discoverWrapperCallers(root), new Map());
  git(root, ['add', '--', ...Object.keys(fixture)]);

  assert.deepEqual(
    discoverWrapperCallers(root),
    new Map([
      ['.github/workflows/extra.yml', 1],
      ['package.json/extra', 1],
      ['tools/entry.js', 1],
      ['tools/extra.sh', 1],
    ])
  );
});

test('the Supabase wrapper preserves every in-repo admitted call and refuses protected scripts', async () => {
  const calls = [];
  const enrolled = new Map();
  const setup = '.github/actions/setup-supabase-baseline/action.yml';
  const baseline = 'scripts/ci/supabase-baseline.js';
  const setupModes = [
    ...read(setup).matchAll(
      /^\s*run: node scripts\/ci\/supabase-baseline\.js (\S+)\s*$/gm
    ),
  ].map(([, mode]) => mode);
  assert.deepEqual(setupModes, ['key', 'prepare']);
  for (const file of [
    baseline,
    'scripts/ci/supabase-image-cache.js',
    'scripts/ci/web-e2e-supabase-cache.js',
    'scripts/ci/run-mail-e2e-report-only.js',
  ]) {
    enrolled.set(file, 1);
    for (const argv of callsInScript(file, read(file))) {
      calls.push({ file, argv });
    }
  }
  const workflow = '.github/workflows/supabase-baseline.yaml';
  const workflowCalls = inlineWrapperCalls(read(workflow));
  assert.ok(workflowCalls.length, workflow);
  enrolled.set(workflow, workflowCalls.length);
  for (const argv of workflowCalls) calls.push({ file: workflow, argv });

  const pkg = 'apps/database/package.json';
  const { scripts } = JSON.parse(read(pkg));
  for (const [name, script] of Object.entries(scripts)) {
    if (!name.startsWith('sb:') && !name.startsWith('sbr:')) continue;
    const invocations = inlineWrapperCalls(script);
    assert.equal(invocations.length, referenceCount(script), name);
    if (invocations.length > 0)
      enrolled.set(pkg + '/' + name, invocations.length);
    for (const argv of invocations)
      calls.push({
        file: pkg + '/' + name,
        argv,
        refused: HOSTED_WRITE_SCRIPTS.has(name),
      });
  }
  assert.equal(
    await newMigration(['wrapper_contract'], {
      runner: async (_binary, [file, ...argv]) => {
        assert.equal(path.basename(file), wrapperName);
        enrolled.set('apps/database/scripts/new-migration.js', 1);
        calls.push({ file, argv });
        return { code: 0 };
      },
    }),
    0
  );

  assert.deepEqual(
    discoverWrapperCallers(fileURLToPath(repo)),
    enrolled,
    'Enroll each tracked Supabase wrapper caller in the command contract.'
  );

  for (const { file, argv, refused } of calls) {
    const label = file + ' ' + argv.join(' ');
    let launched = false;
    const status = await main(argv, {
      env: { SUPABASE_CLI_BINARY_OVERRIDE: process.execPath },
      stderr: { write() {} },
      runner: async () => {
        launched = true;
        return { code: 0 };
      },
    });
    assert.equal(status, refused ? 1 : 0, label);
    assert.equal(launched, !refused, label);
  }
});
