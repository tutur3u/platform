import {
  abandonPipelineStage,
  pipelineLimits,
  pipelineRunIdPattern,
  type PipelineAudit,
  type PipelineMessage,
  type PipelineStore,
} from '@tuturuuu/research-core';

export function runIdFrom(value: unknown): string | null {
  if (
    value &&
    typeof value === 'object' &&
    'runId' in value &&
    typeof value.runId === 'string' &&
    pipelineRunIdPattern.test(value.runId)
  )
    return value.runId;
  return null;
}

export async function startWorkflow(
  store: PipelineStore,
  create: (message: PipelineMessage) => Promise<void>,
  runId: string
): Promise<void> {
  if (!(await store.permitDelivery(runId, 'workflow-start'))) return;
  await create({ runId });
  await store.confirmDelivery(runId, 'workflow-start');
}

/**
 * Starts each delivered run's Workflow. A start gets `attemptsPerDelivery`
 * deliveries; the last failed one terminalizes the run. The message is acked
 * only after that abandon and its fence-trip audit insert commit, so a failed
 * insert retries the message. A delivery past the start budget only repeats
 * that bookkeeping, and the audit's deterministic ID keeps it to one row. The
 * consumer's `max_retries` (one more than the start budget's retries) bounds
 * the total deliveries.
 */
export async function consumeQueue(
  batch: MessageBatch<unknown>,
  store: PipelineStore,
  create: (message: PipelineMessage) => Promise<void>,
  enabled: boolean,
  now: () => number,
  audit: PipelineAudit
): Promise<void> {
  for (const message of batch.messages) {
    const runId = runIdFrom(message.body);
    if (!enabled || !runId) {
      message.ack();
      continue;
    }
    if (message.attempts <= pipelineLimits.attemptsPerDelivery) {
      try {
        await startWorkflow(store, create, runId);
        message.ack();
        continue;
      } catch {
        if (message.attempts < pipelineLimits.attemptsPerDelivery) {
          message.retry({ delaySeconds: 5 });
          continue;
        }
      }
    }
    try {
      await abandonPipelineStage(store, { now }, runId, 'read', audit);
    } catch {
      message.retry({ delaySeconds: 5 });
      continue;
    }
    message.ack();
  }
}
