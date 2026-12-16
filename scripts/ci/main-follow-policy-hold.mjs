// Automatic publication hold enforcement for Main-Follow (plan, enqueue, and
// dispatch-time re-read). Reuses the exact policy-key derivation from
// scripts/ci/production-publication-coverage.ts and
// productionPublicationHold(<policy key>, { automatic: true }) from
// scripts/ci/production-publication-policy.ts. Fails closed on any error.
import { ci } from '../../tuturuuu.ci.ts';
import { cloudflareProductionTargets } from '../../tuturuuu.ts';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import { productionPublicationHold } from './production-publication-policy.ts';

export function resolvePolicyWorkflowKey(app) {
  const target = cloudflareProductionTargets.find((entry) => entry.app === app);
  return target?.productionWorkflow ?? `${app}-cloudflare.yaml`;
}

export function checkAutomaticPublicationHold(
  app,
  { holdFn = productionPublicationHold, sharedWorkflow } = {}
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
