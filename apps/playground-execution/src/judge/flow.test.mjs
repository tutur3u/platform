import assert from 'node:assert/strict';
import test from 'node:test';
import '../worker-test-runtime.mjs';
import {
  exited,
  fakeContainer,
  objectContext,
  payload,
  settle,
} from './test-support.mjs';

const { JudgeCoordinator, JudgeSlot, StagingQueue } =
  await import('./staging-worker.ts');

/** Understands the check programs and `print(input())`. */
function honest({ source, stdin }) {
  if (source.includes('a + b') || source.includes('a - b')) {
    const [a, b] = stdin.split(' ').map(Number);
    return exited(String(source.includes('a - b') ? a - b : a + b));
  }
  return exited(stdin);
}

// The real coordinator, slots and synthetic queue; only the machine is fake.
function service({ respond = honest, env = {} } = {}) {
  const program = { respond, stuck: false };
  const slots = new Map();
  const containers = [];
  const queueContext = objectContext();
  const context = objectContext();
  const bindings = {
    ...env,
    JUDGE_SLOT: {
      getByName(name) {
        if (!slots.has(name)) {
          const container = fakeContainer((input) => program.respond(input));
          const destroy = container.destroy.bind(container);
          container.destroy = async () => {
            if (!program.stuck) await destroy();
          };
          containers.push(container);
          slots.set(
            name,
            new JudgeSlot(objectContext(container).ctx, bindings)
          );
        }
        return slots.get(name);
      },
    },
    JUDGE_STAGING_QUEUE: { getByName: () => queue },
  };
  const queue = new StagingQueue(queueContext.ctx, bindings);
  let coordinator = new JudgeCoordinator(context.ctx, bindings);
  const self = {
    program,
    queue,
    context,
    containers,
    get coordinator() {
      return coordinator;
    },
    restart() {
      coordinator = new JudgeCoordinator(context.ctx, bindings);
    },
    async tick(times = 1) {
      for (let turn = 0; turn < times; turn += 1) {
        if (context.takeAlarm() === null) return false;
        await coordinator.alarm();
        await settle();
      }
      return context.alarm() !== null;
    },
    async ready() {
      await coordinator.switchTo(true);
      await self.tick(2);
      assert.equal(coordinator.status().mode, 'ready');
      assert.equal(queue.runner().ready, true);
    },
    starts: () =>
      containers.reduce((sum, { starts }) => sum + starts.length, 0),
    read: (ids) => queue.read(ids),
  };
  return self;
}

test('it says ready only after both languages were checked in a machine', async () => {
  const judge = service();
  await judge.coordinator.switchTo(true);
  await judge.tick();
  assert.equal(judge.starts(), 1);
  assert.equal(judge.containers[0].inputs.length, 4);
  await judge.tick();
  assert.deepEqual(judge.queue.runner(), {
    ready: true,
    languages: ['python', 'javascript'],
    reason: null,
  });
  const blind = service({ respond: () => exited('42') });
  await blind.coordinator.switchTo(true);
  await blind.tick(3);
  assert.equal(blind.queue.runner().ready, false);
  assert.deepEqual(blind.queue.runner().languages, []);
});

test('a job is judged, delivered once and its machine destroyed', async () => {
  const judge = service();
  await judge.ready();
  const ids = judge.queue.enqueue([
    payload(),
    payload({ cases: [{ input: 'a', expected: 'b', visible: true }] }),
  ]);
  await judge.tick();
  const [right, wrong] = judge.read(ids);
  assert.equal(right.status, 'succeeded');
  assert.equal(right.completions, 1);
  assert.equal(right.events.length, 1);
  assert.equal(JSON.parse(right.events[0]).passed, true);
  // A wrong answer is a finished judgement, not a failed run.
  assert.equal(wrong.status, 'succeeded');
  assert.equal(JSON.parse(wrong.events[0]).results[0].reason, 'wrong_answer');
  assert.equal(judge.coordinator.status().active, 0);
  assert.ok(judge.containers.every(({ running }) => !running));
  assert.equal(judge.starts(), 3);
});

test('at most five machines run at once and the rest wait in the queue', async () => {
  const judge = service();
  await judge.ready();
  const release = Promise.withResolvers();
  judge.program.respond = async (input) => {
    await release.promise;
    return honest(input);
  };
  const ids = judge.queue.enqueue(Array(7).fill(payload()));
  await judge.tick(2);
  assert.equal(judge.containers.filter(({ running }) => running).length, 5);
  const waiting = judge.read(ids).filter(({ status }) => status === 'queued');
  assert.equal(waiting.length, 2);
  release.resolve();
  await settle();
  await judge.tick(2);
  assert.ok(judge.read(ids).every(({ status }) => status === 'succeeded'));
});

test('a lost reply repeats the delivery and never the program', async () => {
  const judge = service();
  await judge.ready();
  const before = judge.starts();
  const [id] = judge.queue.enqueue([payload()], 2);
  await judge.tick(2);
  const [run] = judge.read([id]);
  assert.equal(run.status, 'succeeded');
  assert.equal(run.completions, 1);
  assert.equal(new Set(run.events).size, 1);
  assert.equal(judge.starts() - before, 1);
  assert.equal(judge.coordinator.status().active, 0);
});

test('a lost reply to the completion alone counts as delivered', async () => {
  const judge = service();
  await judge.ready();
  const [id] = judge.queue.enqueue([payload()]);
  const deliver = judge.queue.fetch.bind(judge.queue);
  let lost = false;
  judge.queue.fetch = async (request) => {
    const completing =
      request.method === 'POST' &&
      (await request.clone().text()).includes('"completion"');
    const response = await deliver(request);
    if (completing && !lost) {
      lost = true;
      return new Response(null, { status: 503 });
    }
    return response;
  };
  await judge.tick(2);
  const [run] = judge.read([id]);
  assert.equal(lost, true);
  assert.equal(run.status, 'succeeded');
  assert.equal(run.refusals, 1, 'the repeat was answered with 404');
  assert.equal(judge.coordinator.status().active, 0);
});

test('after a restart the job is reported failed and not run again', async () => {
  const judge = service();
  await judge.ready();
  judge.program.respond = () => new Promise(() => {});
  const [id] = judge.queue.enqueue([payload()]);
  await judge.tick();
  assert.equal(judge.read([id])[0].status, 'running');
  const before = judge.starts();
  judge.restart();
  judge.program.respond = honest;
  await judge.tick(2);
  const [run] = judge.read([id]);
  assert.equal(run.status, 'failed');
  assert.deepEqual(run.events, []);
  assert.equal(judge.starts(), before);
  assert.ok(judge.containers.every(({ running }) => !running));
  assert.equal(judge.coordinator.status().active, 0);
});

test('at the daily limit jobs are taken and failed without a machine', async () => {
  const judge = service();
  await judge.ready();
  judge.coordinator.setStartsLeft(1, 'day');
  const before = judge.starts();
  const ids = judge.queue.enqueue(Array(3).fill(payload()));
  await judge.tick(4);
  assert.deepEqual(
    judge.read(ids).map(({ status }) => status),
    ['succeeded', 'failed', 'failed']
  );
  assert.equal(judge.starts() - before, 1);
  assert.equal(judge.coordinator.status().mode, 'daily_limit');
  assert.equal(judge.queue.runner().ready, false);
  assert.match(judge.queue.runner().reason, /daily limit/u);
});

test('two starts left are two machines, however many jobs arrive at once', async () => {
  for (const [period, name] of [
    ['day', 'daily'],
    ['month', 'monthly'],
  ]) {
    const judge = service();
    await judge.ready();
    judge.coordinator.setStartsLeft(2, period);
    const before = judge.starts();
    const release = Promise.withResolvers();
    judge.program.respond = async (input) => {
      await release.promise;
      return honest(input);
    };
    const ids = judge.queue.enqueue(Array(10).fill(payload()));
    // The loop runs again while the first machines are still busy.
    await Promise.all([
      judge.coordinator.alarm(),
      judge.coordinator.alarm(),
      judge.coordinator.alarm(),
    ]);
    await settle();
    assert.equal(judge.starts() - before, 2, period);
    release.resolve();
    await settle();
    await judge.tick(4);
    assert.equal(judge.starts() - before, 2, period);
    const statuses = judge.read(ids).map(({ status }) => status);
    assert.equal(statuses.filter((s) => s === 'succeeded').length, 2);
    assert.equal(statuses.filter((s) => s === 'failed').length, 8);
    assert.equal(judge.coordinator.status().mode, `${name}_limit`);
    const until = period === 'day' ? '' : ' until \\d{4}-\\d\\d-02';
    assert.match(
      judge.queue.runner().reason,
      new RegExp(
        `^The ${name} limit of machine starts is reached${until}$`,
        'u'
      )
    );
  }
});

test('from half of a limit on, Web hears how much is used', async (t) => {
  const lines = [];
  t.mock.method(console, 'error', (line) => lines.push(line));
  const judge = service();
  await judge.ready();
  judge.coordinator.setStartsLeft(501, 'day');
  judge.coordinator.setStartsLeft(3601, 'month');
  judge.queue.enqueue([payload()]);
  await judge.tick();
  const event = 'judge.starts.warning';
  assert.deepEqual(
    lines.map((line) => JSON.parse(line)),
    [
      { event, period: 'day', starts: 500, limit: 1000 },
      { event, period: 'month', starts: 3600, limit: 7200 },
    ]
  );
  judge.restart();
  await judge.tick();
  assert.equal(
    judge.queue.runner().reason,
    '500 of 1000 daily machine starts used; 3600 of 7200 monthly machine starts used'
  );
});

test('a job no machine here can judge fails without a start', async () => {
  const judge = service();
  await judge.ready();
  const before = judge.starts();
  const ids = judge.queue.enqueue([payload({ language: 'java' }), { x: 1 }]);
  await judge.tick(2);
  assert.ok(judge.read(ids).every(({ status }) => status === 'failed'));
  assert.equal(judge.starts(), before);
});

const broken = () => ({
  exitCode: 126,
  output: 'sandbox_failed: preflight\n',
  outcome: 'sandbox_failed',
  files: null,
});
const isCheck = ({ source }) => /a [+-] b/u.test(source);

/** Only the clock is replaced; timers and the loop work as elsewhere. */
function clock(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  return (ms) => t.mock.timers.tick(ms);
}

test('half a character in a job is judged, not counted as a fault', async () => {
  const judge = service();
  await judge.ready();
  const before = judge.starts();
  // The launcher cannot encode half a character.
  judge.program.respond = (input) =>
    input.source.isWellFormed() && input.stdin.isWellFormed()
      ? honest(input)
      : broken();
  const cases = [{ input: '\ud800', expected: '\ud800', visible: true }];
  const ids = judge.queue.enqueue([
    payload({ cases }),
    payload({ source: 'print(input()) # \udc00' }),
  ]);
  await judge.tick(2);
  for (const run of judge.read(ids))
    assert.equal(JSON.parse(run.events[0]).passed, true);
  assert.equal(judge.starts() - before, 2);
});

test('jobs that fault cause one more check and never end service', async (t) => {
  const pass = clock(t);
  const judge = service();
  await judge.ready();
  const before = judge.starts();
  judge.program.respond = (input) =>
    isCheck(input) ? honest(input) : broken();
  const ids = judge.queue.enqueue(Array(4).fill(payload()));
  await judge.tick(5);
  for (const run of judge.read(ids)) {
    assert.equal(run.status, 'failed', 'never a wrong answer');
    assert.deepEqual(run.events, []);
  }
  assert.equal(judge.coordinator.status().mode, 'ready');
  assert.equal(judge.starts() - before, 4, 'no second check so soon');
  pass(5 * 60_000);
  await judge.tick(3);
  assert.equal(judge.starts() - before, 5);
  pass(3_600_000);
  await judge.tick(3);
  assert.equal(judge.starts() - before, 5);
  assert.equal(judge.coordinator.status().mode, 'ready');
  assert.equal(judge.queue.runner().ready, true);
});

test('a failed check ends service and the next good one restores it', async (t) => {
  const pass = clock(t);
  const judge = service();
  await judge.ready();
  judge.program.respond = broken;
  judge.queue.enqueue([payload()]);
  await judge.tick(2);
  pass(5 * 60_000);
  await judge.tick(5);
  assert.equal(judge.coordinator.status().mode, 'unchecked');
  assert.equal(judge.queue.runner().ready, false);
  const [late] = judge.queue.enqueue([payload()]);
  await judge.tick(2);
  assert.equal(judge.read([late])[0].status, 'queued');
  judge.program.respond = honest;
  pass(60_000);
  await judge.tick(3);
  assert.equal(judge.coordinator.status().mode, 'ready');
  assert.equal(judge.read([late])[0].status, 'succeeded');
});

test('machines that will not go away give their slots back later', async (t) => {
  const pass = clock(t);
  const judge = service();
  await judge.ready();
  judge.program.stuck = true;
  const ids = judge.queue.enqueue(Array(5).fill(payload()));
  await judge.tick(30);
  assert.ok(judge.read(ids).every(({ status }) => status === 'failed'));
  assert.equal(judge.coordinator.status().mode, 'blocked');
  assert.equal(judge.coordinator.status().active, 5);
  assert.equal(judge.queue.runner().ready, false);
  judge.program.stuck = false;
  await judge.tick();
  assert.equal(judge.coordinator.status().active, 5, 'asked once a minute');
  pass(60_000);
  await judge.tick(3);
  assert.equal(judge.coordinator.status().active, 0);
  assert.equal(judge.coordinator.status().mode, 'ready');
  assert.equal(judge.queue.runner().ready, true);
});

test('a machine that never ends is reported, also while paused', async (t) => {
  const pass = clock(t);
  const judge = service();
  const reason = () => judge.queue.runner().reason;
  await judge.ready();
  // Only the first machine; later checks run in another one.
  const [machine] = judge.containers;
  const { destroy } = machine;
  machine.destroy = async () => {};
  judge.queue.enqueue([payload()]);
  await judge.tick(3);
  assert.equal(machine.running, true);
  assert.equal(reason(), null);
  pass(30 * 60_000);
  await judge.tick(2);
  assert.equal(judge.coordinator.status().mode, 'ready');
  assert.match(reason(), /^Machines still running after 30 minutes: 1$/u);
  await judge.coordinator.switchTo(false);
  // The loop's own pace: most turns fall between two slow cleanups.
  for (let turn = 0; turn < 180; turn += 1) {
    pass(20_000);
    assert.equal(await judge.tick(), true, 'it keeps asking');
  }
  assert.match(reason(), /^Paused .*; Machines still running .*: 1$/u);
  machine.destroy = destroy;
  let alive = true;
  for (let turn = 0; alive && turn < 12; turn += 1) {
    pass(60_000);
    alive = await judge.tick();
  }
  assert.equal(alive, false, 'then the loop ends');
  assert.equal(reason(), 'Paused by an operator');
  assert.ok(judge.containers.every(({ running }) => !running));
});

test('pausing stops machines, empties the queue and then the loop itself', async () => {
  const judge = service();
  await judge.ready();
  judge.program.respond = () => new Promise(() => {});
  const ids = judge.queue.enqueue(Array(6).fill(payload()));
  await judge.tick();
  const before = judge.starts();
  await judge.coordinator.switchTo(false);
  await settle();
  assert.ok(judge.containers.every(({ running }) => !running));
  let alive = true;
  for (let turn = 0; alive && turn < 12; turn += 1) alive = await judge.tick();
  assert.equal(alive, false, 'no alarm is left');
  assert.ok(judge.read(ids).every(({ status }) => status === 'failed'));
  assert.equal(judge.queue.runner().ready, false);
  assert.equal(judge.starts(), before);
  await judge.coordinator.wake();
  assert.equal(judge.context.alarm(), null, 'waking it again does nothing');
});

test('the loop survives an unreachable Web and pauses without it', async () => {
  const judge = service();
  await judge.ready();
  let calls = 0;
  judge.queue.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 503 });
  };
  assert.equal(await judge.tick(5), true);
  assert.ok(calls <= 2, `${calls} calls without a pause between them`);
  await judge.coordinator.switchTo(false);
  judge.context.db.exec('UPDATE judge_gate SET changed_at = 0');
  assert.equal(await judge.tick(), true, 'one last try to tell Web');
  assert.equal(await judge.tick(), false, 'then it ends without Web');
});

test('no log line and no stored value carries learner data', async (t) => {
  const lines = [];
  for (const level of ['info', 'warn', 'error', 'log'])
    t.mock.method(console, level, (...values) => lines.push(values.join(' ')));
  const judge = service();
  await judge.ready();
  const marked = payload({
    source: 'MARK-source',
    cases: [{ input: 'MARK-input', expected: 'MARK-expected', visible: true }],
  });
  judge.queue.enqueue([marked]);
  await judge.tick();
  judge.program.respond = () => {
    throw new Error('MARK-output');
  };
  judge.queue.enqueue([marked]);
  await judge.tick(2);
  assert.ok(lines.length > 0);
  assert.doesNotMatch(lines.join('\n'), /MARK|staging-only/u);
  for (const table of ['judge_gate', 'judge_month', 'judge_runs'])
    assert.doesNotMatch(
      JSON.stringify(judge.context.db.prepare(`SELECT * FROM ${table}`).all()),
      /MARK/u
    );
});
