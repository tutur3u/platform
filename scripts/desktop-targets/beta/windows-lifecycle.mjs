import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

function query(script, values) {
  return execFileSync(
    join(
      process.env.SystemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    ),
    [
      '-NoLogo',
      '-NonInteractive',
      '-NoProfile',
      '-Command',
      "$ErrorActionPreference='Stop'; " + script,
    ],
    {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, ...values },
    }
  ).trim();
}

export function checkPrivate(path) {
  assert.equal(
    query(
      String.raw`
    $acl = Get-Acl -LiteralPath $env:OWN_DATA
    $me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $trusted = @($me,'S-1-5-18','S-1-5-32-544','S-1-3-0')
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $me) { throw 'Unexpected owner' }
    $rules = @($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object AccessControlType -eq Allow)
    if (!$rules.Count -or ($rules | Where-Object { $_.IdentityReference.Value -notin $trusted })) { throw 'Unexpected data access' }
    'private'
`,
      { OWN_DATA: path }
    ),
    'private'
  );
}

export function restoreStaleNote(folder, note) {
  const path = join(folder, 'data', 'lumen.pid');
  if (!existsSync(path)) writeFileSync(path, note, { flag: 'wx' });
  assert.deepEqual(readFileSync(path), note);
}

// Resolve both processes again before terminating a guardian. A partial
// command line, an unrelated parent or a reused PID cannot select a target.
function pair(folder, program, owner, action = 'inspect', expected) {
  const port = readFileSync(join(folder, 'port'), 'utf8');
  assert.match(port, /^\d+$/u);
  const answer = query(
    String.raw`
    $gs = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$env:OWN_APP AND Name='lumen.exe'" |
      Where-Object { $_.ExecutablePath -eq $env:OWN_PROGRAM -and $_.CommandLine.Contains($env:OWN_GUARD) -and $_.CommandLine.Contains($env:OWN_LOG) })
    if (!$gs.Count) { return }
    if ($gs.Count -ne 1) { throw 'Ambiguous guardian' }
    $g = $gs[0]
    $handle = Get-Process -Id $g.ProcessId
    $null = $handle.Handle
    $services = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($g.ProcessId) AND Name='lumen.exe'" |
      Where-Object { $_.ExecutablePath -eq $env:OWN_PROGRAM -and $_.CommandLine.EndsWith(" start --port $env:OWN_PORT --no-open") })
    if (!$services.Count) { return }
    if ($services.Count -ne 1 -or $handle.HasExited) { throw 'Ambiguous service' }
    $service = $services[0].ProcessId
    $ids = "$service $($g.ProcessId)"
    if ($env:OWN_EXPECT -and $ids -ne $env:OWN_EXPECT) { throw 'Process changed' }
    if ($env:OWN_ACTION -eq 'stop') { $handle.Kill() }
    if ($env:OWN_ACTION -eq 'listeners') {
      Get-NetTCPConnection -State Listen | Where-Object { $_.OwningProcess -in @($service,$g.ProcessId) } |
        ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)" }
    } else { $ids }
`,
    {
      OWN_PROGRAM: program,
      OWN_APP: String(owner),
      OWN_PORT: port,
      OWN_LOG: join(folder, 'engine.log'),
      OWN_GUARD: join(dirname(program), 'guardian.cjs'),
      OWN_ACTION: action,
      OWN_EXPECT: expected?.join(' ') ?? '',
    }
  );
  if (action === 'listeners') return answer;
  if (!answer) return null;
  const ids = answer.split(' ').map(Number);
  assert.equal(ids.length, 2);
  assert.ok(ids.every((id) => Number.isSafeInteger(id) && id > 1));
  return ids;
}

export function windowsCases({
  test,
  withReal,
  aFolder,
  anEngine,
  anApp,
  pidIn,
  isRunning,
  until,
  program,
  ask,
}) {
  async function restart(t, folder, left) {
    const next = await anEngine(t, { folder, program });
    await next.ready;
    assert.equal(isRunning(left), false);
    assert.notEqual(pidIn(folder), left);
    await next.stop();
  }
  test(
    'real engine: Windows guardian loss and restart',
    withReal,
    async (t) => {
      for (const early of [false, true]) {
        const folder = aFolder(t);
        const engine = await anEngine(t, { folder, program });
        if (!early) await engine.ready;
        let ids;
        assert.ok(
          await until(() => Boolean((ids = pair(folder, program, process.pid))))
        );
        if (!early) assert.equal(ids[0], pidIn(folder));
        await sleep(100);
        assert.deepEqual(pair(folder, program, process.pid, 'stop', ids), ids);
        await engine.gone;
        await engine.ready.catch(() => {});
        assert.ok(await until(() => !isRunning(ids[0])));
        await restart(t, folder, ids[0]);
      }
    }
  );
  test(
    'real engine: Windows app and guardian loss before restart',
    withReal,
    async (t) => {
      const folder = aFolder(t);
      const { app, pid } = await anApp(folder, program);
      try {
        const ids = pair(folder, program, app.pid);
        assert.equal(ids[0], pid);
        assert.deepEqual(pair(folder, program, app.pid, 'stop', ids), ids);
      } finally {
        const exited = once(app, 'exit');
        app.kill('SIGKILL');
        await exited;
      }
      await restart(t, folder, pid);
    }
  );
  test(
    'real engine: Windows only the service listens during use',
    withReal,
    async (t) => {
      const folder = aFolder(t);
      const engine = await anEngine(t, { folder, program });
      const session = await engine.ready;
      const ids = pair(folder, program, process.pid);
      assert.equal(ids[0], pidIn(folder));
      const check = () =>
        assert.equal(
          pair(folder, program, process.pid, 'listeners', ids),
          new URL(session.origin).host
        );
      check();
      assert.equal((await ask(session, 'meta')).status, 200);
      await sleep(2000);
      check();
      await engine.stop();
      assert.equal(isRunning(ids[0]), false);
    }
  );
}
