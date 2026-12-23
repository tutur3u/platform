// A runner that is killed outright (SIGKILL) cannot run its exit trap. The app it started must not
// outlive it: a watchdog started with the app, and the sweep at the start of a later run, stop
// exactly the recorded app process and remove its scratch. The session token goes with the
// scratch folder when the run kept its data there; a token in any other data folder is left and
// reported.
import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type OwnProcess, recorded, signalOwn } from './own-processes';
import { prepare, scratchFolders } from './smoke-harness';

const cleanups: (() => void)[] = [];
const strays: OwnProcess[] = [];
/** Records a process of this test, to be ended after it if it still runs then. */
const stray = (pid: number | undefined) => { strays.push(recorded(pid)); };
afterEach(() => {
  for (const own of strays.splice(0)) signalOwn(own, 'SIGKILL');
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A process that is running. A killed child of this test stays a zombie until it is reaped, and is not running. */
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const state = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim();
  return state !== '' && !state.startsWith('Z');
};

async function until(what: string, check: () => boolean, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(50);
  }
}

const appPidOf = (repo: string) => {
  const log = join(repo, 'calls.log');
  const lines = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
  const start = lines.map((line) => JSON.parse(line) as { argv?: string[]; pid?: number }).find((call) => call.argv?.[0] === 'start');
  return start?.pid;
};

test('a runner killed with SIGKILL leaves no app, no token and no scratch behind when its data folder is its own', async () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  // "-" keeps the data folder, and so the session token, in the run's private scratch folder.
  const command = [...prepared.command.slice(0, 4), '-', prepared.out];
  const runner = Bun.spawn(command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const log = join(prepared.out, 'app-first.log');
  await until('the app link', () => existsSync(log) && readFileSync(log, 'utf8').includes('<redacted>'));
  const [folder] = scratchFolders(prepared).map((name) => join(prepared.root, name));
  const token = join(folder as string, 'data', 'session-token');
  const app = appPidOf(prepared.repo) as number;
  expect(app).toBeGreaterThan(0);
  stray(app);
  expect(alive(app)).toBe(true);
  expect(existsSync(token)).toBe(true);

  runner.kill('SIGKILL');
  await runner.exited;

  await until('the app to be stopped', () => !alive(app), 10_000);
  await until('the scratch folder to be removed', () => scratchFolders(prepared).length === 0, 10_000);
  expect(existsSync(token)).toBe(false);
}, 60_000);

test('a runner killed with SIGKILL never removes the token in a data folder of the caller: it stays, with the record, and is reported', async () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const runner = Bun.spawn(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const log = join(prepared.out, 'app-first.log');
  await until('the app link', () => existsSync(log) && readFileSync(log, 'utf8').includes('<redacted>'));
  const app = appPidOf(prepared.repo) as number;
  stray(app);
  const token = join(prepared.root, 'data', 'session-token');
  expect(existsSync(token)).toBe(true);
  // Long enough for the runner and its watchdog to have seen the token several times.
  await Bun.sleep(1000);

  runner.kill('SIGKILL');
  await runner.exited;
  await until('the app to be stopped', () => !alive(app), 10_000);
  await Bun.sleep(1500);
  // The data folder is the caller's, not the run's: nothing proves the token there is this run's.
  expect(existsSync(token)).toBe(true);
  expect(scratchFolders(prepared).length).toBe(1);

  const later = [...prepared.command.slice(0, 3), join(prepared.root, 'home2'), join(prepared.root, 'data2'), join(prepared.root, 'out2')];
  const sweep = Bun.spawnSync(later, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const output = sweep.stdout.toString() + sweep.stderr.toString();
  expect(existsSync(token)).toBe(true);
  expect(output).toMatch(/NOT CLEANED: token left in .*data\/session-token because it is not proven/);
  expect(scratchFolders(prepared).length).toBeGreaterThanOrEqual(1);
}, 120_000);

const randomId = () => crypto.randomUUID().replaceAll('-', '');

/**
 * A stand-in for an app a dead runner started: a process whose command line carries the run id
 * the way the real app's does (`--env-file=.../run.<id>.env src/cli.ts start`). Without an id it
 * is a decoy that only has the same `src/cli.ts start` text. `script` replaces what it does.
 */
function standIn(prepared: ReturnType<typeof prepare>, id: string | null, script = 'setTimeout(() => {}, 60000)') {
  const flags: string[] = [];
  if (id !== null) {
    const file = join(prepared.root, `run.${id}.env`);
    writeFileSync(file, `LUMEN_SMOKE_RUN=${id}\n`);
    flags.push(`--env-file=${file}`);
  }
  const child = Bun.spawn([process.execPath, ...flags, '-e', script, 'src/cli.ts', 'start'], { stdout: 'ignore', stderr: 'ignore' });
  stray(child.pid);
  return child;
}

type Record = { id?: string; app?: number; appStart?: string; dataDir?: string; intent?: boolean };

/** The scratch folder of a dead runner, as the real runner leaves it. */
function leftBehind(prepared: ReturnType<typeof prepare>, name: string, record: Record) {
  const dead = Bun.spawnSync(['true']).pid;
  const folder = join(prepared.root, `lumen-smoke-scratch.${name}`);
  mkdirSync(folder, { mode: 0o700 });
  writeFileSync(join(folder, 'owner'), `${dead}\n`);
  if (record.id) writeFileSync(join(folder, 'run-id'), `${record.id}\n`);
  if (record.intent !== false) writeFileSync(join(folder, 'app.intent'), `${record.id ?? ''}\n`);
  if (record.app) writeFileSync(join(folder, 'app.pid'), `${record.app}\n`);
  if (record.appStart) writeFileSync(join(folder, 'app.start'), `${record.appStart}\n`);
  if (record.dataDir) writeFileSync(join(folder, 'data-dir'), `${record.dataDir}\n`);
  return { folder, dead };
}

/** The start time of a process in the form the smoke records. */
const startOf = (pid: number) =>
  Bun.spawnSync(['ps', '-ww', '-o', 'lstart=', '-p', String(pid)]).stdout.toString().trim().split(/\s+/).join(' ');

function dataWithToken(prepared: ReturnType<typeof prepare>, name: string, token: string) {
  const dir = join(prepared.root, name);
  mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(dir, 'session-token'), token, { mode: 0o600 });
  return dir;
}

/** Another instance's token arriving atomically: a new file renamed over the old one. */
function replaceAtomically(path: string, text: string) {
  const next = `${path}.next`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, path);
}

const sweepRun = (prepared: ReturnType<typeof prepare>, env: { [name: string]: string } = {}) => {
  const run = Bun.spawnSync(prepared.command, { env: { ...prepared.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  return { code: run.exitCode, output: run.stdout.toString() + run.stderr.toString() };
};
const summaryOf = (output: string) => output.slice(output.indexOf('=============== summary'));
const decoyKeys = { keys: { store: 'file', keychain: 'on', available: false, keys: [] } };

test('the sweep of a later run stops the exact app of a dead runner and removes its token, and nothing else', async () => {
  const prepared = prepare(cleanups, decoyKeys);
  const id = randomId();
  const ours = standIn(prepared, id);
  const bystander = Bun.spawn(['sleep', '60'], { stdout: 'ignore', stderr: 'ignore' });
  stray(bystander.pid);
  await Bun.sleep(300);

  // The dead run kept its data in its own scratch folder ("-"), so its token goes with the folder.
  const data = join(prepared.root, 'lumen-smoke-scratch.stale0', 'data');
  const stale = leftBehind(prepared, 'stale0', { id, app: ours.pid, appStart: startOf(ours.pid), dataDir: data });
  mkdirSync(data, { mode: 0o700 });
  writeFileSync(join(data, 'session-token'), 'old-token', { mode: 0o600 });
  const { output } = sweepRun(prepared);
  expect(output).toContain(`removed stale scratch folder ${stale.folder} (process ${stale.dead} is gone)`);
  expect(output).not.toContain('NOT CLEANED');
  await until('the recorded app to stop', () => !alive(ours.pid), 10_000);
  expect(existsSync(stale.folder)).toBe(false);
  expect(existsSync(join(data, 'session-token'))).toBe(false);
  expect(alive(bystander.pid)).toBe(true);
}, 60_000);

test('a recorded process id that now belongs to another process with the same command text is left alone', async () => {
  const prepared = prepare(cleanups, decoyKeys);
  // The decoy runs `... src/cli.ts start` too, but carries no id of the recorded run.
  const decoy = standIn(prepared, null);
  const other = standIn(prepared, randomId());
  await Bun.sleep(300);
  const data = dataWithToken(prepared, 'old-data', 'token-of-someone-else');
  const reused = leftBehind(prepared, 'reuse0', {
    id: randomId(),
    app: decoy.pid,
    appStart: startOf(other.pid),
    dataDir: data,
  });
  const { output } = sweepRun(prepared);
  expect(alive(decoy.pid)).toBe(true);
  expect(alive(other.pid)).toBe(true);
  // The token on disk is not the recorded one: it stays, its record stays, and the run says so.
  expect(existsSync(join(data, 'session-token'))).toBe(true);
  expect(existsSync(reused.folder)).toBe(true);
  expect(output).toMatch(/NOT CLEANED: token left in .*session-token because it is not proven/);
}, 60_000);

test('a process that carries the run id but not the recorded start time is not signalled, and the scratch stays', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id);
  await Bun.sleep(300);
  const data = dataWithToken(prepared, 'old-data', 'old-token');
  const left = leftBehind(prepared, 'mismatch0', {
    id,
    app: app.pid,
    appStart: 'Mon Jan  1 00:00:00 2001',
    dataDir: data,
  });
  const { output } = sweepRun(prepared);
  expect(alive(app.pid)).toBe(true);
  expect(existsSync(left.folder)).toBe(true);
  expect(existsSync(join(data, 'session-token'))).toBe(true);
  expect(output).toMatch(/NOT CLEANED: process \d+ carries the run id .* but not its recorded start time/);
}, 60_000);

test.each([
  ['neither its number nor its start time was recorded', false, false],
  ['only its number was recorded', true, false],
  ['only its start time was recorded', false, true],
])('an app that carries the run id is reported with its number and left running when %s', async (_, withNumber, withStart) => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id);
  await Bun.sleep(300);
  const left = leftBehind(prepared, 'window0', {
    id,
    ...(withNumber ? { app: app.pid } : {}),
    ...(withStart ? { appStart: startOf(app.pid) } : {}),
  });
  const { code, output } = sweepRun(prepared);
  expect(output).toContain(`NOT CLEANED: process ${app.pid} carries the run id of ${left.folder}, but its process id and start time were not both recorded`);
  expect(code).not.toBe(0);
  expect(alive(app.pid)).toBe(true);
  expect(readFileSync(join(left.folder, 'run-id'), 'utf8').trim()).toBe(id);
}, 60_000);

test('the recorded app is stopped also when another process carries the same run id, which is reported', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const other = standIn(prepared, id);
  const app = standIn(prepared, id);
  await Bun.sleep(300);
  const left = leftBehind(prepared, 'two0', { id, app: app.pid, appStart: startOf(app.pid) });
  const { output } = sweepRun(prepared);
  await until('the recorded app to stop', () => !alive(app.pid), 10_000);
  expect(alive(other.pid)).toBe(true);
  expect(output).toContain(`NOT CLEANED: process ${other.pid} carries the run id`);
  expect(existsSync(left.folder)).toBe(true);
}, 60_000);

/**
 * A runner killed in the gap: its app's process id is recorded, the start time is still being read.
 * The first `ps -p` of a run is that reading. It waits until the runner is gone, then goes on as
 * `then` says.
 */
async function killedInTheGap(prepared: ReturnType<typeof prepare>, then: string) {
  const [first, reached, go] = ['first', 'reached', 'go'].map((name) => join(prepared.root, `gap-${name}`)) as [string, string, string];
  writeFileSync(first, '');
  const env = psStub(
    prepared,
    `case " $* " in *" -p "*) if [ -e "${first}" ]; then
  rm -f "${first}"; : >"${reached}"; i=0
  while [ ! -e "${go}" ] && [ "$i" -lt 400 ]; do sleep 0.05; i=$((i + 1)); done
  ${then}
fi ;; esac`
  );
  const runner = Bun.spawn([...prepared.command.slice(0, 4), '-', prepared.out], {
    env: { ...prepared.env, ...env },
    stdout: Bun.file(join(prepared.root, 'killed-output.txt')),
    stderr: Bun.file(join(prepared.root, 'killed-output.txt')),
  });
  await until('the start time to be read', () => existsSync(reached));
  const [folder] = scratchFolders(prepared).map((name) => join(prepared.root, name)) as [string];
  const recordedPid = Number(readFileSync(join(folder, 'app.pid'), 'utf8'));
  stray(recordedPid);
  runner.kill('SIGKILL');
  await runner.exited;
  // Long enough for the watchdog to see that the runner is gone, and to find no whole record.
  await Bun.sleep(1500);
  expect(alive(recordedPid)).toBe(true);
  writeFileSync(go, '');
  await until('the app to run', () => appPidOf(prepared.repo) !== undefined);
  // The process that wrote the record is the app.
  expect(appPidOf(prepared.repo)).toBe(recordedPid);
  const statePath = join(prepared.repo, 'state.json');
  writeFileSync(statePath, JSON.stringify({ ...JSON.parse(readFileSync(statePath, 'utf8')), start: 'serve' }));
  const later = [...prepared.command.slice(0, 3), join(prepared.root, 'home2'), join(prepared.root, 'data2'), join(prepared.root, 'out2')];
  const sweep = Bun.spawnSync(later, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  return { app: recordedPid, folder, output: sweep.stdout.toString() + sweep.stderr.toString() };
}

test('an app whose runner was killed in the gap, and whose start time was never read, is reported and left running', async () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const { app, folder, output } = await killedInTheGap(prepared, 'exit 1');
  expect(output).toContain(`NOT CLEANED: process ${app} carries the run id of ${folder}`);
  expect(alive(app)).toBe(true);
  expect(existsSync(folder)).toBe(true);
}, 120_000);

test('an app whose runner was killed in the gap still finishes its record, and the next run stops it', async () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const { app, folder, output } = await killedInTheGap(prepared, ':');
  expect(output).toContain(`removed stale scratch folder ${folder}`);
  expect(alive(app)).toBe(false);
}, 120_000);

test('with ps denied nothing is signalled or removed, and every leftover is reported as NOT CLEANED', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id);
  await Bun.sleep(300);
  const data = dataWithToken(prepared, 'old-data', 'old-token');
  const left = leftBehind(prepared, 'denied0', {
    id,
    app: app.pid,
    appStart: startOf(app.pid),
    dataDir: data,
  });
  // A ps that exits 126, as a sandbox that denies /bin/ps does, ahead of the real one.
  const bin = join(prepared.root, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'bun'));
  writeFileSync(join(bin, 'ps'), '#!/bin/sh\nexit 126\n');
  chmodSync(join(bin, 'ps'), 0o755);
  const { code, output } = sweepRun(prepared, { PATH: `${bin}:/usr/bin:/bin` });

  expect(alive(app.pid)).toBe(true);
  expect(existsSync(left.folder)).toBe(true);
  expect(existsSync(join(data, 'session-token'))).toBe(true);
  expect(output).toMatch(/NOT CLEANED: the process table cannot be read/);
  expect(summaryOf(output)).toMatch(/NOT CLEANED \(1\): the process table cannot be read/);
  expect(summaryOf(output)).toMatch(/result: (FAIL|INCOMPLETE)/);
  expect(code).not.toBe(0);
  expect(code).not.toBe(126);
}, 120_000);

test('a token that another instance replaced is never removed: the killed runner leaves it, and the record stays to report it', async () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const runner = Bun.spawn(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const log = join(prepared.out, 'app-first.log');
  await until('the app link', () => existsSync(log) && readFileSync(log, 'utf8').includes('<redacted>'));
  const app = appPidOf(prepared.repo) as number;
  stray(app);
  const token = join(prepared.root, 'data', 'session-token');
  // Long enough for the runner and its watchdog to have seen the app's own token.
  await Bun.sleep(1000);
  replaceAtomically(token, 'token-of-another-instance');

  runner.kill('SIGKILL');
  await runner.exited;
  await until('the app to be stopped', () => !alive(app), 10_000);
  await Bun.sleep(1500);
  // The watchdog stopped the app and left the replaced token, and kept the record for the sweep.
  expect(readFileSync(token, 'utf8')).toBe('token-of-another-instance');
  expect(scratchFolders(prepared).length).toBe(1);

  // A later run, against an app that serves, with folders of its own (the first run's data folder
  // still holds the token).
  const statePath = join(prepared.repo, 'state.json');
  writeFileSync(statePath, JSON.stringify({ ...JSON.parse(readFileSync(statePath, 'utf8')), start: 'serve' }));
  const later = [...prepared.command.slice(0, 3), join(prepared.root, 'home2'), join(prepared.root, 'data2'), join(prepared.root, 'out2')];
  const sweep = Bun.spawnSync(later, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const output = sweep.stdout.toString() + sweep.stderr.toString();
  expect(readFileSync(token, 'utf8')).toBe('token-of-another-instance');
  expect(output).toMatch(/NOT CLEANED: token left in .*data\/session-token because it is not proven/);
  expect(summaryOf(output)).toMatch(/NOT CLEANED \(1\)/);
  expect(output).not.toContain('token-of-another-instance');
  // Still unresolved, so still there for the next run to report.
  expect(scratchFolders(prepared).length).toBeGreaterThanOrEqual(1);
}, 120_000);

test('a token replaced while the app is stopped is not removed', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const data = dataWithToken(prepared, 'old-data', 'the-apps-token');
  const tokenPath = join(data, 'session-token');
  // The stand-in's last act, when it is told to stop, is another instance's token arriving.
  const app = standIn(
    prepared,
    id,
    `const fs = require('fs'); process.on('SIGTERM', () => { fs.writeFileSync(${JSON.stringify(`${tokenPath}.next`)}, 'late-replacement'); fs.renameSync(${JSON.stringify(`${tokenPath}.next`)}, ${JSON.stringify(tokenPath)}); process.exit(0); }); setTimeout(() => {}, 60000)`
  );
  await Bun.sleep(400);
  const left = leftBehind(prepared, 'late0', { id, app: app.pid, appStart: startOf(app.pid), dataDir: data });
  const { output } = sweepRun(prepared);
  await until('the app to stop', () => !alive(app.pid), 10_000);
  expect(readFileSync(tokenPath, 'utf8')).toBe('late-replacement');
  expect(existsSync(left.folder)).toBe(true);
  expect(output).toMatch(/NOT CLEANED: token left in/);
}, 60_000);

/** A folder first on PATH with bun and a ps whose behaviour the test chooses; the real ps is /bin/ps. */
function psStub(prepared: ReturnType<typeof prepare>, body: string) {
  const bin = join(prepared.root, 'bin');
  mkdirSync(bin, { recursive: true });
  if (!existsSync(join(bin, 'bun'))) symlinkSync(process.execPath, join(bin, 'bun'));
  writeFileSync(join(bin, 'ps'), `#!/bin/sh\n${body}\nexec /bin/ps "$@"\n`);
  chmodSync(join(bin, 'ps'), 0o755);
  return { PATH: `${bin}:/usr/bin:/bin` };
}
const ignoresTerm = "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000)";

test('a ps that cannot look the process up again keeps the record and signals nothing', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id);
  await Bun.sleep(300);
  const data = dataWithToken(prepared, 'old-data', 'old-token');
  const left = leftBehind(prepared, 'lookup0', { id, app: app.pid, appStart: startOf(app.pid), dataDir: data });
  // The process table is readable; looking one process up (ps -p) fails with no output.
  const env = psStub(prepared, 'case " $* " in *" -p "*) exit 1 ;; esac');
  const { output } = sweepRun(prepared, env);
  expect(alive(app.pid)).toBe(true);
  expect(existsSync(left.folder)).toBe(true);
  expect(existsSync(join(data, 'session-token'))).toBe(true);
  expect(output).toMatch(/NOT CLEANED: the identity of process \d+ .* could not be established, so it was not signalled/);
}, 60_000);

test('a lookup that fails after the TERM, before the KILL, does not read as gone and sends no KILL', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id, ignoresTerm);
  await Bun.sleep(300);
  const data = dataWithToken(prepared, 'old-data', 'old-token');
  const left = leftBehind(prepared, 'late-lookup0', { id, app: app.pid, appStart: startOf(app.pid), dataDir: data });
  // The first lookup (before the TERM) answers; every later one fails.
  const counter = join(prepared.root, 'lookups');
  const env = psStub(prepared, `case " $* " in *" -p "*) if [ -e "${counter}" ]; then exit 1; fi; : >"${counter}" ;; esac`);
  const { output } = sweepRun(prepared, env);
  expect(alive(app.pid)).toBe(true);
  expect(existsSync(left.folder)).toBe(true);
  expect(output).toMatch(/NOT CLEANED: the identity of process \d+ .* could not be established/);
}, 60_000);

test('a lookup that fails after the KILL is not read as the process being gone', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id, ignoresTerm);
  await Bun.sleep(300);
  const data = dataWithToken(prepared, 'old-data', 'old-token');
  const left = leftBehind(prepared, 'late-lookup1', { id, app: app.pid, appStart: startOf(app.pid), dataDir: data });
  // The lookups before the TERM and before the KILL answer; the one after the KILL fails. The
  // sweep runs under spawnSync, so the killed stand-in is not reaped and still passes `kill -0`.
  const counter = join(prepared.root, 'lookups');
  const env = psStub(
    prepared,
    `case " $* " in *" -p "*) n=$(cat "${counter}" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" >"${counter}"; if [ "$n" -gt 2 ]; then exit 1; fi ;; esac`
  );
  const { output } = sweepRun(prepared, env);
  expect(existsSync(counter) && Number(readFileSync(counter, 'utf8'))).toBeGreaterThanOrEqual(3);
  expect(output).toMatch(/NOT CLEANED: the identity of process \d+ .* could not be established/);
  expect(existsSync(left.folder)).toBe(true);
  expect(existsSync(join(data, 'session-token'))).toBe(true);
}, 60_000);

test('a process that took over the id after the first snapshot receives no signal', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const app = standIn(prepared, id);
  await Bun.sleep(300);
  const left = leftBehind(prepared, 'takeover0', { id, app: app.pid, appStart: startOf(app.pid) });
  // The table lists the run's app; the lookup right before the signal finds a different process
  // (another start time, no run id) behind the same id.
  const env = psStub(prepared, 'case " $* " in *" -p "*) echo "Mon Jan  1 00:00:00 2001 bun src/cli.ts start"; exit 0 ;; esac');
  sweepRun(prepared, env);
  expect(alive(app.pid)).toBe(true);
  expect(existsSync(left.folder)).toBe(false);
}, 60_000);

test('only a process with the run marker and the app as arguments of their own is the run\'s app', async () => {
  const prepared = prepare(cleanups, {});
  const id = randomId();
  const file = join(prepared.root, `run.${id}.env`);
  writeFileSync(file, `LUMEN_SMOKE_RUN=${id}\n`);
  writeFileSync(`${file}x`, '');
  const spawn = (args: string[], tail: string[]) => {
    const child = Bun.spawn([process.execPath, ...args, '-e', 'setTimeout(() => {}, 60000)', ...tail], { stdout: 'ignore', stderr: 'ignore' });
    stray(child.pid);
    return child;
  };
  // Each of these contains the id and the app's words somewhere in its command line.
  const lookalikes = [
    spawn([`--env-file=${file}`], ['src/cli.ts', 'starting']),
    spawn([], [`run.${id}.env`, 'src/cli.ts', 'start']),
    spawn([`--env-file=${file}x`], ['src/cli.ts', 'start']),
    spawn([`--env-file=${file}`], ['src/cli.ts-not', 'start']),
  ];
  const real = standIn(prepared, id);
  await Bun.sleep(400);
  leftBehind(prepared, 'selector0', { id, app: real.pid, appStart: startOf(real.pid) });
  const { output } = sweepRun(prepared);
  // None of the others is even taken for a process of the run.
  expect(output).not.toContain('carries the run id');
  await until('the run\'s own app to stop', () => !alive(real.pid), 10_000);
  for (const lookalike of lookalikes) expect(alive(lookalike.pid)).toBe(true);
}, 60_000);

test('with "-" for the home and data folders, the app state lives in the scratch folder and goes with it', () => {
  const prepared = prepare(cleanups, {});
  const command = [prepared.command[0], prepared.command[1], prepared.repo, '-', '-', join(prepared.root, 'out')] as string[];
  const run = Bun.spawnSync(command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).toContain('PASS  2 start and ready');
  // Nothing was created beside the run: the folders were in the scratch folder, now removed.
  expect(readdirSync(prepared.root).filter((name) => name === 'home' || name === 'data' || name === '-')).toEqual([]);
  expect(scratchFolders(prepared)).toEqual([]);
}, 90_000);
