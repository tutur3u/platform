// The start of the app: a scratch path the process-table checks cannot read is refused before
// anything is started, and a runner killed after its log reader started but before the app did
// leaves no reader behind once the next run has swept its scratch folder.
import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { naming, recordFrom } from './own-processes';
import { collect, prepare, scratchFolders } from './smoke-harness';
import { until } from './start-helpers';

const cleanups: (() => void)[] = [];
// The last thing made goes first, so processes end before their folder is removed.
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function run(prepared: ReturnType<typeof prepare>, env: Record<string, string> = {}) {
  const result = Bun.spawnSync(prepared.command, { env: { ...prepared.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}

test('a scratch folder path with whitespace is refused before any app is started', () => {
  const prepared = prepare(cleanups, {});
  const spaced = join(prepared.root, 'with space');
  mkdirSync(spaced);
  const { code, output } = run(prepared, { TMPDIR: spaced });

  expect(code).toBe(2);
  expect(output).toContain(`refusing: the scratch folder root ${spaced} contains whitespace`);
  expect(readdirSync(spaced)).toEqual([]);
  expect(collect(prepared, code, output).runs).toEqual([]);
});

/**
 * Runs the smoke with a perl first on PATH that, once, waits where the app's run id is drawn: after
 * the log reader started on its pipe, before the app that writes to it. There this test records what
 * runs and kills the runner.
 */
async function killBeforeTheApp(prepared: ReturnType<typeof prepare>) {
  const bin = join(prepared.root, 'bin');
  mkdirSync(bin);
  const flag = join(prepared.root, 'kill-once');
  const reached = join(prepared.root, 'reached');
  const killedNow = join(prepared.root, 'killed');
  writeFileSync(flag, '');
  writeFileSync(
    join(bin, 'perl'),
    `#!/bin/sh
case "$*" in *urandom*)
  if [ -f "${flag}" ]; then
    rm -f "${flag}"
    : >"${reached}"
    i=0
    while [ ! -e "${killedNow}" ] && [ "$i" -lt 400 ]; do sleep 0.05; i=$((i + 1)); done
    exit 1
  fi ;;
esac
exec /usr/bin/perl "$@"
`
  );
  chmodSync(join(bin, 'perl'), 0o755);
  // The output goes to a file: a reader left on the pipe would hold a stdout pipe open for good.
  const killed = Bun.spawn(prepared.command, {
    env: { ...prepared.env, PATH: `${bin}:${prepared.env.PATH}` },
    stdout: Bun.file(join(prepared.root, 'killed-output.txt')),
    stderr: Bun.file(join(prepared.root, 'killed-output.txt')),
  });
  const own = recordFrom(killed, prepared.root);
  cleanups.push(async () => { await own.end(); });
  expect(await until(() => existsSync(reached), 20_000)).toBe(true);
  // Until its pipe opens, the reader is a copy of the runner's shell: the runner's one child that is neither
  // this perl nor the shell waiting for it.
  const rows = own.look();
  const readers = rows.filter(({ pid, parent, command }) =>
    parent === killed.pid && !command.includes('urandom') && !rows.some((row) => row.parent === pid));
  expect(readers).toHaveLength(1);
  killed.kill('SIGKILL');
  await killed.exited;
  writeFileSync(killedNow, '');
  expect(killed.signalCode).toBe('SIGKILL');
  const [folder] = scratchFolders(prepared).map((name) => join(prepared.root, name));
  expect(folder).toBeDefined();
  expect(readdirSync(folder as string).some((name) => name.endsWith('.fifo'))).toBe(true);
  return folder as string;
}

test('a runner killed before its app started leaves no log reader once the next run sweeps it', async () => {
  const prepared = prepare(cleanups, {});
  const folder = await killBeforeTheApp(prepared);
  // The reader waits on the pipe for a writer that will never come.
  expect(naming(prepared.root).length).toBeGreaterThan(0);

  const swept = run(prepared);
  expect(swept.output).toContain(`removed stale scratch folder ${folder}`);
  expect(existsSync(folder)).toBe(false);
  expect(naming(prepared.root)).toEqual([]);
}, 60_000);

test('a log reader that will not let go of its pipe keeps the scratch folder as NOT CLEANED', async () => {
  const prepared = prepare(cleanups, {});
  const folder = await killBeforeTheApp(prepared);
  const fifo = join(folder, readdirSync(folder).find((name) => name.endsWith('.fifo')) as string);
  // Opened for reading and writing, the pipe never reaches its end, so this reader never finishes.
  const holder = Bun.spawn(['/usr/bin/perl', '-e', 'open(my $f, "+<", $ARGV[0]) or die; sleep 60', fifo], { stdout: 'ignore', stderr: 'ignore' });
  cleanups.push(() => holder.kill('SIGKILL'));
  await Bun.sleep(300);

  const kept = run(prepared);
  expect(kept.output).toContain(`NOT CLEANED: a log reader of the run in ${folder} still has its pipe open`);
  expect(existsSync(folder)).toBe(true);

  holder.kill('SIGKILL');
  await holder.exited;
  const swept = run(prepared);
  expect(swept.output).toContain(`removed stale scratch folder ${folder}`);
  expect(existsSync(folder)).toBe(false);
}, 60_000);
