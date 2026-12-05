import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parse } from '@babel/parser';
import { main as newMigration } from './new-migration.js';
import { main } from './run-supabase.js';

const repo = new URL('../../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, repo), 'utf8');
const wrapper = 'apps/database/scripts/run-supabase.js';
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

test('the Supabase wrapper preserves every in-repo admitted call and refuses protected scripts', async () => {
  const calls = [];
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
    for (const argv of callsInScript(file, read(file))) {
      calls.push({ file, argv });
    }
  }
  const workflow = '.github/workflows/supabase-baseline.yaml';
  const workflowCalls = inlineWrapperCalls(read(workflow));
  assert.ok(workflowCalls.length, workflow);
  for (const argv of workflowCalls) calls.push({ file: workflow, argv });

  const pkg = 'apps/database/package.json';
  const { scripts } = JSON.parse(read(pkg));
  for (const [name, script] of Object.entries(scripts)) {
    if (!name.startsWith('sb:') && !name.startsWith('sbr:')) continue;
    const invocations = inlineWrapperCalls(script);
    const markers = script.match(/\brun-supabase\.js\b/g) ?? [];
    assert.equal(invocations.length, markers.length, name);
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
        assert.equal(path.basename(file), 'run-supabase.js');
        calls.push({ file, argv });
        return { code: 0 };
      },
    }),
    0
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
