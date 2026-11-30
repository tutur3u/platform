import assert from 'node:assert/strict';
import test from 'node:test';
import { satelliteWrites } from './satellite-worker-writes.mjs';

function setup({
  active = 'our-stage',
  stop,
  late,
  beforeWrite,
  duringRead,
} = {}) {
  const steps = [];
  const calls = [];
  const serving = [{ version_id: 'old', percentage: 100 }];
  const writes = satelliteWrites({
    cf: {
      deployment: async (_worker, { fresh } = {}) => {
        if (fresh) duringRead?.();
        return { id: active };
      },
      deploy: async (worker, versions, _message, onWritten) => {
        calls.push({ worker, versions });
        assert.equal(steps.at(-1).step, 'pending-write');
        onWritten('new-provider-id');
        if (late) throw new Error('provider listing did not settle');
        return { id: 'new-provider-id', versions };
      },
    },
    worker: 'tuturuuu-chat',
    app: 'chat',
    sha: 'a'.repeat(40),
    run: { id: '1', attempt: '2' },
    record: (step, detail) => steps.push({ step, ...detail }),
    receipt: { steps },
    fence: (intent) =>
      beforeWrite?.(intent, (id) => {
        active = id;
      }),
    recoveryFence: async () => {
      if (stop) throw new Error(stop);
    },
    servingOnly: () => serving,
    sameVersions: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  return { writes, steps, calls, serving };
}

test('recovery refuses a foreign deployment even when its version matches', async () => {
  const { writes, calls } = setup({ active: 'foreign-stage' });
  await assert.rejects(
    writes.restoreGuarded('unstage', 'our-stage'),
    /different writer/
  );
  assert.deepEqual(calls, []);
});

test('the exact rollback still needs its live, unstopped lease at the boundary', async () => {
  for (const stop of ['stopped', 'lease expired']) {
    const { writes, calls } = setup({ stop });
    await assert.rejects(
      writes.restoreGuarded('unstage', 'our-stage'),
      new RegExp(stop)
    );
    assert.deepEqual(calls, []);
  }
});

test('late visibility preserves the returned deployment ID without replay', async () => {
  const { writes, calls, steps, serving } = setup({ late: true });
  await assert.rejects(
    writes.writeDeployment('assign', serving, 'our-stage'),
    /listing did not settle/
  );
  assert.equal(writes.writtenId('assign'), 'new-provider-id');
  assert.equal(steps[0].step, 'pending-write');
  assert.equal(calls.length, 1);
});

test('assignment stops when admission refuses the write', async () => {
  for (const reason of ['stop activated', 'production advanced']) {
    const { writes, steps, calls, serving } = setup({
      beforeWrite: async () => {
        assert.equal(steps.at(-1).expectedId, 'our-stage');
        throw new Error(reason);
      },
    });
    await assert.rejects(
      writes.writeDeployment('assign', serving, 'our-stage'),
      new RegExp(reason)
    );
    assert.deepEqual(calls, []);
  }
});

test('a lost response stays uncertain even when the active annotation matches', async () => {
  const steps = [];
  let active = { id: 'original' };
  const writes = satelliteWrites({
    cf: {
      deployment: async () => active,
      deploy: async (_worker, _versions, message) => {
        active = { id: 'provider-assignment', message };
        throw new Error('response lost');
      },
    },
    worker: 'tuturuuu-chat',
    app: 'chat',
    sha: 'a'.repeat(40),
    run: { id: '123', attempt: '2' },
    servingOnly: () => [{ version_id: 'baseline' }],
    record: (step, detail) => steps.push({ step, ...detail }),
    receipt: { steps },
    fence: async () => {},
  });
  await assert.rejects(
    writes.writeDeployment('assign', [], 'original'),
    /response lost/
  );
  assert.equal(writes.writtenId('assign'), undefined);
  assert.match(steps[0].message, /123:2 assign$/);
});

test('assignment refuses a provider change during admission', async () => {
  const { writes, calls, serving } = setup({
    beforeWrite: async (intent, setActive) => {
      assert.equal(intent.expectedDeployment, 'our-stage');
      setActive('foreign');
    },
  });
  await assert.rejects(
    writes.writeDeployment('assign', serving, 'our-stage'),
    /deployment changed before assign/
  );
  assert.deepEqual(calls, []);
});

for (const change of [
  'operator stop',
  'lease expiry',
  'production ref advance',
]) {
  test(`deployment POST stops after provider read observes ${change}`, async () => {
    let invalidated = false;
    const admissions = [];
    const { writes, calls, serving } = setup({
      beforeWrite: async (intent) => {
        admissions.push(intent?.operation ?? 'revalidate');
        if (invalidated) throw new Error(change);
      },
      duringRead: () => {
        invalidated = true;
      },
    });
    await assert.rejects(
      writes.writeDeployment('assign', serving, 'our-stage'),
      new RegExp(change)
    );
    assert.deepEqual(admissions, ['assign', 'revalidate']);
    assert.deepEqual(calls, []);
  });
}
