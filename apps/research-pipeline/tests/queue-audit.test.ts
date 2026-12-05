import { expect, test, vi } from 'vitest';
import {
  enqueuePipeline,
  fenceTrippedAction,
  pipelineLimits,
  type AuditEvent,
} from '@tuturuuu/research-core';
import { consumeQueue } from '../src/delivery';
import { setup } from './setup';

/** A queue message whose ack and retry land in one ordered log. */
function delivery(runId: string, attempts: number, log: string[]) {
  return {
    body: { runId },
    attempts,
    ack: vi.fn(() => void log.push(`ack:${attempts}`)),
    retry: vi.fn(() => void log.push(`retry:${attempts}`)),
  };
}

/**
 * A run whose Workflow start always fails, with the fence closing during
 * the last start, so exhausting the start budget trips the fence.
 */
async function trippedRun(log: string[]) {
  const t = await setup();
  await enqueuePipeline(t.state, t.queue, t.request);
  let failures = 0;
  const create = vi.fn(async () => {
    if (++failures === pipelineLimits.attemptsPerDelivery)
      await t.state.setFence('project', 1, 0);
    throw new Error('fixture start failure');
  });
  let failNextInsert = 0;
  let gate: Promise<void> | null = null;
  const audit = vi.fn(async (event: AuditEvent) => {
    log.push('audit:begin');
    if (gate) await gate;
    if (failNextInsert > 0) {
      failNextInsert--;
      log.push('audit:failed');
      throw new Error('fixture audit insert failure');
    }
    await t.data.insert('audit', [event]);
    log.push('audit:committed');
  });
  const consume = (attempts: number) => {
    const message = delivery(t.run.id, attempts, log);
    return {
      message,
      done: consumeQueue(
        { messages: [message] } as unknown as MessageBatch<unknown>,
        t.state,
        create,
        true,
        t.clock.now.bind(t.clock),
        audit
      ),
    };
  };
  const rows = async () =>
    (await t.data.list('audit', 'project')).items.filter(
      (event) => event.action === fenceTrippedAction
    );
  return {
    t,
    consume,
    rows,
    failInserts: (count: number) => void (failNextInsert = count),
    hold: () => {
      let release = () => {};
      gate = new Promise((resolve) => (release = resolve));
      return () => {
        gate = null;
        release();
      };
    },
  };
}

test('the queue acks a tripped run only after its audit insert commits', async () => {
  const log: string[] = [];
  const run = await trippedRun(log);
  await run.consume(1).done;
  expect(log).toEqual(['retry:1']);

  const release = run.hold();
  const last = run.consume(pipelineLimits.attemptsPerDelivery);
  await vi.waitFor(() => expect(log).toContain('audit:begin'));
  // The insert is still in flight: nothing has acked or retried the message.
  expect(last.message.ack).not.toHaveBeenCalled();
  expect(last.message.retry).not.toHaveBeenCalled();
  release();
  await last.done;
  expect(log).toEqual(['retry:1', 'audit:begin', 'audit:committed', 'ack:2']);
  expect(await run.t.state.getRun(run.t.run.id)).toMatchObject({
    status: 'stopped',
    reason: 'fence-closed',
  });
  expect(await run.rows()).toHaveLength(1);
});

test('a failed audit insert leaves the message unacked, and the retry records exactly one row', async () => {
  const log: string[] = [];
  const run = await trippedRun(log);
  await run.consume(1).done;
  run.failInserts(1);
  const last = run.consume(pipelineLimits.attemptsPerDelivery);
  await last.done;
  expect(last.message.ack).not.toHaveBeenCalled();
  expect(last.message.retry).toHaveBeenCalledOnce();
  expect(await run.rows()).toHaveLength(0);

  // The redelivery past the start budget only repeats the bookkeeping.
  const retried = run.consume(pipelineLimits.attemptsPerDelivery + 1);
  await retried.done;
  expect(log).toEqual([
    'retry:1',
    'audit:begin',
    'audit:failed',
    'retry:2',
    'audit:begin',
    'audit:committed',
    'ack:3',
  ]);
  expect(await run.rows()).toHaveLength(1);

  // A duplicate redelivery (an ack lost after the commit) adds no second row.
  await run.consume(pipelineLimits.attemptsPerDelivery + 1).done;
  expect(await run.rows()).toHaveLength(1);
});
