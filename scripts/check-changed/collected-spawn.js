// Runs commands beside each other and returns each one's whole output, with the
// result fields of `spawnSync` that the gate reads.

const childProcess = require('node:child_process');

const DEFAULT_MAX_BUFFER = 1024 * 1024;
const STOP_GRACE_MS = 5_000;

function commandError(command, code) {
  return Object.assign(new Error(`spawn ${command} ${code}`), { code });
}

/**
 * `run` starts a command. `stop` signals every running command and refuses new
 * ones; a second call, or `graceMs`, kills what is left. Children stay in this
 * process group, so Ctrl-C in a terminal also reaches their own children.
 */
function collectedSpawner({
  spawn = childProcess.spawn,
  graceMs = STOP_GRACE_MS,
} = {}) {
  const running = new Set();
  let stopped = null;
  let graceTimer;

  function run(command, args, options = {}) {
    if (stopped) throw new Error(`stopped by ${stopped}`);
    const {
      encoding = 'utf8',
      maxBuffer = DEFAULT_MAX_BUFFER,
      timeout,
      ...rest
    } = options;
    const child = spawn(command, args, { ...rest, stdio: 'pipe' });
    const chunks = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let error;
    let timer;
    running.add(child);
    const abort = (code) => {
      if (error) return;
      error = commandError(command, code);
      child.kill('SIGTERM');
    };
    for (const name of ['stdout', 'stderr']) {
      child[name]?.on('data', (chunk) => {
        const room = maxBuffer - sizes[name];
        sizes[name] += chunk.length;
        if (room > 0) chunks[name].push(chunk.subarray(0, room));
        if (chunk.length > room) abort('ENOBUFS');
      });
    }
    // Commands read an empty input. One that exits first closes the pipe.
    child.stdin?.on('error', () => {});
    child.stdin?.end();
    if (timeout) timer = setTimeout(() => abort('ETIMEDOUT'), timeout);
    return new Promise((resolve) => {
      const finish = (status, signal) => {
        clearTimeout(timer);
        running.delete(child);
        if (!running.size) clearTimeout(graceTimer);
        const text = (name) => Buffer.concat(chunks[name]).toString(encoding);
        resolve({
          status: error ? null : status,
          signal,
          stdout: text('stdout'),
          stderr: text('stderr'),
          ...(error && { error }),
        });
      };
      child.on('error', (cause) => {
        error ??= cause;
        // A command that never started emits no `close`.
        if (child.pid === undefined) finish(null, null);
      });
      child.on('close', finish);
    });
  }

  function killRunning() {
    for (const child of running) {
      child.kill('SIGKILL');
      // A grandchild can hold the pipes open after its parent is gone.
      child.stdout?.destroy();
      child.stderr?.destroy();
    }
  }

  function stop(signal) {
    if (stopped) return killRunning();
    stopped = signal;
    for (const child of running) child.kill(signal);
    if (running.size) graceTimer = setTimeout(killRunning, graceMs);
  }

  return { run, stop, stoppedBy: () => stopped };
}

module.exports = { collectedSpawner };
