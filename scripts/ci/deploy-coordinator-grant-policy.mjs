export function requiresGrant({ mode, environment }) {
  return mode === 'enforce' && environment === 'production';
}

const claimDecisions = new Set([
  'granted',
  'superseded',
  'terminal',
  'held',
  'stopped',
  'wait',
]);

export function isClaimDecision(decision) {
  return claimDecisions.has(decision);
}

export function validGrantRef(grant) {
  return (
    typeof grant?.attemptId === 'string' &&
    grant.attemptId.length > 0 &&
    Number.isSafeInteger(grant.epoch) &&
    grant.epoch >= 1
  );
}

export function validGrant(grant, now) {
  return validGrantRef(grant) && Date.parse(grant.leaseDeadline) > now;
}

export function matchesProductionGrant(config, grant, id) {
  return (
    config.environment !== 'production' ||
    (grant.jobId === id &&
      grant.targetLockId === `${config.project}:production:default` &&
      grant.workerId === config.workerId)
  );
}

export function checkRequestBody({ attemptId, epoch, intent, recovery, env }) {
  const requireLatest =
    !recovery && intent?.operation !== 'rollback' && env.DC_RECOVERY !== 'true';
  return {
    grant: { attemptId, epoch },
    ...(intent && { satelliteWrite: intent }),
    ...(requireLatest && { requireLatest: true }),
  };
}
