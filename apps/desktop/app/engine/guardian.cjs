/**
 * Starts Lumen's engine and ends it with everything it started. The app holds
 * the other end of this program's input. The system closes that end when the
 * app is gone, also after a crash or a hard kill, and then the engine goes too.
 * The engine's own program runs this file, so the app needs no plain Node.
 *
 * Usage: guardian.cjs ENGINE PORT LOG
 */
const { spawn, spawnSync } = require('node:child_process');
const { openSync } = require('node:fs');
const { join } = require('node:path');

const [engine, port, log] = process.argv.slice(2);
const isWindows = process.platform === 'win32';
/** The engine gets this long to close its database. */
const PATIENCE_MS = 2_500;

// This one made the engine's program run a file. The engine must not get it.
const { BUN_BE_BUN: _, ...env } = process.env;
// Errors only: what the engine prints otherwise holds the link to its session.
const errors = openSync(log, 'w', 0o600);
const service = spawn(engine, ['start', '--port', port, '--no-open'], {
  // A group of its own, so that everything in it can be ended together.
  detached: !isWindows,
  windowsHide: true,
  stdio: ['ignore', 'ignore', errors],
  env,
});

function end(signal) {
  if (!service.pid) return;
  if (isWindows) {
    // Windows has no polite signal. The database is made for a sudden end.
    const tool = join(env.SYSTEMROOT, 'System32', 'taskkill.exe');
    spawnSync(tool, ['/PID', String(service.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-service.pid, signal);
  } catch (error) {
    // macOS says EPERM while the end of the group is not taken note of yet.
    if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
  }
}

let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  end('SIGTERM');
  setTimeout(() => end('SIGKILL'), PATIENCE_MS).unref();
}

process.stdin.on('end', stop).on('error', stop).on('close', stop).resume();
process.on('SIGTERM', stop).on('SIGINT', stop);
process.stdout.on('error', stop);
service.once('spawn', () => process.stdout.write(`${service.pid}\n`));
service.once('error', () => process.exit(1));
service.once('exit', (code) => {
  // What the engine started may outlive it. On Windows its tree is gone by now
  // if we ended it, and the system ends the rest together with this program.
  if (!isWindows) end('SIGKILL');
  if (!closing && [74, 75, 76].includes(code)) process.exit(code);
  process.exit(closing ? 0 : 1);
});
