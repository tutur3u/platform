import { expect, test } from 'bun:test';
import { findInstance, instanceRuntime } from '../src/cli-instance';
import {
  encodedCommand,
  powershell,
  processLookup,
  windowsProcess,
} from '../src/desktop/windows-runtime';

const found = {
  executable: 'C:\\Lumen\\lumen.exe',
  command: 'lumen.exe start',
  startedAt: '2026-01-02T03:04:05.678Z',
};

function wire(row: {
  executable: string | null;
  command: string | null;
  startedAt: string;
}) {
  return (
    [row.executable, row.command, row.startedAt]
      .map((value) =>
        value === null ? 'AA==' : Buffer.from('1' + value).toString('base64')
      )
      .join('\r\n') + '\r\n'
  );
}

/** A Windows that gives these answers in turn: text, or null when it takes too long or fails. */
function windows(...answers: (string | null)[]) {
  const limits: number[] = [];
  const lookup = processLookup((command, timeout) => {
    limits.push(timeout);
    expect(command[0]).toEndWith('powershell.exe');
    const answer = answers.shift();
    return { success: typeof answer === 'string', stdout: answer ?? '' };
  });
  return { limits, lookup };
}

test('the first answer of Windows may take 30 seconds, and later ones 8', () => {
  const { limits, lookup } = windows(wire(found), wire(found), wire(found));
  expect(lookup(42)).toEqual(found);
  expect(lookup(42)).toEqual(found);
  expect(lookup(43)).toEqual(found);
  expect(limits).toEqual([30_000, 8_000, 8_000]);
});

test('without an answer the process stays unidentified, and Lumen stops', () => {
  const { limits, lookup } = windows(
    null,
    null,
    '',
    wire(found),
    null,
    wire(found)
  );
  expect(() => lookup(42)).toThrow('Could not inspect the Windows process.');
  // A failure is no answer, so the next try has as much time as the first. "No such process" is one.
  expect(() => lookup(42)).toThrow('Could not inspect the Windows process.');
  expect(lookup(42)).toBeNull();
  expect(lookup(42)).toEqual(found);
  expect(() => lookup(42)).toThrow('Could not inspect the Windows process.');
  // Windows answered once, so a later failure does not bring the long wait back.
  expect(lookup(42)).toEqual(found);
  expect(limits).toEqual([30_000, 30_000, 30_000, 8_000, 8_000, 8_000]);
});

test('a damaged answer is an error, and an impossible number is never asked about', () => {
  const { limits, lookup } = windows('{"executable":');
  expect(() => lookup(42)).toThrow();
  for (const pid of [0, -1, 1.5, Number.NaN, 0x1_0000_0000])
    expect(lookup(pid)).toBeNull();
  expect(limits).toEqual([30_000]);
});

test('process fields preserve text, line breaks, empty values and absent values', () => {
  for (const row of [
    { ...found, command: '"C:\\Thư mục\\ứng dụng.exe" start\r\n"ngày mai"' },
    { ...found, executable: '', command: null },
    { ...found, executable: null, command: '' },
  ])
    expect(windows(wire(row)).lookup(42)).toEqual(row);
  for (const bad of [
    wire(found) + '\n',
    'Mf8=\n' + wire(found).split('\n').slice(1).join('\n'),
    '!' + wire(found),
    wire({ ...found, startedAt: '2026-02-30T12:00:00.000Z' }),
  ]) {
    expect(() => windows(bad).lookup(42)).toThrow('upgrade_pid_lookup');
  }
});

test('a remaining live record needs a second lookup, a reused PID never matches', () => {
  const live = { pid: 42, port: 8765, open: false, startedAt: found.startedAt };
  for (const reused of [false, true]) {
    const { lookup, limits } = windows(wire(found), wire(found));
    let removed = false;
    const result = findInstance('test', 'test', {
      ...instanceRuntime,
      read: () =>
        reused ? { ...live, startedAt: '2025-01-01T00:00:00.000Z' } : live,
      alive: () => true,
      startedAt: (pid) => lookup(pid)?.startedAt ?? null,
      matches: (pid) => lookup(pid)?.command === found.command,
      remove: () => {
        removed = true;
      },
    });
    expect(removed).toBe(reused);
    expect(result).toEqual(reused ? null : live);
    expect(limits).toEqual(reused ? [30_000] : [30_000, 8_000]);
  }
});

function captured(pid: number) {
  let script = '';
  processLookup((command) => {
    script = Buffer.from(command.at(-1)!, 'base64').toString('utf16le');
    return { success: true, stdout: '' };
  })(pid);
  return script;
}

if (process.platform === 'win32') {
  const script = captured(process.pid);
  const reference = (
    pid: number
  ) => `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}"
if (!$p) { exit 1 }
@{ executable = $p.ExecutablePath; command = $p.CommandLine;
   startedAt = $p.CreationDate.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [Globalization.CultureInfo]::InvariantCulture) } | ConvertTo-Json -Compress`;

  function commands(text: string) {
    const encoded = Buffer.from(text).toString('base64');
    const parse = `$errors = $null
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))
$tree = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$errors)
if ($errors.Count) { exit 1 }
[Console]::WriteLine($tree.FindAll({param($node) $node -is [Management.Automation.Language.CommandAst]}, $true).Count)`;
    const result = Bun.spawnSync([powershell(), ...encodedCommand(parse)], {
      windowsHide: true,
      timeout: 8000,
      stdout: 'pipe',
      stderr: 'ignore',
    });
    if (!result.success || !/^\d+$/.test(result.stdout.toString().trim()))
      throw new Error('Parser check failed');
    return Number(result.stdout.toString().trim());
  }

  test(
    'startup parser baseline',
    () => expect(commands(reference(process.pid))).toBeGreaterThan(0),
    10_000
  );
  test(
    'startup parser direct lookup',
    () => expect(commands(script)).toBe(0),
    10_000
  );

  function compareProcess(pid: number) {
    const comparison = String.raw`$ErrorActionPreference = 'Stop'
$env:PSModulePath = [IO.Path]::Combine([Environment]::SystemDirectory, 'WindowsPowerShell', 'v1.0', 'Modules')
[Console]::OutputEncoding = [Text.Encoding]::UTF8
${reference(pid)}`;
    const old = Bun.spawnSync([powershell(), ...encodedCommand(comparison)], {
      windowsHide: true,
      timeout: 30_000,
      stdout: 'pipe',
      stderr: 'ignore',
    });
    if (!old.success) throw new Error('Reference unavailable');
    const current = windowsProcess(pid);
    let same = false;
    try {
      const prior = JSON.parse(old.stdout.toString().replace(/^\uFEFF/, ''));
      same =
        !!current &&
        current.startedAt === prior.startedAt &&
        current.executable === prior.executable &&
        current.command === prior.command;
    } catch {
      /* Keep process details out of the test output. */
    }
    expect(same).toBe(true);
    return current?.command;
  }

  test('both clocks report the same UTC millisecond', () => {
    compareProcess(process.pid);
    expect(windowsProcess(0xffffffff) === null).toBe(true);
  }, 75_000);

  test('a Windows child preserves quoted multiline text and an empty argument', async () => {
    const argument = 'Thư mục "ứng dụng"\r\nngày mai';
    const child = Bun.spawn(
      [
        process.execPath,
        '--no-env-file',
        '-e',
        "if(process.argv.at(-1)!=='' || process.argv.at(-2)!==process.env.EXPECTED_ARGUMENT) process.exit(1); console.log('ready'); setTimeout(()=>{},65000)",
        '--',
        argument,
        '',
      ],
      {
        env: { ...process.env, EXPECTED_ARGUMENT: argument },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'ignore',
        windowsHide: true,
      }
    );
    try {
      const reader = child.stdout.getReader();
      const { value } = await reader.read();
      reader.releaseLock();
      if (!value || Buffer.from(value).toString().trim() !== 'ready')
        throw new Error('Unexpected child arguments');
      const command = compareProcess(child.pid);
      expect(
        !!command &&
          command.includes('Thư mục') &&
          command.includes('\r\nngày mai') &&
          command.includes('"')
      ).toBe(true);
    } finally {
      if (child.exitCode === null) child.kill();
      await child.exited;
    }
  }, 75_000);

  test('live record requires two process reads with the second budget', () => {
    const limits: number[] = [];
    const lookup = processLookup((command, timeout) => {
      limits.push(timeout);
      return Bun.spawnSync(command, {
        windowsHide: true,
        timeout,
        stdout: 'pipe',
        stderr: 'ignore',
      });
    });
    const record = {
      pid: process.pid,
      port: 8765,
      open: false,
      startedAt: windowsProcess(process.pid)?.startedAt,
    };
    if (!record.startedAt) throw new Error('Missing process time');
    const live = { ...record, startedAt: record.startedAt };
    const result = findInstance('test', 'test', {
      ...instanceRuntime,
      read: () => live,
      startedAt: (pid) => lookup(pid)?.startedAt ?? null,
      matches: (pid) => {
        const identity = lookup(pid);
        return (
          !!identity?.executable &&
          identity.executable.toLowerCase() ===
            process.execPath.toLowerCase() &&
          !!identity.command
        );
      },
      remove: () => {
        throw new Error('Unexpected removal');
      },
    });
    expect(result?.pid).toBe(process.pid);
    expect(limits).toEqual([30_000, 8_000]);
  }, 75_000);
}
