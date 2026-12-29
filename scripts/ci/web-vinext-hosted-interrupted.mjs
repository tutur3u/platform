import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  deploymentShares,
  MESSAGE,
  SECRET_SOURCE,
  TAG,
  UUID,
} from './web-vinext-hosted-candidate.mjs';

/**
 * Publish runs that were cut off and left no complete receipt. Each entry is
 * one-shot and written after the fact from provider and GitHub reads: the run,
 * its seal, both versions, every deployment since the preimage, and an expiry.
 * No input names or widens an entry. Remove it once a later publish serves.
 *
 * {
 *   family, state: 'uploaded' | 'staged' | 'restored', until: ISO time,
 *   run, sealRun, sha, digest,
 *   serving: version id, candidate: version id,
 *   deployments: { before, stage?, promote?, restore? },
 *   ssoSecretsSent: false, for the families that hold SSO secrets only,
 * }
 */
export const INTERRUPTED_PUBLISHES = Object.freeze([]);

// The deployments each state adds to the preimage, oldest first. `restore` is
// an operator's write that put the serving version back to 100%.
const STATES = Object.freeze({
  uploaded: Object.freeze([]),
  staged: Object.freeze(['stage']),
  restored: Object.freeze(['stage', 'promote', 'restore']),
});
// GitHub does not show whether a run was asked to send SSO secrets, and the next
// version inherits those of the newest upload. The entry has to state it did not.
const SSO_FAMILIES = new Set(['api-core', 'public-auth']);
const RUN_ID = /^[1-9]\d{0,19}$/u;
const SHA = /^[0-9a-f]{40}$/u;
const DIGEST = /^[0-9a-f]{64}$/u;

function assertEntry(entry) {
  const phases = Object.hasOwn(STATES, entry.state)
    ? ['before', ...STATES[entry.state]]
    : [];
  const ids = [
    entry.serving,
    entry.candidate,
    ...Object.values(entry.deployments ?? {}),
  ];
  assert.ok(
    phases.length > 0 &&
      isDeepStrictEqual(Object.keys(entry.deployments ?? {}), phases) &&
      ids.every((id) => UUID.test(id ?? '')) &&
      new Set(ids).size === ids.length &&
      RUN_ID.test(entry.run ?? '') &&
      RUN_ID.test(entry.sealRun ?? '') &&
      SHA.test(entry.sha ?? '') &&
      DIGEST.test(entry.digest ?? '') &&
      entry.ssoSecretsSent ===
        (SSO_FAMILIES.has(entry.family) ? false : undefined) &&
      Number.isFinite(Date.parse(entry.until)),
    SECRET_SOURCE
  );
}

/** The one unexpired entry of a family, or undefined. */
export function interruptedPublish(
  family,
  entries = INTERRUPTED_PUBLISHES,
  now = Date.now()
) {
  const listed = entries.filter((entry) => entry.family === family);
  for (const entry of listed) assertEntry(entry);
  const open = listed.filter(({ until }) => now <= Date.parse(until));
  assert.ok(open.length <= 1, SECRET_SOURCE);
  return open[0];
}

const serves = (deployment, shares) =>
  deployment?.versions?.length === Object.keys(shares).length &&
  isDeepStrictEqual(deploymentShares(deployment), shares);

const sharesOf = ({ serving, candidate }) => ({
  before: { [serving]: 100 },
  stage: { [serving]: 100, [candidate]: 0 },
  promote: { [candidate]: 100 },
  restore: { [serving]: 100 },
});

/**
 * The serving version while the listed stage is still the active deployment.
 * Every other split rollout stays refused by the caller.
 */
export function interruptedServing(entry, deployment) {
  if (entry?.state !== 'staged' || deployment.id !== entry.deployments.stage)
    return undefined;
  assert.ok(serves(deployment, sharesOf(entry).stage), SECRET_SOURCE);
  return entry.serving;
}

/**
 * A listed stage stands only when the chain reached its version and proved it.
 * An entry whose version the chain never reached explains nothing.
 */
export function assertStageProven(entry, deployment, accepted) {
  assert.ok(
    accepted?.accepted === true &&
      accepted.restores?.some(
        ({ kind, publishRun, version, deployment: id }) =>
          kind === 'interrupted-staged' &&
          publishRun === entry.run &&
          version === entry.candidate &&
          id === deployment.id
      ),
    SECRET_SOURCE
  );
}

/**
 * Proves the listed run's version and every deployment that the run and the
 * operator made, back to the run's own preimage. Returns how many deployments
 * that explains. The caller then verifies the seal, the bytes, the settings
 * and that no other deployment names this version.
 */
export async function interruptedLeg(
  { entry, family, current, currentSha, element, history },
  readRun
) {
  const { run, sha, deployments } = entry;
  const phases = [...STATES[entry.state]].reverse();
  const mark = (phase) => `hosted vinext ${phase} ${run} ${family} ${sha}`;
  const marks = {
    stage: mark('stage'),
    promote: mark('promote'),
    restore: `web by hand back after run ${run} ${family} ${currentSha}`,
  };
  const shares = sharesOf(entry);
  const before = history[phases.length];
  assert.ok(
    entry.family === family &&
      entry.serving === current.id &&
      entry.candidate === element.id &&
      element.annotations?.[TAG] === entry.digest &&
      element.annotations?.[MESSAGE] === `vinext ${family} ${sha}` &&
      phases.every(
        (phase, index) =>
          history[index]?.id === deployments[phase] &&
          history[index].annotations?.[MESSAGE] === marks[phase] &&
          serves(history[index], shares[phase])
      ) &&
      before?.id === deployments.before &&
      serves(before, shares.before),
    SECRET_SOURCE
  );
  const { created_at: started, updated_at: ended } = await readRun(run);
  const uploaded = Date.parse(element.metadata?.created_on);
  assert.ok(
    Date.parse(started) <= uploaded && uploaded <= Date.parse(ended),
    SECRET_SOURCE
  );
  return {
    count: phases.length,
    receipt: { runIdentity: run, sealRunId: entry.sealRun, sha },
  };
}
