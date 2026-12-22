import { expect, test } from 'bun:test';
import { LumenError } from '../src/errors';
import { dispatch } from '../src/server/router';
import { type UpdateRunner, updateRoutes } from '../src/server/update-routes';

const current = 'a'.repeat(40);
const target = 'b'.repeat(40);
const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' });

function fixture(overrides: Partial<UpdateRunner> = {}, autoCheck = () => false) {
  const calls: string[][] = [];
  const runner: UpdateRunner = {
    isCheckout: () => true,
    git(args) {
      calls.push(args);
      if (args[0] === 'rev-parse') return ok(args[2] === 'HEAD' ? current : target);
      if (args[0] === 'fetch') return ok();
      if (args[0] === 'rev-list') return ok('2\t3');
      throw new Error('Unexpected Git call');
    },
    start() {},
    ...overrides,
  };
  let time = 1_000;
  const routes = updateRoutes(runner, { autoCheck, now: () => time, monotonic: () => time, timeoutMs: 40 });
  return {
    calls,
    setTime: (value: number) => { time = value; },
    automatic: () => dispatch(routes, new Request('http://localhost/api/update/status?auto=1')),
    status: () => dispatch(routes, new Request('http://localhost/api/update/status?ref=ignored')),
    run: (body?: unknown) => dispatch(routes, new Request('http://localhost/api/update/run', {
      method: 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })),
  };
}

test('update status shares the Git check with the CLI, coalesces and caches for ten minutes', async () => {
  const { status, calls, setTime } = fixture();
  const expected = { current, available: 3, checkedAt: 1_000 };
  expect(await Promise.all([status(), status()])).toEqual([expected, expected]);
  const commands = [
    ['rev-parse', '--verify', 'HEAD'],
    ['fetch', 'origin', 'main'],
    ['rev-parse', '--verify', 'refs/remotes/origin/main'],
    ['rev-list', '--left-right', '--count', `${current}...${target}`],
  ];
  expect(calls).toEqual(commands);
  setTime(600_999);
  expect(await status()).toEqual(expected);
  expect(calls).toEqual(commands);
  setTime(601_000);
  expect(await status()).toEqual({ ...expected, checkedAt: 601_000 });
  expect(calls).toEqual([...commands, ...commands]);
});

test('missing checkout and timed-out update checks return stable codes without retrying', async () => {
  const missing = fixture({ isCheckout: () => false });
  expect(await missing.status()).toEqual({ current: '', available: null, checkedAt: 1_000, error: 'upgrade_checkout' });
  expect(missing.calls).toEqual([]);

  let fetches = 0;
  let aborted = false;
  const slow = fixture({
    git(args, signal) {
      if (args[0] === 'rev-parse') return ok(current);
      fetches++;
      signal.addEventListener('abort', () => { aborted = true; }, { once: true });
      return new Promise(() => {});
    },
  });
  const expected = { current, available: null, checkedAt: 1_000, error: 'upgrade_timeout' };
  expect(await slow.status()).toEqual(expected);
  expect(await slow.status()).toEqual(expected);
  expect(fetches).toBe(1);
  expect(aborted).toBe(true);
});

test('update run rejects client arguments and conflicts with a pending or locked launch', async () => {
  let finish!: () => void;
  let signalStarted!: () => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const { run } = fixture({
    start: () => new Promise<void>((resolve) => {
      finish = resolve;
      signalStarted();
    }),
  });

  await expect(run({ path: '/tmp', ref: 'other' })).rejects.toThrow('invalid_request');
  const first = run();
  await started;
  await expect(run()).rejects.toMatchObject({ code: 'upgrade_busy', status: 409 });
  finish();
  expect(await first).toEqual({ started: true });

  const locked = fixture({ start() { throw new LumenError('upgrade_busy', 409); } });
  await expect(locked.run({})).rejects.toMatchObject({ code: 'upgrade_busy', status: 409 });
});

test('a stale tab cannot check for updates after opt-out, even when the cache expires', async () => {
  let enabled = true;
  const { automatic, status, calls, setTime } = fixture({}, () => enabled);
  expect(await automatic()).toMatchObject({ available: 3 });
  const before = calls.length;
  enabled = false;
  expect(await automatic()).toMatchObject({ skipped: true, available: null });
  setTime(700_000);
  expect(await automatic()).toMatchObject({ skipped: true });
  expect(calls).toHaveLength(before);
  expect(await status()).toMatchObject({ available: 3 });
  expect(calls.length).toBeGreaterThan(before);
});
