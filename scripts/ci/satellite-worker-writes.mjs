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
  awaitChange = async () => null,
  unconfirmed = (operation, current, reason) =>
    record('write-unconfirmed', {
      operation,
      reason,
      lastDeployment: current.id,
    }),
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
  const intentOf = (operation) =>
    receipt.steps.findLast(
      (step) => step.step === 'pending-write' && step.operation === operation
    );
  // A write whose response never arrived may still have committed, and the
  // active listing lags writes. Our exact annotation and versions prove our
  // write. While the listing still shows the untouched baseline, keep
  // reading; a write that never shows up is unconfirmed, never "not landed".
  // Anything else belongs to another writer.
  const reconcile = async (reason, operation, limits) => {
    const intent = intentOf(operation);
    if (!intent) throw new Error('Provider deployment identity is unknown');
    const ours = (deployment) =>
      deployment.message === intent.message &&
      sameVersions(deployment.versions, intent.versions);
    let current = await steadyRead(limits);
    if (!ours(current) && current.id === intent.expectedId) {
      const changed = await awaitChange(current.id, limits);
      if (!changed) {
        unconfirmed(operation, current, reason);
        return { done: current.id };
      }
      current = changed;
    }
    if (ours(current)) {
      record('provider-write-reconciled', { operation, id: current.id });
      return { id: current.id };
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
    let current = await cf.deployment(worker, { limits });
    // The provider returned our ID, so the write landed; wait for the
    // listing to show it before restoring over it.
    const baselineId = operation && intentOf(operation)?.expectedId;
    if (current.id !== oursId && baselineId && current.id === baselineId) {
      const changed = await awaitChange(current.id, limits);
      if (!changed) {
        unconfirmed(operation, current, reason, oursId);
        return current.id;
      }
      current = changed;
    }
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
      step === 'write-unconfirmed' ||
      (guarded &&
        !receipt.version &&
        step === 'pending-write' &&
        operation === 'upload')
  );
}
