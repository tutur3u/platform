import { SECRET_CHAIN_CHECKS } from './gh446-secret-chain.mjs';
import { LEFTOVER_ACCEPT_REFUSED } from './web-vinext-hosted-accept.mjs';
import { OPERATOR_BASELINE_CHECKS } from './web-vinext-hosted-operator-baseline.mjs';
import { smokeStatusProbe } from './web-vinext-hosted-provider.mjs';
import { recordUploadFailure } from './web-vinext-hosted-upload-failure.mjs';

/**
 * Families uploading at once. Each upload spawns a child process, and a burst
 * of children raises the chance of a spawn-level failure that leaves the other
 * families' versions uploaded but undeployed.
 */
export const UPLOAD_CONCURRENCY = 3;

export const PHASE_FAILED = 'A selected family failed its release phase';

// Fixed messages only: provider text and assertion values stay out of receipts.
const FAILURE_CHECKS = new Map([
  ['Another deployment took effect', 'deployment-foreign'],
  ['Provider traffic readback differs', 'deployment-shares'],
  ['Deployment readback did not settle', 'deployment-readback'],
  ['Another version was uploaded', 'parity-latest-version'],
  [
    'Cannot verify secret inheritance from the inactive latest version',
    'secret-inheritance',
  ],
  ['Public settings changed', 'parity-settings'],
  ['Non-versioned settings changed', 'parity-script-settings'],
  ['Canonical smoke status differs', 'smoke-status'],
  ['Canonical route changed family', 'smoke-family'],
  ['Canonical smoke saw an unexpected build identity', 'smoke-identity'],
  [
    'Canonical identity failed to reach the sealed SHA within the probe budget',
    'smoke-propagation',
  ],
  ['Cloudflare request failed', 'provider-request'],
  ['Cloudflare did not confirm the operation', 'provider-unconfirmed'],
  ['Cloudflare request transport failed', 'provider-transport'],
  ['Production ref changed before write', 'production-ref'],
  [
    'Version upload failed; inspect provider state before retry',
    'upload-command',
  ],
  [
    'Version upload retry blocked; inspect provider state before retry',
    'upload-retry-blocked',
  ],
  ['Missing unique scoped upload receipt', 'upload-receipt'],
  ['Uploaded module bytes differ from seal', 'upload-module-bytes'],
  ['Version binding parity failed', 'candidate-bindings'],
  ['Version runtime parity failed', 'candidate-runtime'],
  ['Version script parity failed', 'candidate-script'],
  ['Version annotations differ', 'candidate-annotations'],
  [LEFTOVER_ACCEPT_REFUSED, 'leftover-accept-refused'],
  ['Unrecognized baseline build identity', 'baseline-identity'],
  ['PIN_RECEIPT', 'live-source-mismatch'],
  ['Missing or mixed live identities', 'live-source-mismatch'],
  ...OPERATOR_BASELINE_CHECKS,
  ...SECRET_CHAIN_CHECKS,
]);

async function recorded(state, action) {
  try {
    await action(state);
  } catch (error) {
    state.evidence.failurePhase = state.evidence.status;
    const check = FAILURE_CHECKS.get(error?.message) ?? 'unclassified';
    state.evidence.failureCheck = check;
    recordUploadFailure(state, error);
    if (error?.leftoverAcceptance)
      state.evidence.leftoverAcceptance = error.leftoverAcceptance;
    if (check === 'smoke-status') {
      const probe = smokeStatusProbe(state.target.family, error.probe);
      if (probe) state.evidence.failureProbe = probe;
    }
    state.evidence.failedAt = new Date().toISOString();
    throw error;
  }
}

function settleOrFail(results) {
  if (results.some(({ status }) => status === 'rejected')) {
    throw new Error(PHASE_FAILED);
  }
}

/** Runs the phase for every family at once; any failure fails the phase. */
export async function allOrFail(states, action) {
  settleOrFail(
    await Promise.allSettled(states.map((state) => recorded(state, action)))
  );
}

/**
 * Runs the phase for at most `limit` families at a time, in selection order.
 * After the first failure no further family starts; families already running
 * finish and keep their own evidence, and the phase fails once they settle.
 */
export async function boundedOrFail(states, action, limit) {
  let failed = false;
  let next = 0;
  async function lane() {
    while (!failed && next < states.length) {
      const state = states[next++];
      try {
        await recorded(state, action);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  const lanes = Math.min(limit, states.length);
  settleOrFail(await Promise.allSettled(Array.from({ length: lanes }, lane)));
}
