const assert = require('node:assert/strict');
const cp = require('node:child_process');
const { once } = require('node:events');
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

const fifoDeadlineMs = 2_000;

async function assertRejectsFifo(name, method, args, expectedError) {
  const probe = JSON.stringify({
    name,
    method,
    args,
    errorSource: expectedError.source,
    errorFlags: expectedError.flags,
  });
  const child = cp.spawn(process.execPath, [__filename, probe], {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  let deadline;
  let timedOut = false;
  // The dedicated pipe signals readiness even if the next operation blocks.
  child.stdio[3].once('data', () => {
    deadline = setTimeout(() => {
      child.kill('SIGKILL');
    }, fifoDeadlineMs);
  });
  try {
    const [status, signal] = await once(child, 'close');
    // kill() also succeeds for a child that exited before the parent reaped it,
    // so only a SIGKILL termination proves the deadline fired.
    timedOut = signal === 'SIGKILL';
    assert.ok(
      !timedOut,
      `FIFO rejection exceeded ${fifoDeadlineMs} ms after loading rollout code`
    );
    assert.equal(
      status,
      0,
      stderr || `FIFO probe exited with ${signal ?? status}`
    );
  } finally {
    clearTimeout(deadline);
  }
}

function runFifoProbe({ name, method, args, errorSource, errorFlags }) {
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
  fs.writeSync(3, 'ready\n');
  assert.throws(
    () => rollout[method](...args),
    new RegExp(errorSource, errorFlags)
  );
  assert.ok(nonblockingOpens.every(Boolean), 'FIFO opens must use O_NONBLOCK');
}

if (require.main === module) {
  runFifoProbe(JSON.parse(process.argv[2]));
}

module.exports = { loadRollout, beforeRead, assertRejectsFifo };
