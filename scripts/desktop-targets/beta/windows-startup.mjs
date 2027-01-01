// Run only as the disposable standard user, beside the installed-app tests.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const [system, report] = process.argv.slice(2);
const shell = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const root = mkdtempSync(join(tmpdir(), 'startup-'));
const tmp = join(root, 'tmp');
const env = {
  SYSTEMROOT: dirname(system),
  WINDIR: dirname(system),
  PATH: system,
  HOME: root,
  USERPROFILE: root,
  APPDATA: root,
  LOCALAPPDATA: root,
  TMP: tmp,
  TEMP: tmp,
  LUMEN_HOME: join(root, 'data'),
  LUMEN_OFFLINE: '0',
  LUMEN_KEYCHAIN: 'off',
};
function record(line) {
  appendFileSync(join(report, 'observations'), line + '\n', 'ascii');
}

function check(index, pass, ms = 0) {
  record(['startup', index, Number(pass), Math.round(ms)].join(' '));
  if (!pass) process.exitCode = 1;
}

function lookup(index, args, timeout, suffix = '', environment = env) {
  const [encoded] = args.slice(-1);
  const original = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.equal(original.split('2147483647').length, 2);
  const production = original.replace('2147483647', String(process.pid));
  const script = production + suffix;
  const command = Buffer.from(script, 'utf16le').toString('base64');
  assert.equal(
    Buffer.from(command, 'base64')
      .toString('utf16le')
      .slice(0, production.length),
    production
  );
  const start = performance.now();
  const result = spawnSync(shell, [...args.slice(0, -1), command], {
    env: environment,
    cwd: root,
    windowsHide: true,
    timeout,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const ms = performance.now() - start;
  const reason =
    result.error?.code === 'ETIMEDOUT'
      ? 'timeout'
      : result.error
        ? 'spawn'
        : 'exit';
  const signal = result.signal ?? 'none';
  record(
    [
      'lookup',
      index,
      reason,
      result.status ?? 'none',
      /^SIG[A-Z]+$/u.test(signal) ? signal : 'none',
    ].join(' ')
  );
  return {
    ok: result.status === 0 && !result.error,
    text: result.stdout ?? '',
    ms,
  };
}

function answer(result) {
  const parts = result.text.trimEnd().split(/\r?\n/u);
  if (!result.ok || parts.length !== 3) return false;
  const [file, command, utc] = parts.map((value) =>
    Buffer.from(value, 'base64').toString('utf8')
  );
  return (
    file.toLowerCase() === '1' + process.execPath.toLowerCase() &&
    command.startsWith('1') &&
    command.includes('windows-startup.mjs') &&
    /^1\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(utc)
  );
}

function observe(args, index, timeout, environment, command, marker) {
  // Capture the state after the production answer, before the fixture call.
  const suffix = `
$loaded = @(Get-Module).Count
$single = $env:PSModulePath -ceq [IO.Path]::Combine([Environment]::SystemDirectory,'WindowsPowerShell','v1.0','Modules')
$manual = $PSModuleAutoLoadingPreference -eq 'None'
$called = 0
try { ${command}; $called = 1 } catch [System.Management.Automation.CommandNotFoundException] { $called = 2 }
[Console]::WriteLine("result $loaded $single $manual $called")
`;
  const run = lookup(index, args, timeout, suffix, environment);
  const match = /result (\d+) (True|False) (True|False) ([12])\s*$/u.exec(
    run.text
  );
  const pass =
    run.ok &&
    match?.slice(1).join(' ') === '0 True True 2' &&
    answer({ ...run, text: run.text.slice(0, match.index) }) &&
    !existsSync(marker);
  check(index, pass, run.ms);
}

/** The fixture itself works in an ordinary PowerShell. */
function checkFixture(index, environment, command, marker) {
  const start = performance.now();
  const { status } = spawnSync(
    shell,
    ['-NoProfile', '-NonInteractive', '-Command', command],
    {
      env: environment,
      cwd: root,
      windowsHide: true,
      timeout: 90000,
      stdio: 'ignore',
    }
  );
  const pass =
    status === 0 && existsSync(marker) && readFileSync(marker, 'utf8') === 'ok';
  check(index, pass, performance.now() - start);
  rmSync(marker, { force: true });
}

function runChecks() {
  const { command: current, limits } = JSON.parse(
    readFileSync(join(import.meta.dirname, 'lookup.json'), 'utf8')
  );
  assert.deepEqual(limits, [30000, 8000]);
  const [cold, warm] = limits;
  const modules = join(root, 'modules');
  const name = 'Timing' + randomUUID().replaceAll('-', '');
  const command = 'Test-' + name;
  const fixture = join(modules, name);
  const marker = join(root, 'done');
  const environment = {
    ...env,
    PSModulePath: modules + ';' + join(dirname(shell), 'Modules'),
  };
  mkdirSync(tmp);
  const first = lookup(1, current, cold);
  const second = lookup(2, current, warm);
  check(1, answer(first), first.ms);
  check(2, answer(second) && second.text === first.text, second.ms);
  mkdirSync(fixture, { recursive: true });
  writeFileSync(
    join(fixture, name + '.psm1'),
    `function ${command} { [IO.File]::WriteAllText([IO.Path]::Combine($env:HOME,'done'),'ok') }`
  );
  writeFileSync(
    join(fixture, name + '.psd1'),
    `@{ RootModule='${name}.psm1'; ModuleVersion='1.0'; FunctionsToExport=@('${command}'); CmdletsToExport=@(); AliasesToExport=@(); VariablesToExport=@() }`
  );

  checkFixture(3, environment, command, marker);
  observe(current, 4, cold, environment, command, marker);
  observe(current, 5, warm, environment, command, marker);
}

try {
  runChecks();
} catch {
  check(0, false);
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
