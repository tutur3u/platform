import { SERVING_WORKERS } from './serving-workers-apps.mjs';

const protectedProduction = new Set([
  'desktop-beta',
  'upskii',
  'worlds',
  'chat',
  'cms',
  'forms',
  'pay',
  'inventory',
  'coordination',
  'cron-control',
  'devbox-control',
  'meet-realtime',
  'calendar',
  'mail',
  'apps',
  'finance',
  'drive',
  'tasks',
  ...Object.keys(SERVING_WORKERS),
]);

export function requiresGrant({ mode, environment, project }) {
  return (
    mode === 'enforce' &&
    environment === 'production' &&
    protectedProduction.has(project)
  );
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

export function matchesDesktopGrant(config, grant, id) {
  return (
    config.project !== 'desktop-beta' ||
    (grant.jobId === id &&
      grant.targetLockId === 'desktop-beta:production:default' &&
      grant.workerId === config.workerId)
  );
}
