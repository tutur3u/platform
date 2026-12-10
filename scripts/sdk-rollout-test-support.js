const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const vm = require('node:vm');

// Inject filesystem operations into unmodified source, including historical
// revisions, so RED evidence exercises the same swap and assertions as GREEN.
function loadRollout(name, overrides = {}) {
  const filename = path.join(__dirname, `sdk-rollout-${name}.js`);
  const sourceRef = process.env.SDK_ROLLOUT_TEST_REF;
  const source = sourceRef
    ? cp.execFileSync(
        'git',
        ['show', `${sourceRef}:scripts/sdk-rollout-${name}.js`],
        { encoding: 'utf8' }
      )
    : fs.readFileSync(filename, 'utf8');
  const requireSource = createRequire(filename);
  const module = { exports: {} };
  const injectedFs = { ...fs, ...overrides };
  vm.compileFunction(
    `${source}\nmodule.exports.${name === 'state' ? 'cacheReferences = cacheReferences' : 'launcherHashes = launcherHashes'};`,
    ['require', 'module', 'exports', '__filename', '__dirname'],
    { filename }
  )(
    (id) => (id === 'node:fs' ? injectedFs : requireSource(id)),
    module,
    module.exports,
    filename,
    __dirname
  );
  return module.exports;
}

function beforeRead(file, swap) {
  const checked = fs.statSync(file);
  let calls = 0;
  return {
    readFileSync(input, ...args) {
      const matches =
        typeof input === 'number'
          ? (() => {
              const info = fs.fstatSync(input);
              return info.dev === checked.dev && info.ino === checked.ino;
            })()
          : input === file;
      if (matches && calls++ === 0) swap();
      return fs.readFileSync(input, ...args);
    },
    assertSwapped() {
      assert.equal(calls, 1, 'swap hook ran once');
    },
  };
}

function assertRejectsFifo(name, run, expectedError) {
  const nonblockingOpens = [];
  const rollout = loadRollout(name, {
    openSync(file, flags, ...args) {
      // Follow fixture symlinks when identifying the FIFO at the open boundary.
      if (fs.statSync(file, { throwIfNoEntry: false })?.isFIFO()) {
        const nonblocking = (flags & fs.constants.O_NONBLOCK) !== 0;
        nonblockingOpens.push(nonblocking);
        assert.ok(nonblocking, 'FIFO open must use O_NONBLOCK');
      }
      return fs.openSync(file, flags, ...args);
    },
  });
  assert.throws(() => run(rollout), expectedError);
  assert.deepEqual(
    nonblockingOpens,
    [true],
    'a nonblocking FIFO open occurred'
  );
}

module.exports = { loadRollout, beforeRead, assertRejectsFifo };
