import assert from 'node:assert/strict';
import test from 'node:test';
import '../worker-test-runtime.mjs';
import { exited, fakeContainer } from './test-support.mjs';

const { machineAllowanceMs, MachineFault, withFreshMachine } =
  await import('./machine.ts');
const INPUT = { mode: 'judge', language: 'python', source: 'x', stdin: 'y' };
const soon = () => Date.now() + 60_000;
const never = new AbortController().signal;
const run = (container, work, deadline = soon(), signal = never) =>
  withFreshMachine(container, deadline, signal, work);

test('one closed machine serves all launches and is destroyed after', async () => {
  const container = fakeContainer(() => exited('ok'));
  const outputs = await run(container, async (launch) => [
    (await launch(INPUT)).stdout,
    (await launch(INPUT)).stdout,
  ]);
  assert.deepEqual(outputs, ['ok', 'ok']);
  assert.equal(container.starts.length, 1);
  assert.equal(container.starts[0].enableInternet, false);
  assert.equal(container.starts[0].instance, 'standard-1');
  assert.deepEqual(container.inputs, [INPUT, INPUT]);
  assert.equal(container.destroys, 1);
  assert.equal(container.running, false);
});

test('the time allowed grows with the number of launches', () => {
  assert.equal(machineAllowanceMs(2) - machineAllowanceMs(1), 18_000);
  assert.ok(machineAllowanceMs(10) < 1500_000 - 60_000);
});

test('no answer that breaks the format is read as a result', async () => {
  const good = exited('ok');
  const answers = {
    'sandbox failure': {
      exitCode: 126,
      output: 'sandbox_failed: preflight\n',
      outcome: 'sandbox_failed',
      files: null,
    },
    'unknown outcome': { ...good, outcome: 'fine' },
    'exit code out of range': { ...good, exitCode: 256 },
    'exit code as text': { ...good, exitCode: '0' },
    'missing stream': { ...good, stderr: undefined },
    'long stream': { ...good, stdout: 'x'.repeat(16 * 1024 + 1) },
    'negative time': { ...good, durationMs: -1 },
    'a bare value': 'ok',
    'too much data': { ...good, extra: 'x'.repeat(256 * 1024) },
  };
  for (const [name, answer] of Object.entries(answers)) {
    const container = fakeContainer(() => answer);
    await assert.rejects(
      run(container, (launch) => launch(INPUT)),
      name
    );
    assert.equal(container.running, false, name);
  }
});

test('a launcher that fails or stays silent ends the machine', async () => {
  const failing = fakeContainer(() => exited('ok'), { exitCode: 1 });
  await assert.rejects(
    run(failing, (launch) => launch(INPUT)),
    MachineFault
  );
  const silent = fakeContainer(() => new Promise(() => {}));
  await assert.rejects(
    run(silent, (launch) => launch(INPUT), Date.now() + 30),
    MachineFault
  );
  const stop = new AbortController();
  const stopped = fakeContainer(() => {
    setImmediate(() => stop.abort());
    return new Promise(() => {});
  });
  await assert.rejects(
    run(stopped, (launch) => launch(INPUT), soon(), stop.signal),
    MachineFault
  );
  for (const container of [failing, silent, stopped]) {
    assert.equal(container.destroys, 1);
    assert.equal(container.running, false);
  }
});

test('it never shares a machine or starts one too late', async () => {
  const dirty = fakeContainer(() => exited('ok'));
  dirty.running = true;
  await assert.rejects(
    run(dirty, async () => 1),
    MachineFault
  );
  assert.equal(dirty.starts.length, 0);
  assert.equal(dirty.destroys, 0);
  const late = fakeContainer(() => exited('ok'));
  await assert.rejects(
    run(late, async () => 1, Date.now() - 1),
    MachineFault
  );
  const aborted = AbortSignal.abort();
  await assert.rejects(
    run(late, async () => 1, soon(), aborted),
    MachineFault
  );
  assert.equal(late.starts.length, 0);
});

test('a machine that survives its teardown is a fault, not a result', async () => {
  const container = fakeContainer(() => exited('ok'), { immortal: true });
  await assert.rejects(
    run(container, (launch) => launch(INPUT)),
    MachineFault
  );
});
