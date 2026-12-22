// The session token must not appear in the argument list of any process the smoke starts: other
// accounts can read argument lists. Every external tool the runner uses is wrapped here to record
// its arguments before it runs.
import { afterEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collect, prepare, scratchFolders } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const TOOLS = ['grep', 'sed', 'cat', 'cut', 'head', 'tr', 'ls', 'cmp', 'awk', 'perl', 'rm', 'cp', 'mkfifo', 'dirname', 'uname', 'date'];

test('no process the smoke starts receives a session token in its arguments', () => {
  const prepared = prepare(cleanups, {});
  const bin = join(prepared.root, 'bin');
  const log = join(prepared.root, 'argv.log');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'bun'));
  writeFileSync(log, '');
  for (const tool of TOOLS) {
    const real = Bun.which(tool, { PATH: '/usr/bin:/bin' });
    if (!real) continue;
    writeFileSync(join(bin, tool), `#!/bin/sh\nprintf '%s\\n' "${tool} $*" >>"${log}"\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, PATH: `${bin}:/usr/bin:/bin` },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const result = collect(prepared, run.exitCode, run.stdout.toString() + run.stderr.toString());
  const tokens = result.calls.flatMap((call) => (call.token ? [call.token] : []));
  const argv = readFileSync(log, 'utf8');

  // The wrappers ran, the comparisons were made, and there were tokens to leak.
  expect(tokens.length).toBeGreaterThanOrEqual(1);
  expect(argv).toContain('grep -qF');
  for (const token of tokens) expect(argv).not.toContain(token);
  // The pattern file is private and gone with the scratch folder.
  expect(argv).toMatch(/grep -qF -f \S+\/pattern -- /);
  expect(scratchFolders(prepared)).toEqual([]);
  expect(existsSync(join(prepared.root, 'bin'))).toBe(true);
}, 180_000);
