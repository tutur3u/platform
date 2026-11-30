import { randomUUID } from 'node:crypto';

/** Bind recovery to a deployment ID returned to this attempt by Cloudflare. */
export function satelliteWrites({
  cf,
  worker,
  app,
  sha,
  run,
  record,
  receipt,
  fence,
  recoveryFence,
  servingOnly,
  sameVersions,
}) {
  const writeDeployment = async (
    operation,
    versions,
    expectedId,
    admission = fence
  ) => {
    const message = `satellite ${app} ${sha} ${run.id}:${run.attempt} ${operation}`;
    const intent = {
      operation,
      expectedDeployment: expectedId,
      requestId: randomUUID(),
      baselineVersion: servingOnly()[0].version_id,
    };
    record('pending-write', { ...intent, expectedId, versions, message });
    await admission(intent);
    if ((await cf.deployment(worker, { fresh: true })).id !== expectedId)
      throw new Error(`deployment changed before ${operation}`);
    await admission();
    return cf.deploy(worker, versions, message, (id) =>
      record('provider-write', { operation, id })
    );
  };
  const restoreGuarded = async (reason, oursId) => {
    if (!oursId) throw new Error('Provider deployment identity is unknown');
    const current = await cf.deployment(worker);
    if (current.id !== oursId)
      throw new Error('Provider deployment belongs to a different writer');
    const restored = await writeDeployment(
      reason,
      servingOnly(),
      oursId,
      recoveryFence
    );
    if (!sameVersions(restored.versions, servingOnly()))
      throw new Error(
        'Rollback deployment does not match the captured version'
      );
    record('restored', { deployment: restored.id, reason });
    return restored.id;
  };
  const writtenId = (operation) =>
    receipt.steps.findLast(
      (step) => step.step === 'provider-write' && step.operation === operation
    )?.id;
  const pending = (operation) =>
    receipt.steps.some(
      (step) => step.step === 'pending-write' && step.operation === operation
    );
  return { writeDeployment, restoreGuarded, writtenId, pending };
}

export function uncertainPublication(receipt, guarded) {
  return receipt.steps.some(
    ({ step, operation }) =>
      step === 'restore-failed' ||
      (guarded &&
        !receipt.version &&
        step === 'pending-write' &&
        operation === 'upload')
  );
}
