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
  steadyRead = (limits) => cf.deployment(worker, { limits }),
}) {
  const writeDeployment = async (
    operation,
    versions,
    expectedId,
    admission = fence,
    limits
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
    if (
      (await cf.deployment(worker, { fresh: true, limits })).id !== expectedId
    )
      throw new Error(`deployment changed before ${operation}`);
    await admission();
    return cf.deploy(
      worker,
      versions,
      message,
      (id) => record('provider-write', { operation, id }),
      limits
    );
  };
  // A write whose response never arrived may still have committed. Match
  // the settled active deployment against the recorded intent: our exact
  // annotation and versions prove our write; the untouched baseline proves
  // no write landed; anything else belongs to another writer.
  const reconcile = async (reason, operation, limits) => {
    const intent = receipt.steps.findLast(
      (step) => step.step === 'pending-write' && step.operation === operation
    );
    if (!intent) throw new Error('Provider deployment identity is unknown');
    const current = await steadyRead(limits);
    if (
      current.message === intent.message &&
      sameVersions(current.versions, intent.versions)
    ) {
      record('provider-write-reconciled', { operation, id: current.id });
      return { id: current.id };
    }
    if (
      current.id === intent.expectedId &&
      sameVersions(current.versions, servingOnly())
    ) {
      record('restore-not-needed', {
        deployment: current.id,
        reason,
        reconciled: operation,
      });
      return { done: current.id };
    }
    throw new Error(
      `Provider deployment identity is unknown and ${current.id} is not ours`
    );
  };
  const restoreGuarded = async (
    reason,
    knownId,
    { operation, limits } = {}
  ) => {
    let oursId = knownId;
    if (!oursId) {
      if (!operation)
        throw new Error('Provider deployment identity is unknown');
      const reconciled = await reconcile(reason, operation, limits);
      if (reconciled.done) return reconciled.done;
      oursId = reconciled.id;
    }
    const current = await cf.deployment(worker, { limits });
    if (current.id !== oursId)
      throw new Error('Provider deployment belongs to a different writer');
    const restored = await writeDeployment(
      reason,
      servingOnly(),
      oursId,
      recoveryFence,
      limits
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
