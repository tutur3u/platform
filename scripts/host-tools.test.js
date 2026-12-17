const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { runChecks } = require('./check-changed/run-checks.js');
const { verdict } = require('./check-changed/hook-limits.js');
const { parseArgs } = require('./check-changed.js');
const { runScriptTests } = require('./run-script-tests.js');

const RUBY = 'scripts/yaml.test.js';
const PLAIN = 'scripts/plain.test.js';

function repository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'host-tools-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'scripts'));
  const call = ['spawnSync(', "\n  'ruby', ['-ryaml']);"].join('');
  fs.writeFileSync(path.join(root, RUBY), call);
  fs.writeFileSync(path.join(root, PLAIN), '');
  return root;
}

test('the root suite names tests a host cannot run and does not pass', (t) => {
  const repoRoot = repository(t);
  const run = (hasRuby, status) => {
    const lines = [];
    const ran = [];
    t.mock.method(console, 'log', (line) => lines.push(line));
    const outputPath = path.join(repoRoot, `receipt-${hasRuby}-${status}`);
    const exitCode = runScriptTests({
      repoRoot,
      roots: ['scripts'],
      supplementalPaths: [],
      hasRuby: () => hasRuby,
      outputPath,
      spawnImpl: (_command, args) => {
        ran.push(...args.filter((arg) => arg.endsWith('.test.js')));
        return { status };
      },
    });
    console.log.mock.restore();
    return { exitCode, lines, ran: ran.sort() };
  };

  const complete = run(true, 0);
  assert.equal(complete.exitCode, 0);
  assert.deepEqual(complete.ran, [PLAIN, RUBY]);

  const partial = run(false, 0);
  assert.equal(partial.exitCode, 3);
  assert.deepEqual(partial.ran, [PLAIN]);
  assert.match(partial.lines[1], /^NOT RUN: .*no ruby, so 1 of 2 .*yaml/);
  assert.match(partial.lines.at(-1), /^INCOMPLETE, not a pass/);

  assert.equal(run(false, 1).exitCode, 1);
});

test('check:changed reports tests a host cannot run as not checked', (t) => {
  const root = repository(t);
  const run = (tests, status, options = {}) => {
    const ran = [];
    const results = runChecks(
      [{ id: 'script-tests', label: 'x', command: 'node', args: tests }],
      {
        root,
        hasRuby: () => false,
        spawn: (_command, args) => {
          ran.push(...args);
          return { status, stdout: '' };
        },
      },
      () => {}
    );
    return { ran, ...verdict(results, options, '1.0') };
  };
  for (const tests of [[RUBY], [RUBY, PLAIN]]) {
    const result = run(tests, 0, { hook: true });
    assert.equal(result.exitCode, 1);
    assert.equal(result.ran.includes(RUBY), false);
    assert.match(result.lines[0], /INCOMPLETE, not a pass.*no ruby/);
    assert.match(result.lines[1], /on a host that has the missing program/);
  }
  assert.match(run([RUBY, PLAIN], 1).lines[0], /1 failed/);
  assert.equal(run([PLAIN], 0).exitCode, 0);
});

test('a broker option given to check:changed names the right command', () => {
  for (const argv of [['--priority', 'urgent'], ['--priority=urgent']])
    assert.throws(() => parseArgs(argv), /ttr resources run --priority/);
});
