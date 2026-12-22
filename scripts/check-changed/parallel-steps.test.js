const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const test = require('node:test');
const { runChecks } = require('../check-changed.js');
const { isBuildFreeTest } = require('./build-free-tests.js');
const { collectedSpawner } = require('./collected-spawn.js');
const {
  checkConcurrency,
  runOverlapping,
  runStepsTogether,
} = require('./parallel-steps.js');
const {
  TREE_WRITING_TESTS,
  conflicts,
  footprintOf,
} = require('./step-footprints.js');

const ROOT = path.resolve(__dirname, '../..');
const LIB_TEST = 'scripts/lib.test.js';

function step(id, extra = {}) {
  return { id, label: id, command: id, args: [], ...extra };
}

function nodeTests(...files) {
  return step('script-tests', { args: ['--test', ...files] });
}

// Steps finish only when released, so the test decides the order.
function controlled(steps, limit = 2) {
  const releases = new Map();
  const started = [];
  let most = 0;
  const done = runOverlapping(steps, {
    limits: { scan: limit },
    footprint: (item) => footprintOf(item, ROOT),
    execute: ({ id }) => {
      started.push(id);
      return new Promise((resolve, reject) => {
        releases.set(id, { resolve, reject });
        most = Math.max(most, releases.size);
      }).finally(() => releases.delete(id));
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    done,
    started,
    most: () => most,
    running: () => [...releases.keys()],
    async release(id) {
      releases.get(id).resolve();
      await settle();
    },
  };
}

test('scans overlap up to the limit and no further', async () => {
  const ids = ['ui-emoji', 'native-dialogs', 'csv-export-safety', 'app-seo'];
  const run = controlled(ids.map((id) => step(id)));
  assert.deepEqual(run.running(), ids.slice(0, 2));
  await run.release('native-dialogs');
  assert.deepEqual(run.running(), ['ui-emoji', 'csv-export-safety']);
  for (const id of ['ui-emoji', 'csv-export-safety', 'app-seo'])
    await run.release(id);
  await run.done;
  assert.equal(run.most(), 2);
  assert.deepEqual(run.started, ids);
});

test('one node --test batch and one workspace check run beside the scans', async () => {
  const run = controlled([
    step('ui-emoji'),
    nodeTests(LIB_TEST),
    step('migration-guard-tests', { args: ['--test', LIB_TEST] }),
    step('vitest:packages/ui'),
    step('type-check'),
    step('staging-hosts'),
  ]);
  assert.deepEqual(run.running(), [
    'ui-emoji',
    'script-tests',
    'vitest:packages/ui',
    'staging-hosts',
  ]);
  await run.release('script-tests');
  assert.ok(run.running().includes('migration-guard-tests'));
  assert.ok(!run.running().includes('type-check'));
  await run.release('vitest:packages/ui');
  assert.ok(run.running().includes('type-check'));
  for (const id of run.running()) await run.release(id);
  await run.done;
});

test('an unlisted step runs alone, in its planned place', async () => {
  const run = controlled([
    step('ui-emoji'),
    step('flutter-gen-l10n'),
    step('native-dialogs'),
  ]);
  assert.deepEqual(run.running(), ['ui-emoji']);
  await run.release('ui-emoji');
  assert.deepEqual(run.running(), ['flutter-gen-l10n']);
  await run.release('flutter-gen-l10n');
  assert.deepEqual(run.running(), ['native-dialogs']);
  await run.release('native-dialogs');
  await run.done;
});

test('footprints keep writers away from what the others read', () => {
  const overlap = (a, b) =>
    !conflicts(footprintOf(a, ROOT), footprintOf(b, ROOT));
  const scan = step('ui-emoji');
  const types = step('type-check');
  assert.ok(overlap(scan, types));
  assert.ok(overlap(scan, nodeTests(LIB_TEST)));
  assert.ok(overlap(types, nodeTests(LIB_TEST)));
  // The type-check rewrites `dist`, which workspace tests load.
  assert.ok(!overlap(types, step('vitest:apps/web')));
  assert.ok(!overlap(types, step('bun-test:apps/meet-realtime')));
  assert.ok(!overlap(types, step('meet-durable-room-tests')));
  assert.ok(!overlap(types, nodeTests('packages/sdk/src/a.test.mjs')));
  for (const file of TREE_WRITING_TESTS) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), file);
    assert.ok(!overlap(scan, nodeTests(LIB_TEST, file)), file);
    assert.ok(!overlap(types, nodeTests(LIB_TEST, file)), file);
  }
  // Deadline tests share the host with nothing.
  const timed = nodeTests(LIB_TEST, 'scripts/worktree-footprint.test.js');
  assert.ok(!overlap(scan, timed));
  assert.ok(!overlap(types, timed));
});

test('an app test is build-free only when its imports show it', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-free-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const check = (source, helper = '') => {
    const directory = path.join(root, 'apps/a');
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'a.test.mjs'), source);
    fs.writeFileSync(path.join(directory, 'helper.mjs'), helper);
    return isBuildFreeTest(root, 'apps/a/a.test.mjs');
  };
  const helper = "import { read } from './helper.mjs';";
  assert.ok(check("import test from 'node:test';"));
  assert.ok(check(helper, "import fs from 'node:fs';"));
  for (const source of [
    "import '@tuturuuu/utils';",
    "import { parse } from '@babel/parser';",
    "import { spawnSync } from 'node:child_process';",
    "import { createRequire } from 'node:module';",
    "const page = await import('@/page');",
    'const page = await import(target);',
    "readFileSync(join(root, 'dist', 'index.js'));",
    "import './missing.mjs';",
  ]) {
    assert.equal(check(source), false, source);
    assert.equal(check(helper, source), false, `helper: ${source}`);
  }
  assert.ok(isBuildFreeTest(root, 'scripts/lib.test.js'));
});

test('an internal error is thrown after the running steps finish', async () => {
  const finished = [];
  await assert.rejects(
    runOverlapping([step('ui-emoji'), step('app-seo'), step('i18n-sort')], {
      limits: { scan: 2 },
      footprint: (item) => footprintOf(item, ROOT),
      execute: async ({ id }) => {
        if (id === 'ui-emoji') throw new Error('broken');
        await delay(5);
        finished.push(id);
      },
    }),
    /broken/
  );
  assert.deepEqual(finished, ['app-seo']);
});

function script(id, source, extra) {
  return step(id, {
    command: process.execPath,
    args: ['-e', source],
    ...extra,
  });
}

function normal(lines) {
  return lines.map((line) => line.replace(/\(\d+\.\ds\)/, '(0.0s)'));
}

test('overlapping steps report the same lines and results as serial ones', async () => {
  // The first step ends last, and both failing steps write in several parts.
  const parts = (name) =>
    `let n = 0; const next = () => { if (n === 3) return process.exit(1);
     console[n % 2 ? 'error' : 'log']('${name} ' + n++); setTimeout(next, 20); };
     next();`;
  const steps = [
    script('ui-emoji', 'setTimeout(() => {}, 200)'),
    script('native-dialogs', parts('dialogs'), { fixHint: 'fix dialogs' }),
    script('csv-export-safety', parts('csv')),
    script('app-seo', ''),
    { id: 'staging-hosts', label: 'gone', command: '/no/such/file', args: [] },
  ];
  const run = async (concurrency) => {
    const lines = [];
    const results = await runChecks(
      steps,
      {
        concurrency,
        env: process.env,
        root: ROOT,
        spawn: require('node:child_process').spawnSync,
      },
      (line) => lines.push(line)
    );
    return {
      lines: normal(lines),
      results: results.map(({ step: { id }, status, output }) => ({
        id,
        status,
        output,
      })),
    };
  };
  const serial = await run(1);
  const together = await run(4);
  const untilMissing = ({ lines }) => lines.slice(0, -1);
  assert.deepEqual(together.results, serial.results);
  assert.deepEqual(untilMissing(together), untilMissing(serial));
  assert.match(together.lines.at(-1), /^FAIL gone \(0\.0s\) - .*ENOENT/);
  assert.deepEqual(
    together.results.map(({ status }) => status),
    ['pass', 'fail', 'fail', 'pass', 'fail']
  );
  assert.equal(
    together.results[1].output,
    'dialogs 0\ndialogs 2\ndialogs 1',
    'stdout, then stderr, with nothing from another step'
  );
});

test('a run without the setting stays synchronous and never overlaps', () => {
  let active = 0;
  const seen = [];
  const results = runChecks(
    [step('ui-emoji'), step('app-seo')],
    {
      root: ROOT,
      spawn: (command) => {
        assert.equal(active++, 0);
        seen.push(command);
        active--;
        return { status: 0, stdout: '', stderr: '' };
      },
    },
    () => {}
  );
  assert.ok(Array.isArray(results));
  assert.deepEqual(seen, ['ui-emoji', 'app-seo']);
});

test('the setting applies only where overlapping is safe', () => {
  const direct = { checker: 'auto', ttr: false };
  const read = (value, options = {}, env = {}) => {
    const lines = [];
    const limit = checkConcurrency(
      { ...direct, ...options },
      { ...env, CHECK_CHANGED_CONCURRENCY: value },
      (line) => lines.push(line)
    );
    return [limit, lines.join('\n')];
  };
  assert.deepEqual(read(undefined), [1, '']);
  assert.deepEqual(read('1'), [1, '']);
  assert.equal(read('6')[0], 6);
  for (const value of ['0', '17', '-1', '2.5', 'max'])
    assert.throws(() => read(value), /whole number from 1 to 16/, value);
  // A hook never reads it, so a bad value cannot block a commit.
  for (const hook of [{ hook: true }, { commitHook: true }])
    assert.deepEqual(read('max', hook), [1, '']);
  assert.match(read('6', { failFast: true })[1], /is not used: --fail-fast/);
  assert.equal(read('6', { failFast: true })[0], 1);
  assert.equal(read('6', { checker: 'tsrs' })[0], 1);
  assert.match(read('6', { ttr: true })[1], /has not admitted this run/);
  assert.equal(read('6', { ttr: true }, { TTR_RESOURCES_ADMITTED: '1' })[0], 6);
});

test('the spawner keeps the limits of spawnSync', async () => {
  const { run } = collectedSpawner();
  const node = (source, options) =>
    run(process.execPath, ['-e', source], options);
  const large = await node(`process.stdout.write('x'.repeat(5000))`, {
    maxBuffer: 1000,
  });
  assert.equal(large.error.code, 'ENOBUFS');
  assert.equal(large.stdout.length, 1000);
  const slow = await node('setInterval(() => {}, 1000)', { timeout: 50 });
  assert.equal(slow.error.code, 'ETIMEDOUT');
  assert.equal(slow.status, null);
  // An open input would leave this command waiting.
  const input = await node(
    `process.stdin.on('data', () => {}).on('end', () => process.exit(3))`
  );
  assert.equal(input.status, 3);
});

test('a stop signal ends every command, starts none and prints no result', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'parallel-stop-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const command = (name) =>
    `require('node:fs').writeFileSync(${JSON.stringify(path.join(directory, name))}, String(process.pid)); setInterval(() => {}, 1000)`;
  const host = `
    const { runChecks } = require(${JSON.stringify(path.join(ROOT, 'scripts/check-changed.js'))});
    const step = (id, source) => ({ id, label: id, command: process.execPath, args: ['-e', source] });
    runChecks([
      step('ui-emoji', ${JSON.stringify(command('a'))}),
      step('app-seo', ${JSON.stringify(command('b'))}),
      step('i18n-sort', ${JSON.stringify(command('c'))}),
    ], { concurrency: 2, env: process.env, root: ${JSON.stringify(ROOT)} });`;
  const gate = spawn(process.execPath, ['-e', host], { stdio: 'pipe' });
  t.after(() => gate.kill('SIGKILL'));
  let output = '';
  gate.stdout.on('data', (chunk) => (output += chunk));
  gate.stderr.on('data', (chunk) => (output += chunk));
  const ended = new Promise((resolve) =>
    gate.on('close', (code, signal) => resolve({ code, signal }))
  );
  const pid = (name) => {
    const file = path.join(directory, name);
    return fs.existsSync(file) && Number(fs.readFileSync(file, 'utf8'));
  };
  while (!pid('a') || !pid('b')) {
    assert.equal(gate.exitCode, null, output);
    await delay(20);
  }
  gate.kill('SIGTERM');
  assert.deepEqual(await ended, { code: null, signal: 'SIGTERM' });
  for (const name of ['a', 'b'])
    assert.throws(() => process.kill(pid(name), 0), /ESRCH/, name);
  assert.equal(pid('c'), false);
  assert.doesNotMatch(output, /ui-emoji|app-seo/);
});

test('results print as soon as every earlier step has finished', async () => {
  const printed = [];
  const waits = { 'ui-emoji': 30, 'app-seo': 1, 'i18n-sort': 60 };
  let atSecond;
  await runStepsTogether(
    Object.keys(waits).map((id) => step(id)),
    {
      root: ROOT,
      limit: 3,
      execute: async ({ id }) => {
        await delay(waits[id]);
        if (id === 'i18n-sort') atSecond = [...printed];
        return { status: 'pass' };
      },
      report: ({ id }) => printed.push(id),
    }
  );
  assert.deepEqual(atSecond, ['ui-emoji', 'app-seo']);
  assert.deepEqual(printed, Object.keys(waits));
});
