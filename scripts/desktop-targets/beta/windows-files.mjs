import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { failureDetails } from './engine-diagnostics.mjs';

// The five deadlines, including supervisor overhead, total 14m15s.
// Reserve the balance of the standard-user journey for installed UI checks.
const limits = [90, 80, 80, 125, 540];
const supervision = 20;
export function runFiles(files, copy, app, program, report, spawn = spawnSync) {
  const shell = join(
    process.env.SystemRoot,
    'System32/WindowsPowerShell/v1.0/powershell.exe'
  );
  const script = fileURLToPath(new URL('./windows-case.ps1', import.meta.url));
  const failed = new Set();
  const outputs = [];
  const deadline = performance.now() + 855_000;
  for (const [index, file] of files.entries()) {
    const before = performance.now();
    const available = Math.floor((deadline - before) / 1000) - supervision;
    const seconds = Math.min(limits[index], available);
    if (seconds < 1) {
      report([file + ' failed no time remaining']);
      failed.add(index);
      continue;
    }
    const run = spawn(
      shell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-File',
        script,
        process.execPath,
        join(copy, file + '.test.ts'),
        String(seconds),
      ],
      {
        cwd: app,
        env: { ...process.env, LUMEN_ENGINE: program },
        encoding: 'utf8',
        windowsHide: true,
        timeout: (seconds + supervision) * 1000,
      }
    );
    const tap = run.stdout ?? '';
    outputs.push(tap);
    const events = (tap + '\n' + (run.stderr ?? ''))
      .split(/\r?\n/u)
      .map((line) => line.replace(/^# /u, ''))
      .filter((line) => /^proof [a-z0-9_. ]+$/iu.test(line));
    const passed =
      !run.error &&
      run.status === 0 &&
      events.includes('proof snapshot 1') &&
      events.includes('proof snapshot 2') &&
      events.filter((line) => line.startsWith('proof remaining ')).at(-1) ===
        'proof remaining 0 installed 0 listeners 0' &&
      events.includes('proof folder cleanup passed') &&
      events.some((line) => /^proof startup ms \d+$/u.test(line)) &&
      (index !== 0 ||
        [
          'proof refusal 500 insecure_key_file',
          'proof refusal 503 keychain_off',
          'proof data audit passed',
        ].every((line) => events.includes(line)));
    if (!passed) failed.add(index);
    report([
      file +
        ' ' +
        (passed ? 'passed' : 'failed') +
        ' limit s ' +
        seconds +
        ' elapsed ms ' +
        Math.round(performance.now() - before),
      ...(passed ? [] : failureDetails(run).slice(0, 32)),
      ...events,
    ]);
  }
  return { stdout: outputs.join('\n'), status: failed.size ? 1 : 0, failed };
}
