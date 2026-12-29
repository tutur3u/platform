import assert from 'node:assert/strict';
import { SECRET_SOURCE } from './web-vinext-hosted-candidate.mjs';
import {
  MAX_LEFTOVER_SEALS,
  readAcceptWindow,
} from './web-vinext-hosted-accept.mjs';
import {
  LEFTOVER_SEAL_REFUSED,
  prepareLeftoverSeals,
  readPreparedSeals,
} from './web-vinext-hosted-accept-chain.mjs';
import {
  loadFailedPublishReceipts,
  onceReceipts,
  readPublishReceipt,
  trustedPublishRun,
} from './web-vinext-hosted-rollback.mjs';
import { ghCli, verifyProvenance } from './web-vinext-sealed-provenance.mjs';

const RUN_ID = /^[1-9]\d{0,19}$/u;

/** One bounded receipt search and seal cache shared by all family snapshots. */
export function receiptSource(
  sha,
  directory,
  env,
  { gh = ghCli, verify = verifyProvenance, leftoverSeals = [] } = {}
) {
  const currentRunId = env.GITHUB_RUN_ID;
  const load = onceReceipts(() =>
    loadFailedPublishReceipts({ currentRunId, runnerTemp: env.RUNNER_TEMP, gh })
  );
  const seals = new Map(leftoverSeals.map((seal) => [seal.runId, seal]));
  const admitted = new Set(seals.keys());
  let window;
  function loadSeals(receipts) {
    const ids = receipts.map(({ sealRunId }) => sealRunId);
    assert.ok(
      ids.every((id) => typeof id === 'string' && RUN_ID.test(id)),
      LEFTOVER_SEAL_REFUSED
    );
    const requested = new Set(ids);
    for (const id of requested) admitted.add(id);
    assert.ok(admitted.size <= MAX_LEFTOVER_SEALS, LEFTOVER_SEAL_REFUSED);
    window ??= readAcceptWindow({ currentRunId, gh });
    const missing = [...requested].filter((id) => !seals.has(id));
    if (missing.length) {
      const { leftoverSeals } = prepareLeftoverSeals(missing, {
        sha,
        directory,
        gh,
        verify,
      });
      for (const seal of readPreparedSeals(leftoverSeals, directory))
        seals.set(seal.runId, seal);
    }
    assert.ok(
      receipts.every(
        ({ sha, sealRunId }) => seals.get(sealRunId)?.sha === sha
      ) &&
        new Set([...seals.values()].map(({ sha }) => sha)).size === seals.size,
      LEFTOVER_SEAL_REFUSED
    );
    return { seals: [...requested].map((id) => seals.get(id)), window };
  }
  const runs = new Map();
  async function restored(runId) {
    assert.ok(
      RUN_ID.test(runId) && runId !== String(currentRunId),
      SECRET_SOURCE
    );
    if (!runs.has(runId)) {
      const run = gh(['api', `repos/tutur3u/platform/actions/runs/${runId}`]);
      assert.ok(
        trustedPublishRun(run) &&
          String(run.id) === runId &&
          run.run_attempt === 1 &&
          ['success', 'failure'].includes(run.conclusion),
        SECRET_SOURCE
      );
      const receipt = readPublishReceipt(run, env.RUNNER_TEMP, gh);
      assert.ok(
        run.conclusion === 'failure'
          ? receipt.failed === true
          : receipt.failed === undefined && receipt.verifiedAt,
        SECRET_SOURCE
      );
      runs.set(runId, receipt);
    }
    return runs.get(runId);
  }
  /** A listed run that GitHub shows as ended without success. */
  async function interrupted(runId) {
    assert.ok(
      RUN_ID.test(runId) && runId !== String(currentRunId),
      SECRET_SOURCE
    );
    const run = gh(['api', `repos/tutur3u/platform/actions/runs/${runId}`]);
    assert.ok(
      trustedPublishRun(run) &&
        String(run.id) === runId &&
        run.run_attempt === 1 &&
        ['failure', 'cancelled', 'timed_out'].includes(run.conclusion),
      SECRET_SOURCE
    );
    return run;
  }
  return { load, loadSeals, restored, interrupted };
}
