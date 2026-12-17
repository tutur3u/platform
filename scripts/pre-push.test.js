const assert = require('node:assert/strict');
const test = require('node:test');
const { prePush } = require('./pre-push.js');

const missing = () => {
  throw Object.assign(new Error("Cannot find module 'x'"), {
    code: 'MODULE_NOT_FOUND',
  });
};

function run(env, { hostname = 'studio', load = missing } = {}) {
  const logs = [];
  const code = prePush(['--hook-remote', 'origin'], {
    env,
    hostname,
    load,
    log: (line) => logs.push(line),
  });
  return [code, logs.join('\n')];
}

test('the override works before dependencies are installed', () => {
  const [code, output] = run({
    TUTURUUU_PRE_PUSH: '0',
    TUTURUUU_PRE_PUSH_REASON: 'P0 fix',
  });
  assert.equal(code, 0);
  assert.match(output, /NOT CHECKED - .*reason: P0 fix/);
  assert.equal(run({ TUTURUUU_PRE_PUSH: '0' })[0], 1);
});

test('a checkout without dependencies is refused, except on a restricted host', () => {
  const [code, output] = run({});
  assert.equal(code, 1);
  assert.match(output, /refused: .*bun install/);
  const [hub, note] = run({}, { hostname: 'Mac-Mini-M4' });
  assert.equal(hub, 0);
  assert.match(note, /NOT CHECKED - .*MacStudio1/);
});

test('the gate receives the hook arguments', () => {
  const load = () => ({ main: (argv) => argv.length });
  assert.equal(run({}, { load })[0], 3);
});
