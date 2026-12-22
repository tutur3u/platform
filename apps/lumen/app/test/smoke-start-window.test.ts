// The start of the app: a scratch path the process-table checks cannot read is refused before
// anything is started, and a runner killed after its log reader started but before the app did
// leaves no reader behind once the next run has swept its scratch folder.
import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collect, prepare, scratchFolders } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function run(prepared: ReturnType<typeof prepare>, env: Record<string, string> = {}) {
  const result = Bun.spawnSync(prepared.command, { env: { ...prepared.env, ...env }, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode, output: result.stdout.toString() + result.stderr.toString() };
}

/** Processes, other than this test, whose command line names the test folder. */
function leftovers(prepared: ReturnType<typeof prepare>) {
  return Bun.spawnSync(['ps', '-A', '-ww', '-o', 'pid=,command='])
    .stdout.toString()
    .split('\n')
    .filter((line) => line.includes(prepared.root) && !line.trim().startsWith(`${process.pid} `));
}

function endLeftovers(prepared: ReturnType<typeof prepare>) {
  for (const line of leftovers(prepared)) {
    try {
      process.kill(Number(line.trim().split(/\s+/)[0]), 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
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
 * Runs the smoke with a perl first on PATH that, once, kills the runner where the app's run id is
 * drawn: after the log reader started on its pipe, before the app that writes to it.
 */
async function killBeforeTheApp(prepared: ReturnType<typeof prepare>) {
  const bin = join(prepared.root, 'bin');
  mkdirSync(bin);
  const flag = join(prepared.root, 'kill-once');
  writeFileSync(flag, '');
  writeFileSync(
    join(bin, 'perl'),
    `#!/bin/sh
case "$*" in *urandom*)
  if [ -f "${flag}" ]; then
    rm -f "${flag}"
    kill -KILL "$(cat "${prepared.root}"/lumen-smoke-scratch.*/owner)"
    exit 1
  fi ;;
esac
exec /usr/bin/perl "$@"
`
  );
  chmodSync(join(bin, 'perl'), 0o755);
  cleanups.push(() => endLeftovers(prepared));
  // The output goes to a file: a reader left on the pipe would hold a stdout pipe open for good.
  const killed = Bun.spawn(prepared.command, {
    env: { ...prepared.env, PATH: `${bin}:${prepared.env.PATH}` },
    stdout: Bun.file(join(prepared.root, 'killed-output.txt')),
    stderr: Bun.file(join(prepared.root, 'killed-output.txt')),
  });
  expect(await killed.exited).not.toBe(0);
  const [folder] = scratchFolders(prepared).map((name) => join(prepared.root, name));
  expect(folder).toBeDefined();
  expect(readdirSync(folder as string).some((name) => name.endsWith('.fifo'))).toBe(true);
  return folder as string;
}

test('a runner killed before its app started leaves no log reader once the next run sweeps it', async () => {
  const prepared = prepare(cleanups, {});
  const folder = await killBeforeTheApp(prepared);
  // The reader waits on the pipe for a writer that will never come.
  expect(leftovers(prepared).length).toBeGreaterThan(0);

  const swept = run(prepared);
  expect(swept.output).toContain(`removed stale scratch folder ${folder}`);
  expect(existsSync(folder)).toBe(false);
  expect(leftovers(prepared)).toEqual([]);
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
