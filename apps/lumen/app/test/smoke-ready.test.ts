// The smoke waits for the app's page for a bounded time measured on the clock, not for a
// count of tries: one try can itself block for its whole fetch timeout, so a count would
// let a page that never answers hold the run for many times the stated wait.
import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepare } from './smoke-harness';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

test('an app whose page never answers fails its start within the readiness time', () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const started = performance.now();
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, SMOKE_READY_MS: '3000' },
    stdout: 'pipe',
    stderr: 'pipe',
    // Far past the readiness time plus one fetch; a run still waiting then is stopped.
    timeout: 40_000,
  });
  const seconds = (performance.now() - started) / 1000;
  const output = run.stdout.toString() + run.stderr.toString();

  expect(output).toContain('GET / not ready after 3 s');
  // It ended on its own, not by the timeout above.
  expect(run.exitCode).not.toBeNull();
  expect(seconds).toBeLessThan(30);
}, 60_000);

test('a readiness time with a leading zero is read as a decimal number, not as octal', () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, SMOKE_READY_MS: '08' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 40_000,
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).not.toMatch(/value too great|arithmetic|syntax error/);
  expect(output).toContain('GET / not ready after 0 s');
}, 60_000);

test('a readiness time too large for the arithmetic is capped, not wrapped into the past', () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const started = performance.now();
  // 2^63: wrapped, it is a negative time, and the wait would end at once.
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, SMOKE_READY_MS: '9223372036854775808' },
    stdout: 'pipe',
    stderr: 'pipe',
    // The capped wait is an hour; the run is stopped long before that.
    timeout: 6_000,
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).not.toContain('not ready after');
  expect(output).not.toMatch(/value too great|arithmetic|syntax error/);
  expect((performance.now() - started) / 1000).toBeGreaterThan(5);
}, 60_000);

test('a readiness time with leading zeros is that many milliseconds, not the cap', () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, SMOKE_READY_MS: '00000001' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 40_000,
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).toContain('GET / not ready after 0 s');
}, 60_000);

test('a readiness time of only zeros is no wait, not an error: the page is asked once', () => {
  // A page that fails at once, so any wait at all would show as more requests.
  const prepared = prepare(cleanups, { start: 'unavailable' });
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, SMOKE_READY_MS: '000' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 40_000,
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).not.toMatch(/value too great|arithmetic|syntax error|operand expected/);
  expect(output).toContain('GET / not ready after 0 s');
  const requests = readFileSync(join(prepared.repo, 'calls.log'), 'utf8')
    .split('\n')
    .filter((line) => line.includes('"request":"GET /"'));
  expect(requests.length).toBe(1);
}, 60_000);

test('a seven-digit readiness time above an hour is capped at an hour', () => {
  const prepared = prepare(cleanups, { start: 'hang' });
  // A clock that moves twenty minutes on every reading, so the capped hour passes in a few tries.
  const bin = join(prepared.root, 'fast-clock');
  mkdirSync(bin);
  const perl = Bun.which('perl') as string;
  const count = join(bin, 'readings');
  writeFileSync(
    join(bin, 'perl'),
    `#!/bin/sh
if [ "$1" = -MTime::HiRes=time ]; then
  n=$(cat "${count}" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" >"${count}"
  exec "${perl}" -MTime::HiRes=time -e "printf \\"%d\\\\n\\", time * 1000 + $n * 1200000"
fi
exec "${perl}" "$@"
`,
    { mode: 0o755 }
  );
  const run = Bun.spawnSync(prepared.command, {
    env: { ...prepared.env, PATH: `${bin}:${prepared.env.PATH}`, SMOKE_READY_MS: '9999999' },
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 40_000,
  });
  const output = run.stdout.toString() + run.stderr.toString();
  expect(output).toContain('GET / not ready after 3600 s');
}, 60_000);
