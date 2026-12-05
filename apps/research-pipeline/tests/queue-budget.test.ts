import { readdirSync, readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import {
  enqueuePipeline,
  fenceTrippedAction,
  pipelineLimits,
  type AuditEvent,
  type PipelineAudit,
} from '@tuturuuu/research-core';
import { consumeQueue } from '../src/delivery';
import { setup } from './setup';

/** The consumer's max_retries from this app's Worker configuration (its only .jsonc file). */
function configuredRetries(): number {
  const app = new URL('../', import.meta.url);
  const configs = readdirSync(app).filter((name) => name.endsWith('.jsonc'));
  expect(configs).toHaveLength(1);
  const text = readFileSync(new URL(configs[0]!, app), 'utf8');
  const values = [...text.matchAll(/"max_retries":\s*(\d+)/g)];
  expect(values).toHaveLength(1);
  return Number(values[0]![1]);
}

const maxRetries = configuredRetries();

type Setup = Awaited<ReturnType<typeof setup>>;

/**
 * Delivers one run's message the way the platform does: redelivered after
 * each retry until it is acked, or dropped once `maxRetries` retries are spent.
 */
async function deliver(
  t: Setup,
  create: () => Promise<void>,
  audit: PipelineAudit
): Promise<{ deliveries: number; outcome: 'acked' | 'dropped' }> {
  for (let attempts = 1; ; attempts++) {
    const message = {
      body: { runId: t.run.id },
      attempts,
      ack: vi.fn(),
      retry: vi.fn(),
    };
    await consumeQueue(
      { messages: [message] } as unknown as MessageBatch<unknown>,
      t.state,
      create,
      true,
      t.clock.now.bind(t.clock),
      audit
    );
    if (message.ack.mock.calls.length > 0) {
      expect(message.retry).not.toHaveBeenCalled();
      return { deliveries: attempts, outcome: 'acked' };
    }
    expect(message.retry).toHaveBeenCalledOnce();
    if (attempts > maxRetries)
      return { deliveries: attempts, outcome: 'dropped' };
  }
}

test('the consumer allows at most 3 deliveries per message: 1 + max_retries 2', () => {
  expect(maxRetries).toBe(2);
  expect(maxRetries + 1).toBe(pipelineLimits.attemptsPerDelivery + 1);
});

test('worst case: at most 3 deliveries and 2 Workflow starts, then the message is dropped', async () => {
  const t = await setup();
  await enqueuePipeline(t.state, t.queue, t.request);
  let starts = 0;
  const create = vi.fn(async () => {
    // The last allowed start closes the fence, so the run trips it.
    if (++starts === pipelineLimits.attemptsPerDelivery)
      await t.state.setFence('project', 1, 0);
    throw new Error('fixture start failure');
  });
  const audit = vi.fn(async (_event: AuditEvent) => {
    throw new Error('fixture audit insert failure');
  });
  expect(await deliver(t, create, audit)).toEqual({
    deliveries: 3,
    outcome: 'dropped',
  });
  expect(create).toHaveBeenCalledTimes(2);
  expect(audit).toHaveBeenCalledTimes(2);
  expect(t.model.calls).toEqual([]);
  expect(t.sourceRead).not.toHaveBeenCalled();
});

test('a fenced run is acked within the budget and makes no Workflow start or stage call on any redelivery', async () => {
  const t = await setup();
  await enqueuePipeline(t.state, t.queue, t.request);
  await t.state.setFence('project', 1, 0);
  const create = vi.fn(async () => {});
  const audit = vi.fn((event: AuditEvent) => t.data.insert('audit', [event]));
  expect(await deliver(t, create, audit)).toEqual({
    deliveries: 1,
    outcome: 'acked',
  });
  // Duplicate redeliveries at every attempt number in the budget, and past it.
  for (let attempts = 1; attempts <= maxRetries + 2; attempts++) {
    const message = {
      body: { runId: t.run.id },
      attempts,
      ack: vi.fn(),
      retry: vi.fn(),
    };
    await consumeQueue(
      { messages: [message] } as unknown as MessageBatch<unknown>,
      t.state,
      create,
      true,
      t.clock.now.bind(t.clock),
      audit
    );
    expect(message.ack, `attempt ${attempts}`).toHaveBeenCalledOnce();
    expect(message.retry, `attempt ${attempts}`).not.toHaveBeenCalled();
  }
  expect(create).not.toHaveBeenCalled();
  expect(t.model.calls).toEqual([]);
  expect(t.sourceRead).not.toHaveBeenCalled();
  expect(t.vectorUpsert).not.toHaveBeenCalled();
  expect(t.writeResult).not.toHaveBeenCalled();
  expect(
    (await t.data.list('audit', 'project')).items.filter(
      (event) => event.action === fenceTrippedAction
    ).length
  ).toBeLessThanOrEqual(1);
});

test('a healthy run needs one delivery and one Workflow start', async () => {
  const t = await setup();
  await enqueuePipeline(t.state, t.queue, t.request);
  const create = vi.fn(async () => {});
  expect(
    await deliver(
      t,
      create,
      vi.fn(async () => {})
    )
  ).toEqual({
    deliveries: 1,
    outcome: 'acked',
  });
  expect(create).toHaveBeenCalledOnce();
});
