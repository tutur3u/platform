// test/smoke.sh keeps the session token out of everything it writes or prints:
// startup output reaches <out-dir> only through a line filter, the raw copy
// stays in a private scratch folder that every exit removes, including INT and
// TERM during startup, and stale scratch folders of dead runs are swept.
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collect, filesUnder, prepare, runSmoke, scratchFolders, type Prepared } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function expectTokenNowhere(prepared: Prepared, result: { output: string; token: string | null }) {
  expect(result.token).toBeTruthy();
  const token = result.token as string;
  expect(result.output).not.toContain(token);
  const files = filesUnder(prepared.out);
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    if (statSync(file.path).isFile()) expect(readFileSync(file.path, 'utf8')).not.toContain(token);
    // Nothing the run created is open to other accounts.
    expect(file.mode & 0o077).toBe(0);
  }
  expect(scratchFolders(prepared)).toEqual([]);
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('an app that prints its link and dies leaves the token in no log, and the raw copy is removed', () => {
  const result = runSmoke(cleanups, { start: 'link-then-exit' });
  // It dies within 100 ms, during readiness or the preflight; either way the run stops.
  expect(result.code).toBe(1);
  const log = readFileSync(join(result.prepared.out, 'app-first.log'), 'utf8');
  // Both the stdout and the stderr line arrived, each filtered.
  expect(log.match(/#token=<redacted>/g)).toHaveLength(2);
  expectTokenNowhere(result.prepared, result);
}, 30_000);

test('a normal run keeps the token out of every log and output file', () => {
  const result = runSmoke(cleanups, {});
  expect(result.output).toContain('PASS  2 start and ready');
  expect(readFileSync(join(result.prepared.out, 'app-first.log'), 'utf8')).toContain('#token=<redacted>');
  // Readiness asks for the page, which needs no token, and sends none.
  const pages = result.calls.filter((call) => call.request === 'GET /');
  expect(pages.length).toBeGreaterThan(0);
  expect(pages.every((call) => call.withToken === false)).toBe(true);
  expectTokenNowhere(result.prepared, result);
}, 30_000);

for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const) {
  test(`${signal} during startup stops the app and removes the raw startup output`, async () => {
    const prepared = prepare(cleanups, { start: 'hang' });
    const child = Bun.spawn(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
    const log = join(prepared.out, 'app-first.log');
    const deadline = Date.now() + 15_000;
    while (!(existsSync(log) && readFileSync(log, 'utf8').includes('<redacted>'))) {
      if (Date.now() > deadline) throw new Error('the link never reached the log');
      await Bun.sleep(50);
    }
    // The raw copy is private while the run is in startup.
    const [scratch] = scratchFolders(prepared);
    expect(scratch).toBeDefined();
    const folder = join(prepared.root, scratch as string);
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(join(folder, 'app-first.raw')).mode & 0o777).toBe(0o600);
    child.kill(signal);
    expect(await child.exited).toBe(code);
    // The run ends by its own exit with that status, through its trap, not killed by the signal.
    expect(child.signalCode).toBeNull();
    const output = (await new Response(child.stdout).text()) + (await new Response(child.stderr).text());
    const result = collect(prepared, code, output);
    expect(readFileSync(log, 'utf8')).toContain('#token=<redacted>');
    expectTokenNowhere(prepared, result);
    const app = result.runs.find((run) => run.argv?.[0] === 'start');
    expect(app?.pid).toBeDefined();
    expect(alive(app?.pid as number)).toBe(false);
    // The exit cleanup removed the scratch folder, and with it the raw startup output that holds
    // the token in its link.
    expect(scratchFolders(prepared)).toEqual([]);
    expect(existsSync(join(folder, 'app-first.raw'))).toBe(false);
  }, 30_000);
}

test('the log in the output folder never holds the token, not even for a moment', async () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const child = Bun.spawn(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const log = join(prepared.out, 'app-first.log');
  const tokenFile = join(prepared.root, 'data', 'session-token');
  const deadline = Date.now() + 15_000;
  let seen = false;
  let filtered = false;
  // The token file is written before the link is printed, so it is known first.
  while (!filtered && Date.now() < deadline) {
    const token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8') : '';
    const text = existsSync(log) ? readFileSync(log, 'utf8') : '';
    if (token && text.includes(token)) seen = true;
    filtered = text.includes('<redacted>');
    await Bun.sleep(1);
  }
  child.kill('SIGTERM');
  await child.exited;
  expect(filtered).toBe(true);
  expect(seen).toBe(false);
}, 30_000);

test('a run removes scratch folders of earlier runs whose process is gone, and only those', () => {
  const finished = Bun.spawnSync(['true']);
  const prepared = prepare(cleanups, { keys: { store: 'file', keychain: 'on', available: false, keys: [] } });
  const make = (name: string, owner?: string) => {
    const folder = join(prepared.root, name);
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, 'app-first.raw'), 'old startup output');
    if (owner !== undefined) writeFileSync(join(folder, 'owner'), `${owner}\n`);
    return folder;
  };
  const dead = make('lumen-smoke-scratch.dead00', String(finished.pid));
  const live = make('lumen-smoke-scratch.live00', String(process.pid));
  const unknown = make('lumen-smoke-scratch.noown0');
  const elsewhere = join(prepared.root, 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'owner'), String(finished.pid));
  symlinkSync(elsewhere, join(prepared.root, 'lumen-smoke-scratch.link00'));

  const run = Bun.spawnSync(prepared.command, { env: prepared.env, stdout: 'pipe', stderr: 'pipe' });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(run.exitCode).toBe(1);
  expect(output).toContain(`removed stale scratch folder ${dead} (process ${finished.pid} is gone)`);
  expect(existsSync(dead)).toBe(false);
  expect(existsSync(live)).toBe(true);
  expect(existsSync(unknown)).toBe(true);
  expect(existsSync(join(elsewhere, 'owner'))).toBe(true);
  // The run's own scratch folder is gone too.
  expect(scratchFolders(prepared).sort()).toEqual([
    'lumen-smoke-scratch.link00',
    'lumen-smoke-scratch.live00',
    'lumen-smoke-scratch.noown0',
  ]);
}, 30_000);
