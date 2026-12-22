// When this machine cannot do something the smoke needs (ps denied, no usable Chrome), the
// smoke says so by name instead of dying or counting the step as a pass.
import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { prepare, scratchFolders, smoke } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function run(prepared: ReturnType<typeof prepare>, env: Record<string, string>) {
  const result = Bun.spawnSync(prepared.command, { env: { ...prepared.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}

test('a ps that is denied makes the memory checks NOT CHECKED, and the run still ends with its summary', () => {
  const prepared = prepare(cleanups, {});
  // A folder first on PATH holds bun and a ps that exits 126, as a sandbox that denies /bin/ps does.
  const bin = join(prepared.root, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'bun'));
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 126\n');
  chmodSync(join(bin, 'ps'), 0o755);
  const { code, output } = run(prepared, { PATH: `${bin}:/usr/bin:/bin` });

  expect(output).toContain('RSS NOT CHECKED: ps is unavailable or was denied');
  expect(output).toMatch(/NOT CHECKED {2}10 memory after startup {2}\(ps is unavailable or was denied\)/);
  expect(output).toMatch(/NOT CHECKED {2}10 memory at end of run/);
  // The stop is judged without ps, so the final stop is still reached and judged.
  expect(output).toMatch(/(PASS|FAIL) {2}final stop/);
  const summary = output.slice(output.indexOf('=============== summary'));
  expect(summary).toMatch(/NOT CHECKED \(2\): 10 memory after startup; 10 memory at end of run/);
  expect(summary).toMatch(/not checked 2/);
  expect(summary).toMatch(/result: (FAIL|INCOMPLETE)/);
  // Not the 126 of the denied command.
  expect(code).not.toBe(126);
}, 120_000);

test('a Chrome whose DevTools port never opens makes the rendered-UI steps NOT CHECKED', () => {
  const prepared = prepare(cleanups, {});
  const chrome = join(prepared.root, 'chrome-stub');
  writeFileSync(chrome, '#!/bin/sh\nexec sleep 30\n');
  chmodSync(chrome, 0o755);
  const { code, output } = run(prepared, { SMOKE_CHROME: chrome, SMOKE_UI_WAIT_MS: '1000' });

  expect(output).toContain('NOT CHECKED: the Chrome DevTools port did not open');
  for (const lang of ['en', 'vi']) {
    expect(output).toContain(`NOT CHECKED  [${lang}] 8 rendered UI strings  (the Chrome DevTools port did not open)`);
  }
  const summary = output.slice(output.indexOf('=============== summary'));
  expect(summary).toMatch(/NOT CHECKED \(2\): \[en\] 8 rendered UI strings; \[vi\] 8 rendered UI strings/);
  expect(output).not.toMatch(/FAIL {2}\[(en|vi)\] 8 rendered UI strings/);
  expect(code).not.toBe(126);
}, 120_000);

test('a Chrome that cannot be started is NOT CHECKED too', () => {
  const prepared = prepare(cleanups, {});
  const { output } = run(prepared, { SMOKE_CHROME: join(prepared.root, 'no-such-chrome') });
  expect(output).toContain('NOT CHECKED  [en] 8 rendered UI strings  (Chrome could not be started)');
}, 120_000);

/** Runs only the smoke's finish function with chosen counts. */
function finish(counts: { passed: number; failed: number; notChecked: string[]; notCleaned?: string[] }) {
  const source = readFileSync(smoke, 'utf8');
  const start = source.indexOf('\nfinish() {');
  const end = source.indexOf('\n}\n', start);
  const body = source.slice(start, end + 3);
  const names = counts.notChecked.map((name) => `'${name}'`).join(' ');
  const script = `
    set -u
    OUT=$(mktemp -d); mkdir -p "$OUT/tmp"; echo off >"$OUT/tmp/keychain-mode"
    SUMMARY="$OUT/summary.txt"; : >"$SUMMARY"
    PASSED=${counts.passed}; FAILED=${counts.failed}; SKIPPED=0
    NOTCHECKED_NAMES=(${names}); NOTCHECKED=\${#NOTCHECKED_NAMES[@]}
    NOTCLEANED_REASONS=(${(counts.notCleaned ?? []).map((reason) => `'${reason}'`).join(' ')})
    ${body}
    finish; code=$?
    rm -rf "$OUT"
    exit $code`;
  const result = Bun.spawnSync(['bash', '-c', script], { stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, output: result.stdout.toString() };
}

test('the exit status tells a pass, a failure and an incomplete run apart', () => {
  const pass = finish({ passed: 20, failed: 0, notChecked: [] });
  expect(pass.code).toBe(0);
  expect(pass.output).toContain('result: PASS');

  const incomplete = finish({ passed: 22, failed: 0, notChecked: ['[en] 8 rendered UI strings', '10 memory at end of run'] });
  expect(incomplete.code).toBe(3);
  expect(incomplete.output).toContain('NOT CHECKED (2): [en] 8 rendered UI strings; 10 memory at end of run');
  expect(incomplete.output).toContain('result: INCOMPLETE (exit status 3)');
  expect(incomplete.output).not.toContain('result: PASS');

  const leftover = finish({ passed: 22, failed: 0, notChecked: [], notCleaned: ['the process table cannot be read'] });
  expect(leftover.code).toBe(3);
  expect(leftover.output).toContain('NOT CLEANED (1): the process table cannot be read');
  expect(leftover.output).toContain('result: INCOMPLETE (exit status 3)');
  expect(leftover.output).not.toContain('result: PASS');

  const failed = finish({ passed: 20, failed: 1, notChecked: ['x'] });
  expect(failed.code).toBe(1);
  expect(failed.output).toContain('result: FAIL');
});


/** Runs the smoke's own step, ui_step, find_chrome and finish for one rendered-UI step and nothing else. */
function renderedUiOnly(env: string) {
  const source = readFileSync(smoke, 'utf8');
  const take = (name: string) => {
    const start = source.indexOf(`\n${name}() {`);
    return source.slice(start, source.indexOf('\n}\n', start) + 3);
  };
  const script = `
    set -u
    OUT=$(mktemp -d); mkdir -p "$OUT/tmp"; echo off >"$OUT/tmp/keychain-mode"
    SUMMARY="$OUT/summary.txt"; : >"$SUMMARY"
    PASSED=0; FAILED=0; SKIPPED=0; NOTCHECKED=0; NOTCHECKED_NAMES=(); NOTCLEANED_REASONS=()
    ${take('now_ms')} ${take('result')} ${take('finish')} ${take('step')} ${take('ui_step')}
    # A machine with no browser: nothing is found automatically.
    find_chrome() { return 0; }
    ${env}
    step 'a step that passes' true
    step '[en] 8 rendered UI strings' ui_step en
    finish; code=$?
    rm -rf "$OUT"
    exit $code`;
  const result = Bun.spawnSync(['bash', '-c', script], { stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, output: result.stdout.toString() };
}

test('a run that passes everything but has no browser to check the rendered UI with is INCOMPLETE, not a pass', () => {
  const { code, output } = renderedUiOnly('unset SMOKE_CHROME');
  expect(output).toMatch(/PASS {2}a step that passes/);
  expect(output).toContain('NOT CHECKED  [en] 8 rendered UI strings  (no Chrome or Chromium was found)');
  expect(output).toContain('NOT CHECKED (1): [en] 8 rendered UI strings');
  expect(output).toContain('result: INCOMPLETE (exit status 3)');
  expect(code).toBe(3);
});

test('only SMOKE_CHROME=none, asked for by name, leaves the rendered UI out as a SKIP', () => {
  const { code, output } = renderedUiOnly('SMOKE_CHROME=none');
  expect(output).toMatch(/SKIP {2}\[en\] 8 rendered UI strings/);
  expect(output).toContain('result: PASS');
  expect(code).toBe(0);
});

/** A Chrome stand-in whose DevTools port file exists and whose server then misbehaves as chosen. */
function devToolsStub(prepared: ReturnType<typeof prepare>, mode: 'silent' | 'no-socket' | 'late', ignoreTerm = false) {
  const script = join(prepared.root, `devtools-${mode}${ignoreTerm ? '-deaf' : ''}.ts`);
  writeFileSync(
    script,
    `import { writeFileSync } from 'node:fs';
const dir = (process.argv.find((a) => a.startsWith('--user-data-dir=')) as string).split('=')[1];
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request, upgrade) {
    if (new URL(request.url).pathname === '/json/list') {
      return Response.json([{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:' + server.port + '/ws' }]);
    }
    // no-socket: the connection is accepted and the handshake never completes.
    if (${mode === 'no-socket' ? 'true' : 'false'}) return new Promise<Response>(() => {});
    if (upgrade.upgrade(request)) return;
    return new Response('no', { status: 404 });
  },
  // silent: the socket opens and no command is ever answered.
  websocket: {
    message(socket, data) {
      // late: the setup commands are answered, a command that reads the page never is.
      const command = JSON.parse(String(data)) as { id: number; method: string };
      if (${mode === 'late' ? "command.method !== 'Runtime.evaluate'" : 'false'}) socket.send(JSON.stringify({ id: command.id, result: {} }));
    },
  },
});
${ignoreTerm ? "process.on('SIGTERM', () => {});" : ''}
writeFileSync(dir + '/DevToolsActivePort', server.port + '\\n/devtools/browser/x\\n');
await Bun.sleep(120_000);
`
  );
  const chrome = join(prepared.root, `chrome-${mode}${ignoreTerm ? '-deaf' : ''}`);
  writeFileSync(chrome, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(chrome, 0o755);
  return chrome;
}

for (const [mode, reason] of [
  ['silent', 'Chrome did not answer the DevTools command'],
  ['no-socket', 'the Chrome DevTools socket did not open'],
] as const) {
  test(`a DevTools port that exists while its ${mode === 'silent' ? 'commands are never answered' : 'socket never opens'} ends NOT CHECKED, not in a hang`, async () => {
    const prepared = prepare(cleanups, {});
    const chrome = devToolsStub(prepared, mode);
    const outputFile = join(prepared.root, 'smoke-output.txt');
    const started = Date.now();
    // The output goes to a file, not a pipe: a smoke that hangs leaves grandchildren that keep a
    // pipe open, and nothing could return. The run is given a bound and then ended.
    const run = Bun.spawn(prepared.command, {
      env: { ...prepared.env, SMOKE_CHROME: chrome, SMOKE_UI_WAIT_MS: '1500', SMOKE_UI_COMMAND_MS: '1500' },
      stdout: Bun.file(outputFile),
      stderr: Bun.file(outputFile),
    });
    const hung = await Promise.race([run.exited.then(() => false), Bun.sleep(60_000).then(() => true)]);
    if (hung) {
      // Exactly the processes that run from this test's own temporary folder.
      const table = Bun.spawnSync(['ps', '-A', '-ww', '-o', 'pid=,command=']).stdout.toString();
      for (const line of table.split('\n')) {
        const [pid] = line.trim().split(/\s+/);
        if (line.includes(prepared.root) && Number(pid) !== process.pid) {
          try {
            process.kill(Number(pid), 'SIGKILL');
          } catch {
            // Already gone.
          }
        }
      }
    }
    const output = readFileSync(outputFile, 'utf8');
    expect(hung).toBe(false);
    expect(output).toContain('=============== summary');
    for (const lang of ['en', 'vi']) {
      expect(output).toMatch(new RegExp(`NOT CHECKED {2}\\[${lang}\\] 8 rendered UI strings {2}\\(${reason}`));
    }
    expect(output).not.toMatch(/FAIL {2}\[(en|vi)\] 8 rendered UI strings/);
    expect(Date.now() - started).toBeLessThan(60_000);
  }, 120_000);
}

test('a Chrome that ignores SIGTERM and stops answering DevTools ends NOT CHECKED within the deadline', async () => {
  const prepared = prepare(cleanups, {});
  const chrome = devToolsStub(prepared, 'silent', true);
  const outputFile = join(prepared.root, 'smoke-output.txt');
  const started = Date.now();
  // The output goes to a file, not a pipe, and the run is bounded: a smoke that waits for Chrome
  // forever must fail this test, not hang it.
  const run = Bun.spawn(prepared.command, {
    env: { ...prepared.env, SMOKE_CHROME: chrome, SMOKE_UI_WAIT_MS: '1500', SMOKE_UI_COMMAND_MS: '1500' },
    stdout: Bun.file(outputFile),
    stderr: Bun.file(outputFile),
  });
  const hung = await Promise.race([run.exited.then(() => false), Bun.sleep(60_000).then(() => true)]);
  const table = Bun.spawnSync(['ps', '-A', '-ww', '-o', 'pid=,command=']).stdout.toString();
  const ours = table.split('\n').filter((line) => line.includes(prepared.root) && !line.includes(`${process.pid} `));
  // Whatever of the run is left (a hang) is ended by exact process id, and fails the test below.
  for (const line of ours) {
    try {
      process.kill(Number(line.trim().split(/\s+/)[0]), 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  const output = readFileSync(outputFile, 'utf8');
  expect(hung).toBe(false);
  expect(ours.filter((line) => line.includes('devtools-silent-deaf'))).toEqual([]);
  for (const lang of ['en', 'vi']) expect(output).toMatch(new RegExp(`NOT CHECKED {2}\\[${lang}\\] 8 rendered UI strings`));
  expect(Date.now() - started).toBeLessThan(60_000);
}, 120_000);

test('a Chrome that answers the setup commands and then stops answering ends NOT CHECKED, not FAIL', async () => {
  const prepared = prepare(cleanups, {});
  const chrome = devToolsStub(prepared, 'late');
  const outputFile = join(prepared.root, 'smoke-output.txt');
  const run = Bun.spawn(prepared.command, {
    env: { ...prepared.env, SMOKE_CHROME: chrome, SMOKE_UI_WAIT_MS: '1500', SMOKE_UI_COMMAND_MS: '1500' },
    stdout: Bun.file(outputFile),
    stderr: Bun.file(outputFile),
  });
  const hung = await Promise.race([run.exited.then(() => false), Bun.sleep(80_000).then(() => true)]);
  for (const line of Bun.spawnSync(['ps', '-A', '-ww', '-o', 'pid=,command=']).stdout.toString().split('\n')) {
    if (!line.includes(prepared.root) || line.includes(`${process.pid} `)) continue;
    try {
      process.kill(Number(line.trim().split(/\s+/)[0]), 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  const output = readFileSync(outputFile, 'utf8');
  expect(hung).toBe(false);
  // The unanswered command sits inside a retry loop; its "unavailable" error must get out of it.
  for (const lang of ['en', 'vi']) {
    expect(output).toMatch(new RegExp(`NOT CHECKED {2}\\[${lang}\\] 8 rendered UI strings {2}\\(Chrome did not answer the DevTools command Runtime.evaluate`));
  }
  expect(output).not.toMatch(/FAIL {2}\[(en|vi)\] 8 rendered UI strings/);
}, 120_000);

test('a Chrome not seen to exit after SIGKILL is NOT CLEANED, and its record is kept until it is gone', async () => {
  const prepared = prepare(cleanups, {});
  // The run makes its scratch folder through an alias of its temporary folder (as /var/folders is
  // on macOS), and the later sweeps reach it through the real path (/private/var/folders). The
  // alias is made here, so the check does not depend on how this machine's own TMPDIR is spelled.
  mkdirSync(join(prepared.root, 'tmp-real'));
  const realRoot = realpathSync(join(prepared.root, 'tmp-real'));
  const aliasRoot = join(prepared.root, 'tmp-alias');
  symlinkSync(realRoot, aliasRoot);
  expect(realRoot).not.toBe(aliasRoot);
  const chrome = devToolsStub(prepared, 'silent', true);
  const outputFile = join(prepared.root, 'smoke-output.txt');
  // A wait of 0 counts only an exit already seen when the KILL is sent, so the final wait expires
  // for certain; a real Chrome that outlives its two seconds takes the same path. The DevTools
  // port gets a long wait, as the stand-in starts slowly on a loaded machine; only the
  // commands, which it never answers, get a short one.
  const first = Bun.spawn(prepared.command, {
    env: {
      ...prepared.env,
      TMPDIR: aliasRoot,
      SMOKE_CHROME: chrome,
      SMOKE_UI_WAIT_MS: '20000',
      SMOKE_UI_COMMAND_MS: '1500',
      SMOKE_UI_KILL_WAIT_MS: '0',
    },
    stdout: Bun.file(outputFile),
    stderr: Bun.file(outputFile),
  });
  const hung = await Promise.race([first.exited.then(() => false), Bun.sleep(140_000).then(() => true)]);
  for (const line of Bun.spawnSync(['ps', '-A', '-ww', '-o', 'pid=,command=']).stdout.toString().split('\n')) {
    if (!line.includes(prepared.root) || line.includes(`${process.pid} `)) continue;
    try {
      process.kill(Number(line.trim().split(/\s+/)[0]), 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  const output = readFileSync(outputFile, 'utf8');
  expect(hung).toBe(false);
  for (const lang of ['en', 'vi']) {
    expect(output).toMatch(new RegExp(`NOT CLEANED: Chrome process \\d+ of the \\[${lang}\\] UI check was not seen to exit after SIGKILL`));
  }
  const summary = output.slice(output.indexOf('=============== summary'));
  expect(summary).toMatch(/NOT CLEANED \(2\): /);
  // The stand-in app fails other steps, so FAIL outranks INCOMPLETE here; either way it is no pass.
  expect(summary).toMatch(/result: (FAIL|INCOMPLETE)/);
  expect([1, 3]).toContain(first.exitCode as number);
  // The scratch folder stays, with each profile and the record that names it.
  const [folder] = readdirSync(aliasRoot)
    .filter((name) => name.startsWith('lumen-smoke-scratch.'))
    .map((name) => join(aliasRoot, name));
  expect(folder).toBeDefined();
  const records = readdirSync(folder as string).filter((name) => /^chrome-.+\.unconfirmed$/.test(name));
  expect(records.length).toBe(2);
  const profile = join(folder as string, (records[0] as string).replace(/\.unconfirmed$/, ''));
  expect(existsSync(profile)).toBe(true);
  // The record names the profile as Chrome was given it.
  expect(readFileSync(`${profile}.unconfirmed`, 'utf8').split('\n')[1]).toBe(profile);
  const realFolder = join(realRoot, basename(folder as string));
  const throughRealPath = { ...prepared.env, TMPDIR: realRoot };

  // While a process still runs with that profile, the next run's sweep keeps the folder and says so.
  const holder = join(prepared.root, 'hold-profile.ts');
  writeFileSync(holder, 'await Bun.sleep(60_000);\n');
  const stillRunning = Bun.spawn([process.execPath, holder, `--user-data-dir=${profile}`], { stdout: 'ignore', stderr: 'ignore' });
  cleanups.push(() => stillRunning.kill('SIGKILL'));
  await Bun.sleep(300);
  const kept = Bun.spawnSync(prepared.command, { env: throughRealPath, stdout: 'pipe', stderr: 'pipe' });
  const keptOutput = kept.stdout.toString() + kept.stderr.toString();
  expect(keptOutput).toContain(`NOT CLEANED: Chrome process ${stillRunning.pid} of the run in ${realFolder} is still running`);
  expect(existsSync(profile)).toBe(true);

  // Once it is gone, the sweep removes the folder.
  stillRunning.kill('SIGKILL');
  await stillRunning.exited;
  const swept = Bun.spawnSync(prepared.command, { env: throughRealPath, stdout: 'pipe', stderr: 'pipe' });
  expect(swept.stdout.toString() + swept.stderr.toString()).toContain(`removed stale scratch folder ${realFolder}`);
  expect(existsSync(folder as string)).toBe(false);
}, 180_000);

test('a Chrome record is compared as written, so a backslash in the temporary folder path keeps a held profile', async () => {
  const prepared = prepare(cleanups, {});
  // awk -v would read "\\b" in the path as an escape; the folder must still be recognised.
  const root = join(prepared.root, 'back\\bslash');
  mkdirSync(root);
  const folder = join(root, 'lumen-smoke-scratch.bslash');
  mkdirSync(folder, { mode: 0o700 });
  writeFileSync(join(folder, 'owner'), `${Bun.spawnSync(['true']).pid}\n`);
  const profile = join(folder, 'chrome-bslash');
  mkdirSync(profile);
  writeFileSync(`${profile}.unconfirmed`, `1\n${profile}\n`);
  const holder = join(prepared.root, 'hold-profile.ts');
  writeFileSync(holder, 'await Bun.sleep(60_000);\n');
  const stillRunning = Bun.spawn([process.execPath, holder, `--user-data-dir=${profile}`], { stdout: 'ignore', stderr: 'ignore' });
  cleanups.push(() => stillRunning.kill('SIGKILL'));
  await Bun.sleep(300);
  // A data folder that is not empty ends the run right after its sweep.
  mkdirSync(join(prepared.root, 'data'), { recursive: true });
  writeFileSync(join(prepared.root, 'data', 'occupied'), '');

  const kept = run(prepared, { TMPDIR: root });
  expect(kept.output).toContain(`NOT CLEANED: Chrome process ${stillRunning.pid} of the run in ${folder} is still running`);
  expect(existsSync(profile)).toBe(true);

  stillRunning.kill('SIGKILL');
  await stillRunning.exited;
  const swept = run(prepared, { TMPDIR: root });
  expect(swept.output).toContain(`removed stale scratch folder ${folder}`);
  expect(existsSync(folder)).toBe(false);
}, 60_000);

test('a run stopped by TERM after a Chrome record is written, before its step reports it, keeps the record', async () => {
  const prepared = prepare(cleanups, {});
  // A stand-in Chrome that writes the record ui-check writes, then sends the runner TERM: the
  // runner stops after this step and before the step could report the record.
  const script = join(prepared.root, 'chrome-record-then-term.ts');
  writeFileSync(
    script,
    `import { readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
const dir = (process.argv.find((a) => a.startsWith('--user-data-dir=')) as string).split('=')[1] as string;
writeFileSync(dir + '.unconfirmed', process.pid + '\\n' + dir + '\\n');
process.kill(Number(readFileSync(dirname(dir) + '/owner', 'utf8')), 'SIGTERM');
await Bun.sleep(120_000);
`
  );
  const chrome = join(prepared.root, 'chrome-record-then-term');
  writeFileSync(chrome, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(chrome, 0o755);
  const stopped = run(prepared, { SMOKE_CHROME: chrome, SMOKE_UI_WAIT_MS: '1500', SMOKE_UI_COMMAND_MS: '1500' });
  expect(stopped.code).toBe(143);
  const [folder] = scratchFolders(prepared).map((name) => join(prepared.root, name));
  expect(folder).toBeDefined();
  expect(readdirSync(folder as string).filter((name) => name.endsWith('.unconfirmed')).length).toBe(1);

  // The stand-in was stopped with its step, so the next sweep finds nothing holding the profile.
  const swept = run(prepared, {});
  expect(swept.output).toContain(`removed stale scratch folder ${folder}`);
  expect(existsSync(folder as string)).toBe(false);
}, 90_000);
