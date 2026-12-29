import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  MESSAGE,
  SECRET_SOURCE,
  TAG,
  UUID,
} from './web-vinext-hosted-candidate.mjs';
import { interruptedLeg } from './web-vinext-hosted-interrupted.mjs';
import { matchesUploadReceipt } from './web-vinext-hosted-leftover.mjs';

const full = (id) => [{ version_id: id, percentage: 100 }];
const time = (date) =>
  typeof date === 'string' ? Date.parse(date) : Number.NaN;
// Who wrote a restore: the publisher, or an operator after a successful run.
const PUBLISHER_RESTORE = /^hosted vinext rollback ([1-9]\d{0,19}) /u;
const HAND_RESTORE = /^web by hand back after green run ([1-9]\d{0,19}) /u;

/** Whether the active deployment says that an operator put a version back. */
export const restoredByHand = (history) =>
  HAND_RESTORE.test(history?.[0]?.annotations?.[MESSAGE] ?? '');

// Resolve the history backwards. A failed upload consumes no deployment.
// A completed restore consumes exactly a stage, optional promotion and
// rollback, all for this publish, back to its own 100% preimage.
async function restoredLeg(
  { family, current, currentSha },
  element,
  history,
  source
) {
  const [rollback, prior] = history;
  const note = rollback?.annotations?.[MESSAGE] ?? '';
  const hand = HAND_RESTORE.exec(note);
  const match = hand ?? PUBLISHER_RESTORE.exec(note);
  assert.ok(match && source.restored, SECRET_SOURCE);
  const runId = match[1];
  const receipt = await source.restored(runId);
  const leg = receipt?.families?.[family];
  const promoted = leg && Object.hasOwn(leg, 'promoteDeployment');
  const count = promoted ? 3 : 2;
  const stage = history[count - 1];
  const before = history[count];
  const sha = receipt?.sha;
  const mark = (phase) => `hosted vinext ${phase} ${runId} ${family} ${sha}`;
  // An operator names the build that serves again, not the one put aside.
  const restoreMark = hand
    ? `web by hand back after green run ${runId} ${family} ${currentSha}`
    : mark('rollback');
  const created = time(element.metadata?.created_on);
  const verified = time(receipt?.verifiedAt);
  const recorded =
    receipt?.failed === true
      ? !hand &&
        ['rolled-back', 'rollback-needs-reconciliation'].includes(
          leg?.status
        ) &&
        !receipt.verifiedAt &&
        leg.rollbackDeployment === rollback.id
      : leg?.status === 'live' &&
        promoted &&
        !Object.hasOwn(leg, 'rollbackDeployment') &&
        created <= verified &&
        verified <= time(receipt.finishedAt);
  assert.ok(
    recorded &&
      String(receipt.runIdentity) === runId &&
      leg.candidateVersion === element.id &&
      leg.preimage?.version === current.id &&
      leg.preimage?.deployment === before?.id &&
      leg.sealSha256 === element.annotations?.[TAG] &&
      element.annotations?.[MESSAGE] === `vinext ${family} ${sha}` &&
      time(receipt.startedAt) <= created &&
      created <= time(receipt.finishedAt) &&
      note === restoreMark &&
      isDeepStrictEqual(rollback.versions, full(current.id)) &&
      isDeepStrictEqual(before?.versions, full(current.id)) &&
      stage?.id === leg.stageDeployment &&
      stage?.annotations?.[MESSAGE] === mark('stage') &&
      Array.isArray(stage.versions) &&
      stage.versions.length === 2 &&
      stage.versions.some(
        (s) => s.version_id === current.id && s.percentage === 100
      ) &&
      stage.versions.some(
        (s) => s.version_id === element.id && s.percentage === 0
      ) &&
      (!promoted ||
        (prior?.id === leg.promoteDeployment &&
          prior?.annotations?.[MESSAGE] === mark('promote') &&
          isDeepStrictEqual(prior.versions, full(element.id)))),
    SECRET_SOURCE
  );
  const kind = receipt.failed ? 'automatic' : hand ? 'by-hand' : 'operator';
  return { count, receipt, kind };
}

export async function resolveChainReceipts(options, elements) {
  const { current, currentSha, history, failedReceipts, interrupted, target } =
    options;
  const { family } = target;
  assert.ok(
    Array.isArray(history) &&
      history.length > 0 &&
      history.every((d) => Array.isArray(d?.versions)),
    SECRET_SOURCE
  );
  const failed = await failedReceipts.load();
  const matches = [];
  const restores = [];
  let offset = 0;
  for (const element of [...elements].reverse()) {
    const remaining = history.slice(offset);
    if (interrupted?.candidate === element.id) {
      const { count, receipt } = await interruptedLeg(
        {
          entry: interrupted,
          family,
          current,
          currentSha,
          element,
          history: remaining,
        },
        failedReceipts.interrupted
      );
      restores.unshift({
        kind: `interrupted-${interrupted.state}`,
        publishRun: receipt.runIdentity,
        version: element.id,
        deployment: remaining[0].id,
      });
      matches.unshift(receipt);
      offset += count;
      continue;
    }
    const found = failed.filter((receipt) =>
      matchesUploadReceipt({
        family,
        current,
        projected: element,
        history: remaining,
        receipt,
      })
    );
    const deployed = remaining.some((d) =>
      d.versions.some((s) => s.version_id === element.id)
    );
    if (!deployed) {
      assert.equal(found.length, 1, SECRET_SOURCE);
      matches.unshift(found[0]);
      continue;
    }
    assert.equal(found.length, 0, SECRET_SOURCE);
    const { count, receipt, kind } = await restoredLeg(
      { family, current, currentSha },
      element,
      remaining,
      failedReceipts
    );
    restores.unshift({
      kind,
      publishRun: String(receipt.runIdentity),
      version: element.id,
      deployment: remaining[0].id,
    });
    matches.unshift(receipt);
    offset += count;
  }
  if (offset) {
    const ids = history.slice(0, offset + 1).map((entry) => entry.id);
    assert.ok(
      ids.length === offset + 1 &&
        ids.every((id) => typeof id === 'string' && UUID.test(id)) &&
        new Set(ids).size === ids.length,
      SECRET_SOURCE
    );
  }
  return { matches, restores, remaining: history.slice(offset) };
}
