const ownedRuntimes = new Set();
const signalHandlers = new Map();

function registerOwnedRuntime(runtime) {
  ownedRuntimes.add(runtime);
  if (!signalHandlers.size) {
    for (const [signal, number] of [
      ['SIGTERM', 15],
      ['SIGINT', 2],
    ]) {
      const handler = () => {
        for (const owned of ownedRuntimes) {
          try {
            signalOwnedProcess(owned, 'SIGKILL');
          } catch (error) {
            console.error(error);
          }
        }
        // Preserve termination semantics; installing listeners must not ignore TERM.
        process.exit(128 + number);
      };
      signalHandlers.set(signal, handler);
      process.on(signal, handler);
    }
  }
  return runtime;
}

function releaseOwnedRuntime(runtime) {
  ownedRuntimes.delete(runtime);
  if (!ownedRuntimes.size) {
    for (const [signal, handler] of signalHandlers)
      process.off(signal, handler);
    signalHandlers.clear();
  }
}

// Only signal the process group created by this fixture; never inspect host args.
function signalOwnedProcess(runtime, signal, kill = process.kill) {
  if (runtime.processGroup && Number.isSafeInteger(runtime.child.pid)) {
    try {
      kill(-runtime.child.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  } else {
    runtime.child.kill(signal);
  }
}

// Terminate an owned process group and wait for the kernel to reap its members.
// Darwin can return transient EPERM for kill(-pgid, ...) while a killed group
// is still exiting; only disappearance (ESRCH) proves drain, while persistent
// EPERM or surviving processes still surface as failures.
async function drainOwnedProcessGroup(
  runtime,
  { kill = process.kill, timeoutMs = 5_000, intervalMs = 20 } = {}
) {
  if (!runtime?.processGroup || !Number.isSafeInteger(runtime.child?.pid)) {
    return;
  }
  // kill(0) and kill(-pid) for pid < 1 target the caller's own group or
  // unrelated processes, so only a positive group leader PID is accepted.
  if (runtime.child.pid < 1) {
    throw new RangeError(
      `Owned process group leader PID must be positive: ${runtime.child.pid}`
    );
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError('Drain timeout must be a finite non-negative number');
  }
  const pgid = -runtime.child.pid;
  try {
    kill(pgid, 'SIGKILL');
  } catch (error) {
    if (error?.code === 'ESRCH') return;
    if (error?.code !== 'EPERM') throw error;
  }
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (true) {
    try {
      kill(pgid, 0);
      lastError = undefined;
    } catch (error) {
      if (error?.code === 'ESRCH') return;
      if (error?.code !== 'EPERM') throw error;
      lastError = error;
    }
    if (Date.now() >= deadline) {
      throw (
        lastError ??
        Object.assign(new Error('Owned process group did not drain'), {
          code: 'PROCESS_GROUP_UNDRAINED',
        })
      );
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function waitForOwnedExit(runtime, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      runtime.exitPromise.then(() => true),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
module.exports = {
  drainOwnedProcessGroup,
  signalOwnedProcess,
  waitForOwnedExit,
  registerOwnedRuntime,
  releaseOwnedRuntime,
};
