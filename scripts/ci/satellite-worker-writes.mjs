import { randomUUID } from 'node:crypto';
import { refuseUnguardedRollback } from './rollback-floor-guard.mjs';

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
  rollbackGuard = refuseUnguardedRollback,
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
    // A rollback restores over traffic the candidate took: GH-446 floor first.
    if (reason === 'rollback') await rollbackGuard();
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

// Run after a failed guarded upload, once the publisher has exited and the
// gate is closed. A fresh read that still shows the pre-upload deployment
// proves the upload serves nothing; a failed or different read records
// nothing, so the outcome stays uncertain.
export async function proveUploadNotServing({
  verifyDeployment,
  record,
  deployment,
}) {
  try {
    await verifyDeployment();
  } catch {
    return false;
  }
  record('upload-not-serving', { deployment });
  return true;
}

const afterLastUpload = (steps) =>
  steps.slice(
    steps.findLastIndex(
      ({ step, operation }) =>
        step === 'pending-write' && operation === 'upload'
    ) + 1
  );
const neverForwarded = ({ step, versionForwarded }) =>
  step === 'upload-gate-closed' && versionForwarded === false;

// A guarded upload that returned no version ID stays uncertain unless a later
// step proves it changed nothing that serves: the upload gate closed without
// forwarding any version POST, or a fresh read after the publisher exited
// showed the pre-upload deployment still serving. The gate never forwards a
// deployment write, so an uploaded version it let through cannot serve.
function uploadSettled(steps) {
  return afterLastUpload(steps).some(
    (entry) => neverForwarded(entry) || entry.step === 'upload-not-serving'
  );
}

// A reserved upload with no version ID may still have created a version, which
// is then the newest one and not the serving one, unless the gate proves it
// never forwarded a version POST.
export function uploadedVersionMayExist(receipt) {
  return (
    !receipt.version &&
    receipt.steps.some(
      ({ step, operation }) =>
        step === 'pending-write' && operation === 'upload'
    ) &&
    !afterLastUpload(receipt.steps).some(neverForwarded)
  );
}

export function uncertainPublication(receipt, guarded) {
  if (
    receipt.steps.some(
      ({ step }) => step === 'restore-failed' || step === 'write-unconfirmed'
    )
  )
    return true;
  return (
    guarded &&
    !receipt.version &&
    receipt.steps.some(
      ({ step, operation }) =>
        step === 'pending-write' && operation === 'upload'
    ) &&
    !uploadSettled(receipt.steps)
  );
}
