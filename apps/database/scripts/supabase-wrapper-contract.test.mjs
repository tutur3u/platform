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
const wrapperModule = path.basename(wrapper, '.js');
const wrapperSpecifier =
  /(?:^|[/\\'"\x60\s])run-supabase(?:\.js)?(?=$|[\\'"\x60\s?#])/u;
const resetFixture = 'apps/database/scripts/confirm-reset.test.mjs';
const TEXT_IMPORT_EXCLUSIONS = new Map([
  [resetFixture, 1], // Defines a stub wrapper.
  ['apps/database/scripts/supabase-wrapper-contract.test.mjs', 8],
]);
// Each new low-level importer needs review because it can invoke the binary outside main().
const RUN_COMMAND_IMPORTERS = [
  'confirm-reset.js',
  'run-supabase-image-retry.test.js',
  'run-supabase-isolated.js',
  'run-supabase.test.js',
  'verify-calendar-generation-contract.mjs',
  'verify-chat-first-message.mjs',
  'verify-class-tuition-postgrest.mjs',
  'verify-connected-mail-accounts-contract.mjs',
  'verify-creator-identity-contract.mjs',
  'verify-external-project-page-versions-contract.mjs',
  'verify-external-project-storage-analytics-contract.mjs',
  'verify-fee-lock-database-contract.mjs',
  'verify-finance-instruments-db.mjs',
  'verify-finance-transaction-visibility-db.mjs',
  'verify-ieeai-free-invite.mjs',
  'verify-inventory-offline-contract.mjs',
  'verify-office-create-item.mjs',
  'verify-periodic-report-delivery-contract.mjs',
  'verify-programming-database-contract.mjs',
  'verify-public-schema-catalog.mjs',
  'verify-report-review-receipts-contract.mjs',
  'verify-required-account-mfa-contract.mjs',
  'verify-security-egress-contract.mjs',
  'verify-sso-persistence.mjs',
  'verify-task-board-database-contract.mjs',
  'verify-time-tracker-control-contract.mjs',
  'verify-topic-delivery-foundation.mjs',
  'verify-tutoring-absence-credit-contract.mjs',
  'verify-tutoring-teacher-hours-contract.mjs',
  'verify-workspace-permission-scope-contract.mjs',
  'verify-workspace-resource-grants-contract.mjs',
].map((name) => 'apps/database/scripts/' + name);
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
  if (typeof value !== 'string') return false;
  const name = path.posix.basename(value);
  return name === wrapperName || name === wrapperModule;
}

function importNames(node, init) {
  if (node.type === 'ImportDeclaration' && isWrapperModule(node.source.value)) {
    return {
      names: node.specifiers.map((item) => {
        if (item.type === 'ImportNamespaceSpecifier') return '*';
        return item.imported?.name ?? item.imported?.value;
      }),
      countedReference: referenceCount(node.source.value) > 0,
    };
  }
  if (node.type !== 'VariableDeclarator') return null;
  const moduleSource =
    init?.type === 'ImportExpression'
      ? init.source
      : init?.type === 'CallExpression' && init.callee.name === 'require'
        ? init.arguments[0]
        : null;
  if (!isWrapperModule(moduleSource?.value)) return null;
  return {
    names:
      node.id.type === 'ObjectPattern'
        ? node.id.properties.map((item) =>
            item.type === 'ObjectProperty'
              ? item.computed
                ? item.key.value
                : (item.key.name ?? item.key.value)
              : '*'
          )
        : ['*'],
    countedReference: referenceCount(moduleSource.value) > 0,
  };
}

function inspectReference(file, source) {
  const result = { helpers: 0, importsRunCommand: false };
  if (!/\.[cm]?[jt]sx?$/.test(file)) return result;
  const plugins = /\.[cm]?tsx?$/.test(file) ? ['typescript'] : [];
  if (!/\.[cm]?ts$/.test(file)) plugins.push('jsx');
  const ast = parse(source, {
    sourceType: 'unambiguous',
    createImportExpressions: true,
    plugins,
  });
  for (const node of nodes(ast)) {
    const init =
      node.init?.type === 'AwaitExpression' ? node.init.argument : node.init;
    const { names, countedReference } = importNames(node, init) ?? {
      names: [],
    };
    if (names.includes('runCommand') || names.includes('*')) {
      result.importsRunCommand = true;
    }
    if (
      countedReference &&
      names.length > 0 &&
      names.every((name) => name && name !== 'main' && name !== '*')
    ) {
      result.helpers += 1;
    }
    // This input is fingerprinted by the baseline key, never executed here.
    if (
      file === 'scripts/ci/supabase-baseline-key.js' &&
      node.id?.name === 'INPUTS' &&
      init?.type === 'ArrayExpression' &&
      init.elements.some((item) => item?.value === wrapper)
    ) {
      result.helpers += 1;
    }
  }
  return result;
}

function discoverWrapperCallers(root) {
  const tracked = new Set(git(root, ['ls-files', '-z']));
  const matching = git(
    root,
    ['grep', '--full-name', '-Ilz', '-F', '-e', wrapperModule],
    { allowNoMatch: true }
  );
  const callers = new Map();
  const importers = new Set();
  for (const file of matching) {
    if (!tracked.has(file)) continue;
    const source = readFileSync(path.join(root, file), 'utf8');
    if (
      !TEXT_IMPORT_EXCLUSIONS.has(file) &&
      wrapperSpecifier.test(source) &&
      /\brunCommand\b/u.test(source)
    ) {
      importers.add(file);
    }
    if (/\.mdx?$/.test(file)) continue;
    if (path.basename(file) === 'package.json') {
      const { scripts = {} } = JSON.parse(source);
      for (const [name, command] of Object.entries(scripts)) {
        const count = referenceCount(command);
        if (count > 0) callers.set(file + '/' + name, count);
      }
      continue;
    }
    const { helpers, importsRunCommand } = inspectReference(file, source);
    if (importsRunCommand) importers.add(file);
    if (/\.(?:node-test|test)\.[cm]?[jt]sx?$/.test(file)) continue;
    const count = referenceCount(source) - helpers;
    if (count > 0) callers.set(file, count);
  }
  return { callers, importers: [...importers].sort() };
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
    'tools/command.mjs':
      "import { runCommand as execute } from '../" + wrapper + "';\n",
    'tools/command.test.mjs':
      "const { runCommand: execute } = await import('../" + wrapper + "');\n",
    'tools/command.cjs':
      "const { runCommand } = require('../apps/database/scripts/" +
      wrapperModule +
      "');\n",
    'tools/generated.test.mjs':
      'const snippet = "import { runCommand } from \'../' + wrapper + '\';";\n',
    'tools/isolated.cjs':
      "const { runCommand } = require('../scripts/run-supabase-isolated.js');\n",
    'package.json': JSON.stringify({ scripts: { extra: command } }),
  };
  for (const [file, contents] of Object.entries(fixture)) {
    const absolute = path.join(root, file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents, { flag: 'wx' });
  }
  assert.deepEqual(discoverWrapperCallers(root), {
    callers: new Map(),
    importers: [],
  });
  git(root, ['add', '--', ...Object.keys(fixture)]);

  const { callers, importers } = discoverWrapperCallers(root);
  assert.deepEqual(
    callers,
    new Map([
      ['.github/workflows/extra.yml', 1],
      ['package.json/extra', 1],
      ['tools/entry.js', 1],
      ['tools/extra.sh', 1],
    ])
  );
  assert.deepEqual(importers, [
    'tools/command.cjs',
    'tools/command.mjs',
    'tools/command.test.mjs',
    'tools/generated.test.mjs',
  ]);
});

test('textual wrapper exclusions match their pinned content', () => {
  for (const [file, expectedCount] of TEXT_IMPORT_EXCLUSIONS) {
    assert.equal(
      read(file).match(/\brunCommand\b/gu)?.length ?? 0,
      expectedCount,
      file + ' reference count'
    );
  }
  assert.ok(
    read(resetFixture)
      .split('\n')
      .includes("      'export async function runCommand(command, args) {',"),
    resetFixture + ' stub export line'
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

  const { callers, importers } = discoverWrapperCallers(fileURLToPath(repo));
  assert.deepEqual(
    callers,
    enrolled,
    'Enroll each tracked Supabase wrapper caller in the command contract.'
  );
  assert.deepEqual(
    importers,
    RUN_COMMAND_IMPORTERS,
    'Review changes to the low-level Supabase runCommand importer set.'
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
