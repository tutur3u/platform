// Runs a cf publisher subprocess (void-cf-publisher.mjs) for serving-worker
// publication in its own process group. A timeout kills the whole group,
// and the group is reaped when the subprocess exits either way, so a cf
// call it started can never outlive it and land a deployment write after
// the caller has moved on to recovery. The promise settles only once no
// member of the group is left.
import { spawn } from 'node:child_process';

const MAX_OUTPUT = 16 * 1024 * 1024;
const REAP_MS = 5000;

const groupAlive = (pid) => {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

const killGroup = (pid) => {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {}
};

/** Wait until every process in the group is gone, or report survivors. */
async function reap(pid) {
  killGroup(pid);
  const until = Date.now() + REAP_MS;
  while (groupAlive(pid)) {
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return true;
}

/**
 * Run `command args` in a new process group and resolve with its stdout.
 * Rejects on a non-zero exit, on `timeout` (after killing the group) and
 * when a member of the group survives the kill.
 */
export function runGroup(command, args, { env, cwd, timeout } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let stdout = '';
    let timedOut = false;
    let failure;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT && !failure) {
        failure = new Error(`${args[1] ?? command} wrote too much output`);
        killGroup(child.pid);
      }
    });
    const timer = timeout
      ? setTimeout(() => {
          timedOut = true;
          killGroup(child.pid);
        }, timeout)
      : undefined;
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', () => killGroup(child.pid));
    child.on('close', async (code, signal) => {
      clearTimeout(timer);
      const what = `${args[1] ?? command} (process group ${child.pid})`;
      if (!(await reap(child.pid)))
        return reject(new Error(`${what} survived SIGKILL`));
      if (timedOut)
        return reject(
          new Error(
            `${what} timed out after ${timeout} ms; the group was killed`
          )
        );
      if (failure) return reject(failure);
      if (code !== 0)
        return reject(new Error(`${what} exited with ${signal ?? code}`));
      if (stdout.trim()) console.log(stdout.trim());
      resolve(stdout);
    });
  });
}
