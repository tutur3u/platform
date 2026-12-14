// Only preview and staging may proceed without a grant or default to off.
// Production and any unset, empty or unknown environment fail closed under
// enforce so an omitted input never publishes without the coordinator. The
// catalog (apps/deploy-coordinator/src/projects.ts) is the project list; the
// policy does not keep a second one.
const KNOWN_ENVIRONMENTS = ['preview', 'staging', 'production'];
const NON_PRODUCTION_ENVIRONMENTS = ['preview', 'staging'];

export function isKnownEnvironment(environment) {
  return KNOWN_ENVIRONMENTS.includes(environment);
}

const isNonProduction = (environment) =>
  NON_PRODUCTION_ENVIRONMENTS.includes(environment);

export function requiresGrant({ mode, environment }) {
  return mode === 'enforce' && !isNonProduction(environment);
}

// Only the exact words disable or relax enforcement. Any other value, an empty
// one included, is off only for preview or staging and enforces otherwise.
export function resolveMode({
  DEPLOY_COORDINATOR_MODE: mode,
  DC_ENVIRONMENT: environment,
}) {
  if (['off', 'observe', 'enforce'].includes(mode)) return mode;
  return isNonProduction(environment) ? 'off' : 'enforce';
}
