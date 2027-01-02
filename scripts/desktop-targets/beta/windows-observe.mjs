// Imported only by the disposable Windows tests.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after } from 'node:test';
import { startEngine as start } from '../src/main/lumen/engine.ts';
export * from '../src/main/lumen/engine.ts';

const folders = new Set();
const pending = new Set();
const failures = new Set();

export function retain(folder) {
  folders.add(folder);
}

function record(message) {
  console.log('proof ' + message);
  failures.add(message);
}

function observe(pid, program, birth = '') {
  try {
    return execFileSync(
      join(
        process.env.SystemRoot,
        'System32/WindowsPowerShell/v1.0/powershell.exe'
      ),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        String.raw`
      $ErrorActionPreference = 'Stop'
      $step = 11
      try {
        try {
          $p = [Diagnostics.Process]::GetProcessById([int]$env:OBSERVED_PID)
        } catch [ArgumentException] {
          'gone'
          exit 0
        }
        $step = 12
        $null = $p.Handle
        if ($p.HasExited) { 'gone'; exit 0 }
        $step = 13
        $born = $p.StartTime.ToUniversalTime().Ticks.ToString()
        if ($env:OBSERVED_BIRTH -and $born -ne $env:OBSERVED_BIRTH) { 'reused'; exit 0 }
        $step = 14
        if ($p.HasExited) { 'gone'; exit 0 }
        try { $path = $p.Path } catch { $path = $null }
        if ($p.HasExited) { 'gone'; exit 0 }
        if ([string]::IsNullOrWhiteSpace($path)) { 'unreadable'; exit 0 }
        if ($path -ne $env:OBSERVED_PROGRAM) { 'mismatch'; exit 0 }
        if (!$env:OBSERVED_BIRTH) { $born; exit 0 }
        $step = 15
        if ($p.WaitForExit(5000)) { 'gone' } else { 'alive' }
        exit 0
      } catch {
        [Console]::Out.WriteLine($_.Exception.GetType().Name)
        exit $step
      }
    `,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        timeout: 12000,
        windowsHide: true,
        env: {
          ...process.env,
          OBSERVED_PID: String(pid),
          OBSERVED_PROGRAM: program,
          OBSERVED_BIRTH: birth,
        },
      }
    ).trim();
  } catch (error) {
    const code = Number.isInteger(error.status) ? error.status : 'unknown';
    const step =
      { 11: 'lookup', 12: 'handle', 13: 'birth', 14: 'path', 15: 'wait' }[
        code
      ] ?? 'launch';
    const type = error.stdout?.trim() || error.name;
    const name = /^[a-zA-Z]{1,60}(?:Exception|Error)$/u.test(type)
      ? type
      : 'Error';
    record('observer exit ' + code + ' step ' + step + ' class ' + name);
    throw new Error('Windows observer failed');
  }
}

export async function startEngine(options) {
  const before = performance.now();
  console.log('proof starting');
  const failed = (error) => {
    console.log(
      'proof startup rejected ms ' + Math.round(performance.now() - before)
    );
    throw error;
  };
  const engine = await start(options).catch(failed);
  let pid;
  let birth;
  const ready = engine.ready.then((session) => {
    console.log('proof startup ms ' + Math.round(performance.now() - before));
    pid = JSON.parse(
      readFileSync(join(options.folder, 'data/lumen.pid'), 'utf8')
    ).pid;
    if (!Number.isSafeInteger(pid) || pid < 2)
      throw new Error('Invalid service PID');
    birth = observe(pid, options.program);
    if (!/^[1-9]\d*$/u.test(birth)) {
      record('observer exit 0 step readiness');
      birth = undefined;
      throw new Error('Unknown service identity');
    }
    return session;
  }, failed);
  // Some tests intentionally kill the guardian before the service is ready.
  ready.catch(() => {});
  let stopping;
  async function finish() {
    const errors = [];
    try {
      await engine.stop();
    } catch (error) {
      record('stop failed');
      errors.push(error);
    }
    const stopped = performance.now();
    pending.delete(stop);
    if (birth) {
      try {
        const state = observe(pid, options.program, birth);
        // Upper bound including the time to launch the observer.
        const detail =
          ' pid ' +
          pid +
          ' after ms ' +
          Math.round(performance.now() - stopped);
        if (state !== 'gone' && state !== 'reused') {
          const reason =
            state === 'alive'
              ? 'engine survived stop'
              : state === 'unreadable'
                ? 'engine path unreadable'
                : state === 'mismatch'
                  ? 'engine identity mismatch'
                  : 'unknown observation';
          console.log('proof observer exit 0 step result');
          record(reason + detail);
          errors.push(new Error(reason));
        } else {
          console.log('proof stopped ' + state + detail);
        }
      } catch (error) {
        record('stop observation failed');
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Windows stop failed');
  }
  const stop = () => (stopping ??= finish());
  pending.add(stop);
  return { ...engine, ready, stop };
}

// Preserve the failure for the file hook while letting later server hooks run.
export async function stopForCleanup(engine) {
  try {
    await engine.stop();
  } catch {
    record('cleanup stop failed');
  }
}

// A test's after hooks run in registration order. A locked directory can
// prevent all later hooks from running. Delete only after the stop hooks.
after(async () => {
  for (const stop of pending) {
    record('stop hook missed');
    await stop().catch(() => {});
  }
  for (const folder of folders) {
    if (audits.has(folder)) {
      try {
        verifyFolder(folder, audits.get(folder));
        console.log('proof data audit passed');
      } catch {
        record('data audit failed');
      }
    }
    try {
      rmSync(folder, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 75,
      });
      console.log('proof folder removed');
    } catch {
      record('folder deletion failed');
    }
  }
  if (failures.size) throw new Error([...failures].join(', '));
  console.log('proof folder cleanup passed');
});

const audits = new Map();
export function audit(folder, invented) {
  audits.set(folder, invented);
}

// Inspect the closed database, journals, files and engine logs before removal.
// Never print a path or file content, including assertion diffs.
export function verifyFolder(folder, invented) {
  for (const path of readdirSync(folder, { recursive: true })) {
    const file = join(folder, path);
    const stat = lstatSync(file);
    if (
      /secrets\.json/iu.test(path) &&
      !(/(^|[\\/])secrets\.json\.lock$/iu.test(path) && !stat.size)
    )
      throw new Error('Unexpected provider file');
    if (path.includes(invented)) throw new Error('Unexpected data name');
    if (stat.isDirectory()) continue;
    if (!stat.isFile()) throw new Error('Unexpected data entry');
    const data = readFileSync(file);
    if (
      data.includes(invented) ||
      data.includes(Buffer.from(invented, 'utf16le'))
    )
      throw new Error('Unexpected provider data');
  }
}
