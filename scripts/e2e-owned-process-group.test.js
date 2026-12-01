const assert = require('node:assert/strict');
const test = require('node:test');
const { testProcessBudget } = require('./ci/test-process-budget');
const {
  drainOwnedProcessGroup,
  signalOwnedProcess,
} = require('./e2e-owned-process-group');

const childDeadlineMs = testProcessBudget(20_000);
test('signals only the created process group including launcher descendants', () => {
  const signals = [];
  signalOwnedProcess(
    { processGroup: true, child: { pid: 123 } },
    'SIGTERM',
    (...args) => signals.push(args)
  );
  assert.deepEqual(signals, [[-123, 'SIGTERM']]);
});
test('already gone groups are harmless; permission errors stay visible; ungrouped children retain behavior', () => {
  signalOwnedProcess(
    { processGroup: true, child: { pid: 123 } },
    'SIGKILL',
    () => {
      throw Object.assign(new Error(), { code: 'ESRCH' });
    }
  );
  assert.throws(
    () =>
      signalOwnedProcess(
        { processGroup: true, child: { pid: 123 } },
        'SIGKILL',
        () => {
          throw Object.assign(new Error(), { code: 'EPERM' });
        }
      ),
    { code: 'EPERM' }
  );
  const signals = [];
  signalOwnedProcess({ child: { kill: (s) => signals.push(s) } }, 'SIGTERM');
  assert.deepEqual(signals, ['SIGTERM']);
});

test(
  'created group cleanup closes a surviving descendant pipe after its launcher exits',
  {
    skip: process.platform === 'win32',
  },
  async (t) => {
    const { spawn } = require('node:child_process');
    const { once } = require('node:events');
    const child = spawn(
      process.execPath,
      [
        '-e',
        `
    const {spawn}=require('node:child_process');
    const descendant=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});process.stdout.write('ready');setInterval(()=>{},1000)"],{stdio:['ignore','inherit','inherit']});
    process.on('SIGTERM',()=>process.exit(0));
    setInterval(()=>{},1000);
  `,
      ],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const runtime = { processGroup: true, child };
    t.after(() => drainOwnedProcessGroup(runtime));
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('owned descendant cleanup deadline')),
        childDeadlineMs
      );
    });
    try {
      await Promise.race([once(child.stdout, 'data'), deadline]);
      const exit = once(child, 'exit');
      const closed = once(child.stdout, 'close');
      signalOwnedProcess(runtime, 'SIGTERM');
      await Promise.race([exit, deadline]);
      signalOwnedProcess(runtime, 'SIGKILL');
      await Promise.race([closed, deadline]);
      await drainOwnedProcessGroup(runtime);
    } finally {
      clearTimeout(timer);
    }
  }
);

test('drainOwnedProcessGroup tolerates transient EPERM until ESRCH and surfaces persistent EPERM', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const calls = [];
  const transient = drainOwnedProcessGroup(
    { processGroup: true, child: { pid: 123 } },
    {
      timeoutMs: 100,
      intervalMs: 20,
      kill: (pid, sig) => {
        calls.push([pid, sig]);
        if (calls.length <= 2) {
          throw Object.assign(new Error('transient eperm'), { code: 'EPERM' });
        }
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      },
    }
  );
  t.mock.timers.tick(20);
  await transient;
  assert.deepEqual(calls, [
    [-123, 'SIGKILL'],
    [-123, 0],
    [-123, 0],
  ]);

  const persistent = drainOwnedProcessGroup(
    { processGroup: true, child: { pid: 456 } },
    {
      timeoutMs: 40,
      intervalMs: 20,
      kill: () => {
        throw Object.assign(new Error('denied'), { code: 'EPERM' });
      },
    }
  );
  const rejected = assert.rejects(persistent, { code: 'EPERM' });
  t.mock.timers.tick(20);
  t.mock.timers.tick(20);
  await rejected;
});

test('drainOwnedProcessGroup refuses leader PIDs that would target other groups', async () => {
  const calls = [];
  const kill = (pid, sig) => calls.push([pid, sig]);
  for (const pid of [0, -1, -123]) {
    await assert.rejects(
      drainOwnedProcessGroup({ processGroup: true, child: { pid } }, { kill }),
      RangeError
    );
  }
  await assert.rejects(
    drainOwnedProcessGroup(
      { processGroup: true, child: { pid: 123 } },
      { kill, timeoutMs: Number.NaN }
    ),
    RangeError
  );
  assert.deepEqual(calls, []);
});

test('owned exit wait clears its timer and reports non-exiting children', async () => {
  const { waitForOwnedExit } = require('./e2e-owned-process-group');
  assert.equal(
    await waitForOwnedExit({ exitPromise: Promise.resolve() }, 1000),
    true
  );
  assert.equal(
    await waitForOwnedExit({ exitPromise: new Promise(() => {}) }, 5),
    false
  );
});

for (const [signal, exitCode] of [
  ['SIGTERM', 143],
  ['SIGINT', 130],
])
  test(
    `runner ${signal} kills only registered detached groups and exits ${exitCode}`,
    {
      skip: process.platform === 'win32',
      timeout: childDeadlineMs,
    },
    async (t) => {
      const { spawn } = require('node:child_process');
      const { once } = require('node:events');
      const helper = require.resolve('./e2e-owned-process-group');
      const descendantCode =
        "process.stdout.write('ready\\n');setInterval(()=>{},1000)";
      const launcherCode = `const {spawn}=require('node:child_process');spawn(process.execPath,['-e',${JSON.stringify(descendantCode)}],{stdio:['ignore','inherit','inherit']});setInterval(()=>{},1000)`;
      const runnerCode = `const {spawn}=require('node:child_process');const {registerOwnedRuntime}=require(${JSON.stringify(helper)});const child=spawn(process.execPath,['-e',${JSON.stringify(launcherCode)}],{detached:true,stdio:['ignore','inherit','inherit']});registerOwnedRuntime({child,processGroup:true});setInterval(()=>{},1000)`;
      const runner = spawn(process.execPath, ['-e', runnerCode], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      t.after(() => runner.kill('SIGKILL'));
      const closed = once(runner.stdout, 'close');
      const exited = once(runner, 'exit');
      await once(runner.stdout, 'data');
      runner.kill(signal);
      assert.deepEqual(await exited, [exitCode, null]);
      await closed; // Descendant inherited pipe closes only after the group is gone.
    }
  );

test('completed runtime release restores default signal listeners without stale group IDs', () => {
  const {
    registerOwnedRuntime,
    releaseOwnedRuntime,
  } = require('./e2e-owned-process-group');
  const before = process.listenerCount('SIGTERM');
  const runtime = { child: { pid: 123 }, processGroup: true };
  registerOwnedRuntime(runtime);
  assert.equal(process.listenerCount('SIGTERM'), before + 1);
  releaseOwnedRuntime(runtime);
  assert.equal(process.listenerCount('SIGTERM'), before);
});
