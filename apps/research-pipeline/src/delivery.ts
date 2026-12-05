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
    try {
      await startWorkflow(store, create, runId);
      message.ack();
    } catch {
      if (message.attempts < pipelineLimits.attemptsPerDelivery) {
        message.retry({ delaySeconds: 5 });
      } else {
        try {
          await abandonPipelineStage(store, { now }, runId, 'read', audit);
        } finally {
          message.ack();
        }
      }
    }
  }
}
