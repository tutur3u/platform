import assert from 'node:assert/strict';
import test from 'node:test';

import './worker-test-runtime.mjs';

const { PlaygroundSlot } = await import('./slot.ts');
const { fixtureTicket } = await import('./fixture-source.ts');

const PROJECT = '7d0f9e5c-3f4b-4c1e-9a55-0f1d2e3c4b5a';
const OWNER = '1b2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b';
const MEETING = '2c3d4e5f-6071-4829-9bac-1d2e3f4a5b6c';
const files = [{ path: 'main.py', content: 'print("hi")\n' }];
const job = {
  projectId: PROJECT,
  revision: 3,
  language: 'python',
  operation: 'run',
  files,
  command: 'python3 main.py',
};

function storageFixture() {
  const values = new Map();
  const counts = { put: 0, delete: 0, setAlarm: 0, deleteAlarm: 0 };
  let alarm = null;
  const writer = {
    async put(key, value) {
      counts.put += 1;
      values.set(key, structuredClone(value));
    },
    async delete(keys) {
      counts.delete += 1;
      for (const key of [keys].flat()) values.delete(key);
    },
    async setAlarm(at) {
      counts.setAlarm += 1;
      alarm = at;
    },
    async deleteAlarm() {
      counts.deleteAlarm += 1;
      alarm = null;
    },
  };
  return {
    values,
    counts,
    alarm: () => alarm,
    storage: {
      ...writer,
      async get(key) {
        return values.has(key) ? structuredClone(values.get(key)) : undefined;
      },
      async transaction(callback) {
        return callback(writer);
      },
    },
  };
}

function containerFixture(overrides = {}) {
  const calls = { start: 0, exec: 0, destroy: 0 };
  const container = {
    running: false,
    images: { toolchain: 'fixture-digest' },
    start(options) {
      calls.start += 1;
      assert.equal(options.enableInternet, false);
      this.running = true;
    },
    async setInactivityTimeout() {},
    async exec(_args, options) {
      calls.exec += 1;
      const guest = await new Response(options.stdin).json();
      return {
        stdout: new Blob([
          JSON.stringify({
            exitCode: 0,
            output: 'hi\n',
            outcome: 'exited',
            files: guest.files,
            ...overrides,
          }),
        ]).stream(),
        exitCode: Promise.resolve(0),
      };
    },
    async destroy() {
      calls.destroy += 1;
      this.running = false;
    },
  };
  return { container, calls };
}

function coordinatorFixture({ execute = true } = {}) {
  const calls = { claimStart: 0, mayExecute: 0, complete: [] };
  return {
    calls,
    stub: {
      async claimStart() {
        calls.claimStart += 1;
        return true;
      },
      async mayExecute() {
        calls.mayExecute += 1;
        return execute;
      },
      async complete(claim, state, result) {
        calls.complete.push({ runId: claim.run_id, state, result });
      },
    },
  };
}

function setup(t, options = {}) {
  const store = options.store ?? storageFixture();
  const guest = options.guest ?? containerFixture();
  const coordinator = coordinatorFixture(options);
  const fetches = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    fetches.push(new URL(url).pathname);
    if (options.fetch) return options.fetch(url, init);
    return Response.json(job);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const env = {
    PLAYGROUND_INGRESS_SECRET: 'x'.repeat(40),
    PLAYGROUND_SOURCE_ORIGIN: 'https://web.example',
    PLAYGROUND_COORDINATOR: { getByName: () => coordinator.stub },
  };
  const ctx = {
    storage: store.storage,
    container: guest.container,
    blockConcurrencyWhile: (callback) => callback(),
  };
  return {
    store,
    guest,
    coordinator,
    fetches,
    ctx,
    env,
    slot: () => new PlaygroundSlot(ctx, env),
  };
}

const claim = (runId = 'run-1') => ({
  run_id: runId,
  generation: 1,
  slot: 0,
  deadline: Date.now() + 50_000,
});
const identity = { ownerId: OWNER, projectId: PROJECT, meetingId: MEETING };
const tickets = ['s'.repeat(64), 'e'.repeat(64)];

// Keep first: the cold-isolate flag is module state, set by the first guest.
async function guestLogs(t, runId, options) {
  const fx = setup(t, options);
  const lines = [];
  const original = console.info;
  console.info = (line) => lines.push(JSON.parse(line));
  t.after(() => {
    console.info = original;
  });
  const slot = fx.slot();
  await slot.assign(claim(runId), identity, 3, ...tickets, 'private stdin');
  await slot.alarm();
  console.info = original;
  return lines;
}

test('a Run logs its guest timing and whether the isolate was cold', async (t) => {
  const guest = containerFixture();
  delete guest.container.images.toolchain;
  const [unavailable] = await guestLogs(t, 'run-unavailable', { guest });
  assert.equal(guest.calls.start, 0);
  assert.equal(unavailable.outcome, 'error');
  assert.equal(unavailable.firstInIsolate, false);

  // This is the first guest this isolate starts.
  const [first] = await guestLogs(t, 'run-first');
  assert.deepEqual(Object.keys(first).sort(), [
    'event',
    'exported',
    'firstInIsolate',
    'guestMs',
    'outcome',
    'runId',
    'slot',
  ]);
  assert.equal(first.event, 'playground.run.guest');
  assert.equal(first.runId, 'run-first');
  assert.equal(first.slot, 0);
  assert.equal(first.outcome, 'exited');
  assert.equal(first.firstInIsolate, true);
  assert.equal(first.exported, true);
  assert.equal(Number.isInteger(first.guestMs) && first.guestMs >= 0, true);
  // Nothing from the project, command, input or output is logged.
  assert.equal(JSON.stringify(first).includes('private stdin'), false);

  const [later] = await guestLogs(t, 'run-later');
  assert.equal(later.firstInIsolate, false);
});

test('a guest that fails still logs its timing with an error outcome', async (t) => {
  const fx = setup(t);
  fx.guest.container.exec = async () => {
    throw new Error('launcher fault with private stdin');
  };
  const lines = [];
  const warnings = [];
  const original = console.info;
  const warn = console.warn;
  console.info = (line) => lines.push(JSON.parse(line));
  console.warn = (...args) => warnings.push(args.join(' '));
  t.after(() => {
    console.info = original;
    console.warn = warn;
  });
  const slot = fx.slot();
  await slot.assign(
    claim('run-fault'),
    identity,
    3,
    ...tickets,
    'private stdin'
  );
  await slot.alarm();
  assert.equal(lines.length, 1);
  assert.equal(lines[0].event, 'playground.run.guest');
  assert.equal(lines[0].runId, 'run-fault');
  assert.equal(lines[0].outcome, 'error');
  assert.equal(typeof lines[0].firstInIsolate, 'boolean');
  assert.equal(JSON.stringify(lines[0]).includes('private'), false);
  assert.equal(warnings.join('\n').includes('private'), false);
});

test('a normal Run makes one source fetch, one guest start, one command and one completion', async (t) => {
  const fx = setup(t);
  const slot = fx.slot();
  assert.equal(
    await slot.assign(claim(), identity, 3, ...tickets, 'stdin bytes'),
    true
  );
  assert.equal(fx.store.values.has('stdin'), true);
  await slot.alarm();

  assert.deepEqual(fx.fetches, [
    '/api/v1/internal/playground-execution/source',
  ]);
  assert.deepEqual(fx.guest.calls, { start: 1, exec: 1, destroy: 1 });
  assert.equal(fx.coordinator.calls.claimStart, 1);
  assert.equal(fx.coordinator.calls.mayExecute, 2);
  assert.deepEqual(
    fx.coordinator.calls.complete.map(({ state }) => state),
    ['succeeded']
  );
  assert.equal(fx.coordinator.calls.complete[0].result.output, 'hi\n');
  assert.equal(fx.coordinator.calls.complete[0].result.sandboxFailed, false);
  // The journal, sealed input and deadline alarm are all cleared.
  assert.equal(fx.store.values.size, 0);
  assert.equal(fx.store.alarm(), null);
  // assign (2 puts + alarm), phase write, stdin delete, final clear.
  assert.deepEqual(fx.store.counts, {
    put: 3,
    delete: 2,
    setAlarm: 1,
    deleteAlarm: 1,
  });

  // A duplicate alarm after completion does no work.
  await slot.alarm();
  assert.equal(fx.fetches.length, 1);
  assert.deepEqual(fx.guest.calls, { start: 1, exec: 1, destroy: 1 });
  assert.equal(fx.coordinator.calls.complete.length, 1);
});

test('a successful Run without an export completes without Drive writeback', async (t) => {
  const fx = setup(t, {
    guest: containerFixture({ output: 'hi', files: null }),
  });
  const lines = [];
  const original = console.info;
  console.info = (line) => lines.push(JSON.parse(line));
  t.after(() => {
    console.info = original;
  });
  const slot = fx.slot();
  await slot.assign(claim(), identity, 3, ...tickets, undefined);
  await slot.alarm();
  console.info = original;
  assert.equal(
    lines.find((line) => line.event === 'playground.run.guest')?.exported,
    false
  );

  assert.deepEqual(fx.fetches, [
    '/api/v1/internal/playground-execution/source',
  ]);
  assert.deepEqual(fx.coordinator.calls.complete, [
    {
      runId: 'run-1',
      state: 'succeeded',
      result: {
        exitCode: 0,
        output: 'hi',
        savedRevision: undefined,
        sandboxFailed: false,
      },
    },
  ]);
});

test('a restart after the start intent fails the Run without replaying it', async (t) => {
  const fx = setup(t);
  await fx.slot().assign(claim(), identity, 3, ...tickets, undefined);
  // The previous instance journaled the start and then faulted.
  const assignment = fx.store.values.get('assignment');
  fx.store.values.set('assignment', { ...assignment, phase: 'starting' });
  fx.guest.container.running = true;

  const restarted = fx.slot();
  await restarted.alarm();
  assert.deepEqual(fx.fetches, []);
  assert.deepEqual(fx.guest.calls, { start: 0, exec: 0, destroy: 1 });
  assert.equal(fx.coordinator.calls.claimStart, 0);
  assert.deepEqual(
    fx.coordinator.calls.complete.map(({ state }) => state),
    ['failed']
  );
  assert.equal(fx.store.values.size, 0);

  // Duplicate and later alarms reconcile nothing further.
  await restarted.alarm();
  await fx.slot().alarm();
  assert.equal(fx.coordinator.calls.complete.length, 1);
  assert.equal(fx.guest.calls.start, 0);
});

test('an unconfirmed teardown keeps the slot occupied and reports nothing', async (t) => {
  const guest = containerFixture();
  guest.container.destroy = async () => {
    guest.calls.destroy += 1;
  };
  const fx = setup(t, { guest });
  await fx.slot().assign(claim(), identity, 3, ...tickets, undefined);
  const assignment = fx.store.values.get('assignment');
  fx.store.values.set('assignment', { ...assignment, phase: 'starting' });
  guest.container.running = true;

  await fx.slot().alarm();
  assert.equal(fx.coordinator.calls.complete.length, 0);
  assert.equal(fx.store.values.has('assignment'), true);
  // A different Run cannot take the occupied slot.
  assert.equal(
    await fx.slot().assign(claim('run-2'), identity, 3, ...tickets, undefined),
    false
  );
});

test('a Stop during the source fetch cancels before any guest starts', async (t) => {
  const fx = setup(t, {
    fetch: (_url, init) =>
      new Promise((_, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(new Error('aborted'))
        );
      }),
  });
  const slot = fx.slot();
  await slot.assign(claim(), identity, 3, ...tickets, undefined);
  const running = slot.alarm();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await slot.stop(claim()), true);
  await running;

  assert.deepEqual(fx.guest.calls, { start: 0, exec: 0, destroy: 0 });
  assert.deepEqual(
    fx.coordinator.calls.complete.map(({ state }) => state),
    ['cancelled']
  );
  assert.equal(fx.store.values.size, 0);
});

test('a durable pause after the source fetch fences the guest start', async (t) => {
  const fx = setup(t, { execute: false });
  await fx.slot().assign(claim(), identity, 3, ...tickets, undefined);
  await fx.slot().alarm();
  assert.equal(fx.fetches.length, 1);
  assert.deepEqual(fx.guest.calls, { start: 0, exec: 0, destroy: 0 });
  assert.deepEqual(
    fx.coordinator.calls.complete.map(({ state }) => state),
    ['failed']
  );
});

test('assignment is idempotent per Run and refuses expired or overlapping work', async (t) => {
  const fx = setup(t);
  const slot = fx.slot();
  assert.equal(
    await slot.assign(claim(), identity, 3, ...tickets, undefined),
    true
  );
  const puts = fx.store.counts.put;
  assert.equal(
    await slot.assign(claim(), identity, 3, ...tickets, undefined),
    true
  );
  assert.equal(fx.store.counts.put, puts);
  assert.equal(
    await slot.assign(claim('run-2'), identity, 3, ...tickets, undefined),
    false
  );

  const fresh = setup(t);
  const expired = { ...claim(), deadline: Date.now() - 1 };
  assert.equal(
    await fresh.slot().assign(expired, identity, 3, ...tickets, undefined),
    false
  );
  assert.equal(fresh.store.values.size, 0);
});

test('a launcher that cannot build its sandbox reports a service failure', async (t) => {
  const guest = containerFixture();
  guest.container.exec = async () => {
    guest.calls.exec += 1;
    return {
      stdout: new Blob([
        JSON.stringify({
          exitCode: 126,
          output: '',
          outcome: 'sandbox_failed',
          files: null,
        }),
      ]).stream(),
      exitCode: Promise.resolve(0),
    };
  };
  const fx = setup(t, { guest });
  await fx.slot().assign(claim(), identity, 3, ...tickets, undefined);
  await fx.slot().alarm();
  assert.deepEqual(fx.guest.calls, { start: 1, exec: 1, destroy: 1 });
  assert.equal(fx.fetches.length, 1);
  const [completion] = fx.coordinator.calls.complete;
  assert.equal(completion.state, 'failed');
  assert.equal(completion.result.sandboxFailed, true);
  assert.equal(completion.result.exitCode, 126);
});

test('staging serves a signed fixture template without fetching source or saving', async (t) => {
  const fx = setup(t);
  fx.env.PLAYGROUND_QUALIFY = 'enabled';
  delete fx.env.PLAYGROUND_SOURCE_ORIGIN;
  const source = await fixtureTicket(fx.env.PLAYGROUND_INGRESS_SECRET, {
    projectId: PROJECT,
    revision: 3,
    language: 'python',
    expiresAt: Date.now() + 60_000,
  });
  const slot = fx.slot();
  assert.equal(
    await slot.assign(claim(), identity, 3, source, tickets[1]),
    true
  );
  await slot.alarm();
  assert.deepEqual(fx.fetches, []);
  assert.deepEqual(fx.guest.calls, { start: 1, exec: 1, destroy: 1 });
  assert.deepEqual(
    fx.coordinator.calls.complete.map(({ state }) => state),
    ['succeeded']
  );
});

test('without staging qualification a fixture ticket is sent to Web like any ticket', async (t) => {
  const fx = setup(t);
  const source = await fixtureTicket(fx.env.PLAYGROUND_INGRESS_SECRET, {
    projectId: PROJECT,
    revision: 3,
    language: 'python',
    expiresAt: Date.now() + 60_000,
  });
  const slot = fx.slot();
  assert.equal(
    await slot.assign(claim(), identity, 3, source, tickets[1]),
    true
  );
  await slot.alarm();
  assert.deepEqual(fx.fetches, [
    '/api/v1/internal/playground-execution/source',
  ]);
});
