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

// GH-446 step-4 carve-out (USER 19 Dec 2026: the driver may leave out only the
// Workers of an active key rotation, until its switch is proven). While true,
// the driver never enqueues or dispatches an app whose Worker the signer
// switch targets: every coordination satellite (with Infrastructure and
// Meet), every web-delegated Worker (Shortener), every switch-deferred
// satellite, and Web's families, read from the switch's own inventory. It
// also leaves out Cron Control and Devbox Control, which hold the database key
// and are frozen with the switch (Desk E130/E149, E179b). Every other app
// must be listed in ROTATION_CARVE_OUT_OUTSIDE, so an app missing from the
// inventory is held, not released. Set this to false in its own reviewed
// change once the switch is proven.
export const ROTATION_CARVE_OUT_ACTIVE = true;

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

function rotationCarveOutHold(app, carveOutApps, outsideApps) {
  const targets = carveOutApps();
  if (!(targets instanceof Set) || targets.size === 0) {
    return 'held: GH-446 step-4 carve-out inventory is unreadable';
  }
  if (targets.has(app)) {
    return `held: GH-446 step-4 rotation target (${app}); main-follow leaves it out until the switch is proven`;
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
      const carveOut = rotationCarveOutHold(app, carveOutApps, outsideApps);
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
