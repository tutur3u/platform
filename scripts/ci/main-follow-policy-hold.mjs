// Automatic publication hold enforcement for Main-Follow (plan, enqueue, and
// dispatch-time re-read). Reuses the exact policy-key derivation from
// scripts/ci/production-publication-coverage.ts and
// productionPublicationHold(<policy key>, { automatic: true }) from
// scripts/ci/production-publication-policy.ts. Fails closed on any error.
import { ci } from '../../tuturuuu.ci.ts';
import { cloudflareProductionTargets } from '../../tuturuuu.ts';
import {
  COORDINATION_SATELLITES,
  COORDINATION_SWITCH_DEFERRED,
  COORDINATION_WEB_DELEGATED,
} from './app-coordination-inventory.mjs';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { productionPublicationHold } from './production-publication-policy.ts';

// The signer switch was verified for 39 apps. Restore the full inventory
// freeze before the next key change. Unknown apps always stay on hold.
export const ROTATION_CARVE_OUT_ACTIVE = true;
export const FULL_ROTATION_FREEZE = false;

const remainingHolds = new Map([
  ['web', 'website rollout awaits serving verification'],
  ['lettin', 'signer switch pending'],
  ['parley', 'signer switch pending'],
  ['cron-control', 'database key holder'],
  ['devbox-control', 'database key holder'],
]);

const ROTATION_FROZEN_APPS = Object.freeze(['cron-control', 'devbox-control']);

/** Apps the carve-out reviewed as outside the step-4 target set. */
export const ROTATION_CARVE_OUT_OUTSIDE = Object.freeze([
  'roadmap',
  'lms',
  'marketing',
  'coordination',
]);

export function rotationCarveOutApps() {
  return new Set([
    'web',
    ...Object.keys(COORDINATION_SATELLITES),
    ...Object.keys(COORDINATION_WEB_DELEGATED),
    ...Object.keys(COORDINATION_SWITCH_DEFERRED),
    ...ROTATION_FROZEN_APPS,
  ]);
}

function rotationCarveOutHold(app, carveOutApps, outsideApps, fullFreeze) {
  const targets = carveOutApps();
  if (!(targets instanceof Set) || targets.size === 0) {
    return 'held: GH-446 step-4 carve-out inventory is unreadable';
  }
  if (targets.has(app)) {
    const reason = remainingHolds.get(app);
    if (reason) return `held: GH-446 ${app} ${reason}`;
    if (fullFreeze !== false) return `held: GH-446 rotation target (${app})`;
    return undefined;
  }
  if (!Array.isArray(outsideApps) || !outsideApps.includes(app)) {
    return `held: GH-446 step-4 carve-out has not classified ${app}; it stays held until a reviewed change lists it`;
  }
  return undefined;
}

export function resolvePolicyWorkflowKey(app) {
  const target = cloudflareProductionTargets.find((entry) => entry.app === app);
  return target?.productionWorkflow ?? `${app}-cloudflare.yaml`;
}

export function checkAutomaticPublicationHold(
  app,
  {
    holdFn = productionPublicationHold,
    sharedWorkflow,
    carveOutActive = ROTATION_CARVE_OUT_ACTIVE,
    carveOutApps = rotationCarveOutApps,
    fullFreeze = FULL_ROTATION_FREEZE,
    outsideApps = ROTATION_CARVE_OUT_OUTSIDE,
  } = {}
) {
  if (typeof app !== 'string' || app.trim().length === 0) {
    return {
      held: true,
      reason: 'POLICY_UNREADABLE: missing app id',
      policyKey: null,
    };
  }
  try {
    const policyKey = resolvePolicyWorkflowKey(app);
    const reason = holdFn(policyKey, { automatic: true });
    if (typeof reason === 'string' && reason.trim().length > 0) {
      return { held: true, reason, policyKey };
    }
    if (reason !== undefined) {
      return {
        held: true,
        reason: `POLICY_UNREADABLE: malformed hold return for ${policyKey}`,
        policyKey,
      };
    }
    if (
      Object.hasOwn(CATALOG_BY_APP, app) &&
      (typeof sharedWorkflow !== 'string' || sharedWorkflow.trim().length === 0)
    ) {
      return {
        held: true,
        reason: `POLICY_UNREADABLE: missing sharedWorkflow for catalog app ${app} (expected ${CATALOG_BY_APP[app].workflow})`,
        policyKey,
      };
    }
    if (
      typeof sharedWorkflow === 'string' &&
      Object.hasOwn(ci, sharedWorkflow) &&
      ci[sharedWorkflow] === false
    ) {
      return {
        held: true,
        reason: `held: publisher ${sharedWorkflow} disabled in the tuturuuu.ci.ts switchboard`,
        policyKey,
      };
    }
    // The carve-out is the last check, so an exemption or policy hold keeps
    // its own reason.
    if (carveOutActive !== false) {
      const carveOut = rotationCarveOutHold(
        app,
        carveOutApps,
        outsideApps,
        fullFreeze
      );
      if (carveOut) return { held: true, reason: carveOut, policyKey };
    }
    return { held: false, reason: null, policyKey };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      held: true,
      reason: `POLICY_UNREADABLE: ${msg}`,
      policyKey: null,
    };
  }
}
